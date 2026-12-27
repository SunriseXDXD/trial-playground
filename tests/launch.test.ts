import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { listenOn, needsInstall, runningAt } from "../src/server/ready.ts";
import { buildServer } from "../src/server/server.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
let dir: string;
beforeEach(() => (dir = mkdtempSync(join(tmpdir(), "启动 工具-"))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("第一次启动要不要下载零件", () => {
  const lock = (path: string, packages: object) => writeFileSync(path, JSON.stringify({ packages }));
  const wanted = { "": { version: "9" }, "node_modules/a": { version: "1.0.0" }, "node_modules/b": { version: "2.0.0", optional: true } };

  test("还没装过、更新后版本变了：要；装好了：不要", () => {
    lock(join(dir, "package-lock.json"), wanted);
    expect(needsInstall(dir)).toBe(true);
    mkdirSync(join(dir, "node_modules"));
    lock(join(dir, "node_modules/.package-lock.json"), { "node_modules/a": { version: "1.0.0" } }); // 别的系统才用的零件不算缺
    expect(needsInstall(dir)).toBe(false);
    lock(join(dir, "package-lock.json"), { ...wanted, "node_modules/a": { version: "1.1.0" } });
    expect(needsInstall(dir)).toBe(true);
  });

  test("这个项目现在是装好的", () => expect(needsInstall(root)).toBe(false));
});

describe("已经开着一个的时候", () => {
  const start = async (books: string) => {
    const server = buildServer({ books, config: join(dir, "配置"), env: {} });
    await server.listen({ host: "127.0.0.1", port: 0 });
    return { server, port: (server.server.address() as AddressInfo).port };
  };

  test("放书的位置一样，才算是同一个", async () => {
    const { server, port } = await start(join(dir, "书"));
    expect(await runningAt([port], join(dir, "书"))).toBe(port);
    expect(await runningAt([port], join(dir, "别的书"))).toBeUndefined();
    await server.close();
    expect(await runningAt([port], join(dir, "书"))).toBeUndefined();
  });

  test("前面的端口被别的程序占着，也找得到开在后面的那一个", async () => {
    const other = await start(join(dir, "别的书"));
    const mine = await start(join(dir, "书"));
    expect(await runningAt([other.port, mine.port], join(dir, "书"))).toBe(mine.port);
    await Promise.all([other.server.close(), mine.server.close()]);
  });

  test("端口被占着就用下一个，全占着就让系统挑", async () => {
    const taken = await Promise.all([start(join(dir, "一")), start(join(dir, "二")), start(join(dir, "三"))]);
    const free = taken.pop()!;
    await free.server.close();
    const ports = taken.map((t) => t.port);
    const third = buildServer({ env: {}, config: join(dir, "设置"), books: join(dir, "三") });
    expect(await listenOn(third, [...ports, free.port])).toBe(`http://127.0.0.1:${free.port}`);
    const fourth = buildServer({ env: {}, config: join(dir, "设置"), books: join(dir, "四") });
    expect(await listenOn(fourth, [...ports, free.port])).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    await Promise.all([third, fourth, ...taken.map((t) => t.server)].map((s) => s.close()));
  });
});

describe("双击启动的脚本", () => {
  test("Windows 的用 CRLF 换行，macOS 的用 LF，不然双击没有反应", () => {
    const [bat, command] = ["启动.bat", "启动.command"].map((name) => readFileSync(join(root, name), "utf8")) as [string, string];
    expect(bat.replaceAll("\r\n", "")).not.toMatch(/[\r\n]/);
    expect(command).toMatch(/^#!\/bin\/bash\n/);
    expect(command).not.toContain("\r");
    for (const script of [bat, command]) expect(script).toMatch(/scripts[\\/]launch\.mjs/);
  });

  test("Node 太旧时说明怎么办，不往下走", async () => {
    const old = "data:text/javascript,Object.defineProperty(process,'versions',{value:{...process.versions,node:'20.9.0'}})";
    const { code, output } = await new Promise<{ code: number; output: string }>((resolve) =>
      execFile(process.execPath, ["--import", old, join(root, "scripts/launch.mjs"), "--no-open"], { timeout: 20_000 }, (error, stdout, stderr) =>
        resolve({ code: Number(error?.code ?? 0), output: stdout + stderr }),
      ),
    );
    expect(code).toBe(1);
    expect(output).toMatch(/20\.9\.0.*22\.18/s);
    expect(output).toContain("nodejs.org");
  });
});
