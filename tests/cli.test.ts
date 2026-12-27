import { execFile } from "node:child_process";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, test } from "vitest";

const cli = fileURLToPath(new URL("../src/probe/cli.ts", import.meta.url));
const acceptCli = fileURLToPath(new URL("../src/probe/accept-cli.ts", import.meta.url));
const fixture = fileURLToPath(new URL("../fixtures/潮汐钟.txt", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "试错 探针-"));
afterAll(() => rmSync(dir, { recursive: true }));

// 把地址指到本机一个没人监听的端口：万一真的发了请求，也出不了这台电脑
const env = { ...process.env, ANTHROPIC_API_KEY: "test-key", ANTHROPIC_BASE_URL: "http://127.0.0.1:9" };
type Result = { status: number; stdout: string; stderr: string };
const node = (args: string[], { input = "", vars = {} }: { input?: string; vars?: NodeJS.ProcessEnv } = {}) =>
  new Promise<Result>((resolve) => {
    const child = execFile(process.execPath, args, { env: { ...env, ...vars } }, (error, stdout, stderr) =>
      resolve({ status: Number(error?.code ?? 0), stdout, stderr }),
    );
    child.stdin!.end(input);
  });
const run = (...args: string[]) => node([cli, ...args]);
/** 假装有人坐在终端前，输入一行回答 */
const answering = (input: string) => node(["--import", "data:text/javascript,process.stdin.isTTY=true", cli, fixture], { input });
const file = (name: string, content: string | Uint8Array) => {
  const path = join(dir, name);
  writeFileSync(path, content);
  return path;
};

describe.concurrent("probe 命令", async () => {
  test("--mock 不问同意、不联网，直接打印演示结果", async () => {
    const { status, stdout } = await run(fixture, "--mock");
    expect(status).toBe(0);
    expect(stdout).toContain("演示数据");
    expect(stdout).toContain("读到 3 章");
    expect(stdout).toContain("她是忘了，还是不敢看？");
  });

  test("中文带空格的路径、GBK 编码的稿子能读", async () => {
    // “第一章 信\n她走了。”的 GBK 编码
    const gbk = Uint8Array.from([0xb5, 0xda, 0xd2, 0xbb, 0xd5, 0xc2, 0x20, 0xd0, 0xc5, 0x0a, 0xcb, 0xfd, 0xd7, 0xdf, 0xc1, 0xcb, 0xa1, 0xa3]);
    expect((await run(file("旧 稿.txt", gbk), "--mock")).stdout).toContain("第一章 信");
  });

  test("没有同意就不发送：不能提问时直接停下，并说明会发给谁", async () => {
    const { status, stdout, stderr } = await run(fixture);
    expect(status).toBe(1);
    expect(stdout).toContain("127.0.0.1:9");
    expect(stderr).toContain("--yes");
    expect(stderr).not.toContain("连不上");
  });

  test("当面询问时，不输入 y（包括直接关掉输入）就不发送", async () => {
    // 三次一起启动：一次接一次的话，机器忙时会超过 5 秒
    for (const { status, stdout, stderr } of await Promise.all(["\n", "n\n", ""].map(answering))) {
      expect(status).toBe(1);
      expect(stdout).toContain("同意发送吗");
      expect(stderr).toContain("已取消，什么都没有发送");
    }
  });

  test("输入 y 之后才去连接服务商", async () => {
    expect((await answering("y\n")).stderr).toContain("连不上");
  }, 30_000);

  test("没有登录也没有密钥时，说明去哪里看设置方法", async () => {
    const vars = { ANTHROPIC_API_KEY: undefined, ANTHROPIC_AUTH_TOKEN: undefined, ANTHROPIC_PROFILE: undefined, ANTHROPIC_CONFIG_DIR: dir };
    const { status, stderr } = await node([cli, fixture, "--yes"], { vars });
    expect(status).toBe(1);
    expect(stderr).toMatch(/没有可用的 Claude 登录或密钥.*README/);
  });

  test("probe:accept 写错选项时也说人话", async () => {
    const { status, stderr } = await node([acceptCli, "--oops"]);
    expect(status).toBe(1);
    expect(stderr).toMatch(/用法/);
    expect(stderr).not.toContain("    at ");
  });

  test("用别家的接口走完整个流程：真实的网络请求，发到本机的假服务", async () => {
    const received: any[] = [];
    const items = [{ type: "mismatch", question: "阿照怎么换了右手？", quotes: [{ chapterId: "c2", text: "阿照右手握着铅笔" }] }];
    const server = createServer(async (req, res) => {
      received.push(JSON.parse(Buffer.concat(await req.toArray()).toString()));
      res.setHeader("content-type", "text/event-stream");
      const choices = [{ index: 0, delta: { content: JSON.stringify({ items }) }, finish_reason: "stop" }];
      res.end(`data: ${JSON.stringify({ id: "1", model: "fake", choices })}\n\ndata: [DONE]\n\n`);
    }).listen(0, "127.0.0.1");
    await new Promise((ready) => server.once("listening", ready));
    const address = `127.0.0.1:${(server.address() as AddressInfo).port}`;
    const { status, stdout, stderr } = await run(fixture, "--base-url", `http://${address}/v1`, "--model", "fake", "--yes");
    server.close();
    expect(stderr).toBe("");
    expect(status).toBe(0);
    expect(stdout).toContain(`这台电脑（${address}）`);
    expect(stdout).toContain("问题 1：阿照怎么换了右手？");
    expect(received).toHaveLength(1);
    expect(received[0].messages[1].content).toContain("他是左撇子");
  }, 30_000);

  test("选了别家但没设密钥时，不问同意，直接说明要设置什么", async () => {
    const { status, stdout, stderr } = await node([cli, fixture, "--service", "deepseek"], { vars: { DEEPSEEK_API_KEY: undefined } });
    expect(status).toBe(1);
    expect(stderr).toContain("DEEPSEEK_API_KEY");
    expect(stdout).not.toContain("会发给");
  });

  test("AI 出错时说明稿子没有受影响", async () => {
    const { status, stderr } = await run(fixture, "--yes");
    expect(status).toBe(1);
    expect(stderr).toContain("这次没成功，稿子没有受影响");
  }, 30_000);

  test.each([
    ["没给文件", [], /用法/],
    ["文件不存在", ["没有这个文件.txt"], /找不到/],
    ["不认识的选项", [fixture, "--mokc"], /用法/],
  ] as const)("%s时说明怎么办，不抛出一堆英文", async (_, args, message) => {
    const { status, stderr } = await run(...args);
    expect(status).toBe(1);
    expect(stderr).toMatch(message);
    expect(stderr).not.toContain("    at ");
  });

  test("Word 和空文件给出办法，不当成正文发送", async () => {
    const word = await run(file("稿子.docx", Uint8Array.from([0x50, 0x4b, 3, 4])), "--yes");
    expect(word.status).toBe(1);
    expect(word.stderr).toContain("另存为");
    const empty = await run(file("空.txt", " \n"), "--yes");
    expect(empty.status).toBe(1);
    expect(empty.stderr).toContain("没有文字");
  });
});
