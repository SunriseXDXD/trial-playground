import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { AiError } from "../src/ai/complete.ts";
import { buildServer } from "../src/server/server.ts";
import { chapters } from "./helpers.ts";

type Options = NonNullable<Parameters<typeof buildServer>[0]>;
const secret = "sk-only-for-this-test";
let home: string;
beforeEach(() => (home = mkdtempSync(join(tmpdir(), "设置 页-"))));
afterEach(() => rmSync(home, { recursive: true, force: true }));

function start(options: Options = {}) {
  const server = buildServer({ env: {}, config: join(home, "配置"), books: join(home, "书"), ...options });
  const headers = { host: "127.0.0.1:5210" };
  const get = (url: string) => server.inject({ url: `/api${url}`, headers });
  const post = (url: string, payload: object) => server.inject({ method: "POST", url: `/api${url}`, payload, headers });
  const check = async (purpose: string) => (await post("/services/check", { purpose })).json();
  return { get, post, check };
}

describe("设置页", () => {
  test("读出设置：选了哪家、每件事用哪个模型、字号行距、书在哪里", async () => {
    const { get } = start({ env: { DEEPSEEK_API_KEY: secret } });
    const response = await get("/settings");
    expect(response.json()).toMatchObject({
      service: "claude",
      editor: { size: 19, leading: 2 },
      books: { folder: join(home, "书"), fixed: false },
      services: [
        { id: "claude", ready: true, models: { think: "claude-opus-5-6", check: "claude-sonnet-5-6", read: "claude-haiku-5-5" } },
        { id: "deepseek", ready: true, key: "env" },
        { id: "qwen", ready: false, key: null },
        { id: "custom", ready: false },
      ],
    });
    expect(response.body).not.toContain(secret);
  });

  test("换一家、换模型，之后就用新的", async () => {
    const { post, check } = start({ env: { ANTHROPIC_API_KEY: "x", DEEPSEEK_API_KEY: "x" } });
    expect((await check("read")).model).toBe("claude-haiku-5-5");
    await post("/settings", { models: { claude: { read: "claude-sonnet-5-6" } } });
    expect((await check("read")).model).toBe("claude-sonnet-5-6");
    expect((await check("think")).model).toBe("claude-opus-5-6");
    expect((await post("/settings", { service: "deepseek" })).json()).toMatchObject({ service: "deepseek" });
    expect(await check("think")).toEqual({ destination: "DeepSeek（api.deepseek.com）", model: "deepseek-v4-pro" });
    expect((await post("/settings", { service: "demo" })).statusCode).toBe(400);
  });

  test("自选服务商：地址不安全或没填完就不存", async () => {
    const { get, post, check } = start();
    for (const custom of [{ baseURL: "http://api.example.com/v1", model: "m" }, { baseURL: "不是地址", model: "m" }, { baseURL: "https://api.example.com/v1", model: " " }])
      expect((await post("/settings", { service: "custom", custom })).statusCode).toBe(400);
    expect((await get("/settings")).json()).toMatchObject({ service: "claude", custom: { baseURL: "", model: "" } });
    await post("/settings", { service: "custom" }); // 选了，还没填：不能悄悄换成别家
    expect((await check("read")).message).toContain("地址");
    await post("/settings", { custom: { baseURL: "http://localhost:11434/v1", model: "本机的" } });
    expect(await check("read")).toEqual({ destination: "这台电脑（localhost:11434）", model: "本机的" });
  });

  test("写作风格：默认没有，去掉首尾空白再存，太长就说清楚", async () => {
    const { get, post } = start();
    expect((await get("/settings")).json().style).toBe("");
    expect((await post("/settings", { style: "  短句。\n少用比喻。\n" })).json().style).toBe("短句。\n少用比喻。");
    const long = await post("/settings", { style: "字".repeat(2001) });
    expect(long.statusCode).toBe(400);
    expect(long.json().message).toContain("2000");
    expect((await get("/settings")).json().style).toBe("短句。\n少用比喻。");
    expect((await post("/settings", { style: "" })).json().style).toBe("");
  });

  test("字号和行距只接受看得清的范围", async () => {
    const { get, post } = start();
    expect((await post("/settings", { editor: { size: 22, leading: 1.8 } })).statusCode).toBe(200);
    expect((await post("/settings", { editor: { size: 200, leading: 1.8 } })).statusCode).toBe(400);
    expect((await get("/settings")).json().editor).toEqual({ size: 22, leading: 1.8 });
  });
});

describe("在设置页里填密钥", () => {
  test("存下来就能用，不会再显示出来，也不在书的文件夹里；删掉就不能用了", async () => {
    const { get, post, check } = start();
    await post("/settings", { service: "deepseek" });
    expect((await check("think")).message).toContain("「设置」");
    const saved = await post("/settings/key", { service: "deepseek", key: ` ${secret}\n` });
    expect(saved.json().services[1]).toMatchObject({ key: "saved", ready: true });
    expect((await check("think")).destination).toContain("DeepSeek");
    for (const { body } of [saved, await get("/settings"), await get("/books")]) expect(body).not.toContain(secret);
    expect(existsSync(join(home, "书"))).toBe(false);
    const removed = await post("/settings/key", { service: "deepseek", key: null });
    expect(removed.json().services[1]).toMatchObject({ key: null, ready: false });
  });

  test("自选服务商换了地址，原来的密钥不会发给新的那家", async () => {
    const { post, check } = start();
    expect((await post("/settings/key", { service: "custom", key: secret })).statusCode).toBe(400); // 还不知道是给哪家的
    await post("/settings", { service: "custom", custom: { baseURL: "https://api.moonshot.cn/v1", model: "m" } });
    await post("/settings/key", { service: "custom", key: secret });
    expect((await check("think")).destination).toContain("moonshot");
    const moved = await post("/settings", { custom: { baseURL: "https://api.example.com/v1", model: "m" } });
    expect(moved.json().services[3]).toMatchObject({ key: null, ready: false });
    expect((await check("think")).message).toContain("密钥");
  });
});

describe("测试连接", () => {
  test("每个用到的模型各发一句固定的话，分别说行不行，不发稿子", async () => {
    const sent: string[] = [];
    const { post } = start({
      choose: (purpose) => ({
        model: purpose === "read" ? "便宜的" : "好的",
        provider: {
          destination: "某家（api.example.com）",
          send: async ({ system, user }) => {
            sent.push(system + user);
            if (purpose === "read") throw new AiError("某家没有「便宜的」这个模型");
            return { text: '{"ok":true}', model: "", inputTokens: 1, outputTokens: 1 };
          },
        },
      }),
    });
    await post("/books", { name: "书", chapters });
    expect((await post("/settings/test", {})).json()).toEqual({
      destination: "某家（api.example.com）",
      results: [
        { model: "好的", problem: null },
        { model: "便宜的", problem: "某家没有「便宜的」这个模型" },
      ],
    });
    expect(sent).toHaveLength(2);
    expect(sent.join().length).toBeLessThan(200);
    for (const { title } of chapters) expect(sent.join()).not.toContain(title);
  });

  test("没有密钥就直说，不发送", async () => {
    const { post } = start();
    await post("/settings", { service: "qwen" });
    const response = await post("/settings/test", {});
    expect([response.statusCode, response.json().message]).toEqual([400, expect.stringContaining("密钥")]);
  });
});

describe("换书的存放位置", () => {
  test("带着书换过去，下次启动还在新的地方", async () => {
    const [before, after] = [join(home, "书"), join(home, "移动硬盘")];
    const { get, post } = start();
    await post("/books", { name: "书", chapters });
    expect((await post("/settings/books", { folder: after, bring: true })).json()).toMatchObject({ brought: 1, before, settings: { books: { folder: after } } });
    expect((await get("/books")).json()).toMatchObject({ folder: after, books: [{ id: "书" }] });
    expect(readdirSync(before)).toEqual(["书"]);
    expect((await start({ books: undefined }).get("/books")).json()).toMatchObject({ folder: after, books: [{ id: "书" }] });
  });

  test("用环境变量指定了位置，就不在这里换", async () => {
    const { get, post } = start({ books: undefined, env: { TRIAL_PLAYGROUND_BOOKS: join(home, "指定的") } });
    expect((await get("/settings")).json().books).toEqual({ folder: join(home, "指定的"), fixed: true });
    const response = await post("/settings/books", { folder: join(home, "别处"), bring: true });
    expect([response.statusCode, response.json().message]).toEqual([400, expect.stringContaining("TRIAL_PLAYGROUND_BOOKS")]);
    expect(existsSync(join(home, "别处"))).toBe(false);
  });

  test("新位置没能记下来，就当没换过", async () => {
    const { get, post } = start({ config: join(home, "书", "占住") });
    await post("/books", { name: "占住", chapters }); // 配置文件夹的位置上是一本书，settings.json 是一个文件夹
    mkdirSync(join(home, "书", "占住", "settings.json", "x"), { recursive: true });
    expect((await post("/settings/books", { folder: join(home, "新的"), bring: true })).statusCode).toBeGreaterThanOrEqual(400);
    expect((await get("/books")).json().folder).toBe(join(home, "书"));
    expect(readdirSync(join(home, "新的"))).toEqual([]);
  });
});

test("导出使用记录：存成一个文件，里面没有稿子", async () => {
  const { get, post } = start();
  await post("/books", { name: "潮汐钟", chapters });
  await post(`/books/${encodeURIComponent("潮汐钟")}/questions/own`, { branch: "main", chapterId: "c1", question: "母亲去哪儿了" });
  const file = await get("/settings/log");
  expect(file.headers["content-disposition"]).toContain(encodeURIComponent("使用记录"));
  const lines = file.body.trim().split("\n").map((line) => JSON.parse(line));
  expect(lines).toMatchObject([{ type: "summary", questions: 1 }, { type: "own", book: 1 }]);
  expect(file.body).not.toMatch(/潮汐钟|母亲/);
});
