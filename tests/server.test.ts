import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { AiError } from "../src/ai/complete.ts";
import { mockProvider } from "../src/ai/mock.ts";
import { chooseService } from "../src/ai/services.ts";
import { openManuscript } from "../src/manuscript.ts";
import { buildServer as build } from "../src/server/server.ts";
import { fingerprint } from "../src/text.ts";

// 书存在临时文件夹里，不碰作者自己的
let books: string;
beforeEach(() => (books = mkdtempSync(join(tmpdir(), "books-"))));
afterEach(() => rmSync(books, { recursive: true, force: true }));
type Settings = NonNullable<Parameters<typeof build>[0]>;
const mock: Settings["choose"] = () => ({ provider: mockProvider(), model: "演示数据" });
/** 默认不联网，回答取自 fixtures */
const buildServer = (settings: Omit<Settings, "books"> = { choose: mock }) => build({ books, ...settings });

const fixture = new URL("../fixtures/潮汐钟.txt", import.meta.url);
const chapters = openManuscript("潮汐钟.txt", readFileSync(fixture));
const demo = { chapters, asked: [], service: { service: "deepseek" }, agreedTo: "本机（演示数据）" };
const real = { ...demo, agreedTo: "某家（api.example.com）" };

const get = (server: ReturnType<typeof build>, url: string) => server.inject({ url, headers: { host: "127.0.0.1:5210" } });
const post = (server: ReturnType<typeof build>, url: string, payload: object, headers = {}) =>
  server.inject({ method: "POST", url, payload, headers: { host: "127.0.0.1:5210", ...headers } });

/** 假装选中了一家真的服务商，记下有没有真的发送 */
function spying(send = mockProvider().send) {
  let sent = 0;
  const provider = {
    destination: "某家（api.example.com）",
    send: (request: Parameters<typeof send>[0]) => {
      sent++;
      return send(request);
    },
  };
  return { server: buildServer({ choose: () => ({ provider, model: "某模型" }) }), sent: () => sent };
}

describe("本机服务", () => {
  test("找三个问题：返回核对过出处的问题，附上在原文里的位置", async () => {
    const response = await post(buildServer(), "/api/questions", demo);
    expect(response.statusCode).toBe(200);
    const { questions, droppedNote, calls } = response.json();
    expect(questions).toHaveLength(3);
    for (const { quotes } of questions)
      for (const { chapterId, start, end, text } of quotes)
        expect(chapters.find((c) => c.id === chapterId)!.text.slice(start, end)).toBe(text);
    expect(droppedNote).toContain("引用在稿子里找不到 1 个");
    expect(calls).toBe(1);
  });

  test("问过的问题不再出现", async () => {
    const asked = ["她把信藏进钢琴后再没提过。她是忘了，还是不敢看？"];
    const { questions } = (await post(buildServer(), "/api/questions", { ...demo, asked })).json();
    expect(questions).toHaveLength(2);
  });

  test("没有同意发给这一家时，什么都不发送", async () => {
    const { server, sent } = spying();
    for (const agreedTo of ["", "别的服务商（api.other.com）"]) {
      const response = await post(server, "/api/questions", { ...real, agreedTo });
      expect(response.statusCode).toBe(409);
      expect(response.json().message).toContain("某家（api.example.com）");
    }
    expect(sent()).toBe(0);
    expect((await post(server, "/api/questions", real)).statusCode).toBe(200);
    expect(sent()).toBe(1);
  });

  test("发送之前可以先问清楚会发给谁，这一步不发送稿子", async () => {
    const { server, sent } = spying();
    const response = await post(server, "/api/services/check", { service: "deepseek" });
    expect(response.json()).toEqual({ destination: "某家（api.example.com）", model: "某模型" });
    expect(sent()).toBe(0);
  });

  test("没有假装读过稿子的服务商可选", async () => {
    const server = buildServer({ choose: (options) => chooseService(options, {}) });
    expect((await post(server, "/api/services/check", { service: "demo" })).statusCode).toBe(400);
  });

  test("没有密钥时说明要设置什么", async () => {
    const server = buildServer({ choose: (options) => chooseService(options, {}) });
    const response = await post(server, "/api/services/check", { service: "deepseek" });
    expect(response.statusCode).toBe(400);
    expect(response.json().message).toContain("DEEPSEEK_API_KEY");
  });

  test("列出服务商，只说有没有密钥，不带出密钥", async () => {
    const server = buildServer({ env: { DEEPSEEK_API_KEY: "sk-secret" } });
    const response = await server.inject({ url: "/api/services", headers: { host: "localhost:5210" } });
    expect(response.body).not.toContain("sk-secret");
    const ready = Object.fromEntries(response.json().services.map((s: any) => [s.id, s.ready]));
    expect(ready).toMatchObject({ claude: true, deepseek: true, qwen: false });
  });

  test("AI 出错时说明原因，不显示程序内部的报错", async () => {
    const failing = spying(async () => {
      throw new AiError("连不上某家");
    });
    const response = await post(failing.server, "/api/questions", real);
    expect(response.statusCode).toBe(502);
    expect(response.json().message).toBe("这次没成功，稿子没有受影响。原因：连不上某家。");

    const broken = spying(async () => {
      throw new Error("内部细节 D:/secret");
    });
    const crashed = await post(broken.server, "/api/questions", real);
    expect(crashed.statusCode).toBe(500);
    expect(crashed.body).not.toContain("secret");
  });

  test("请求内容不对时拒绝", async () => {
    const response = await post(buildServer(), "/api/questions", { ...demo, chapters: [] });
    expect(response.statusCode).toBe(400);
  });

  test.each([
    ["别的网页发来的请求", { origin: "https://evil.example.com" }],
    ["本机其他端口的网页", { origin: "http://127.0.0.1:3000" }],
    ["来源不明的网页", { origin: "null" }],
    ["域名被指到本机的网页", { host: "evil.example.com:5210", origin: "http://evil.example.com:5210" }],
  ])("拒绝%s", async (_, headers) => {
    expect((await post(buildServer(), "/api/questions", demo, headers)).statusCode).toBe(403);
  });

  test("自己的页面可以用，而且页面不能连接其他服务器", async () => {
    const response = await post(buildServer(), "/api/questions", demo, { origin: "http://127.0.0.1:5210" });
    expect(response.statusCode).toBe(200);
    expect(response.headers["content-security-policy"]).toContain("default-src 'self'");
    expect(response.headers["content-security-policy"]).not.toContain("http");
  });
});

describe("书和故事资料", () => {
  const demoAi = { service: { service: "deepseek" }, agreedTo: "本机（演示数据）" };
  const realAi = { service: { service: "deepseek" }, agreedTo: "某家（api.example.com）" };
  const path = `/api/books/${encodeURIComponent("潮汐钟")}`;
  const open = (server: ReturnType<typeof build>) => post(server, "/api/books", { name: "潮汐钟", chapters });

  test("从打开稿子到采用一处改法，走完一遍", async () => {
    const server = buildServer();
    expect((await open(server)).json()).toEqual({ id: "潮汐钟", state: "new" });
    expect((await get(server, "/api/books")).json()).toMatchObject({ folder: books, books: [{ id: "潮汐钟", chapters: 3 }] });

    for (const { id } of chapters) expect((await post(server, `${path}/read`, { chapterId: id, ...demoAi })).statusCode).toBe(200);
    expect((await post(server, `${path}/merge`, demoAi)).json().story.unread).toEqual([]);

    const change = { op: "fact", who: "阿照", was: { attr: "惯用手", value: "左撇子" }, to: { attr: "惯用手", value: "右撇子" } };
    expect((await post(server, `${path}/corrections`, change)).json().pending.changes).toHaveLength(1);
    const { edits } = (await post(server, `${path}/revise`, { chapterId: "c1", ...demoAi })).json();
    const adopted = await post(server, `${path}/edits`, { editId: edits[0].id, action: "adopt", text: edits[0].suggestion });
    expect(adopted.json().chapters[0].text).toContain("右撇子");

    const file = await get(server, `${path}/export`);
    expect(file.headers["content-disposition"]).toContain(encodeURIComponent("潮汐钟.txt"));
    expect(file.body).toContain("右撇子");

    const { archives } = (await get(server, `${path}/archives`)).json();
    const restored = await post(server, `${path}/restore`, { archiveId: archives.at(-1).id });
    expect(restored.json().chapters).toEqual(chapters);
  });

  test("没有同意之前，整理资料和改稿子都不会把稿子发出去", async () => {
    const { server, sent } = spying();
    await open(server);
    for (const [action, body] of [["read", { chapterId: "c1" }], ["merge", {}], ["revise", { chapterId: "c1" }]] as const)
      expect((await post(server, `${path}/${action}`, { ...body, ...realAi, agreedTo: "" })).statusCode).toBe(409);
    expect(sent()).toBe(0);
    expect((await post(server, `${path}/read`, { chapterId: "c1", ...realAi })).statusCode).toBe(200);
    expect(sent()).toBe(1);
  });

  test("逐章整理用便宜的模型，找问题用最好的", async () => {
    const server = buildServer({ env: { ANTHROPIC_API_KEY: "x" } });
    const model = async (purpose?: string) => (await post(server, "/api/services/check", { service: "claude", purpose })).json().model;
    expect(await model("read")).toBe("claude-haiku-5-5");
    expect(await model()).toBe("claude-opus-5-6");
  });

  test("章节编号不能用来写到别的地方", async () => {
    const bad = [{ id: "../../../外面", title: "一", text: "字" }];
    expect((await post(buildServer(), "/api/books", { name: "书", chapters: bad })).statusCode).toBe(400);
    expect((await post(buildServer(), "/api/books", { name: "../外面", chapters })).statusCode).toBe(200);
    expect(readdirSync(books)).toEqual(["_外面"]);
    expect((await get(buildServer(), "/api/books/..%2F..")).statusCode).toBe(400);
  });

  test.each([
    ["章名里有换行", "save", { branch: "main", chapters: [{ id: "c1", title: "一\n二", text: "", was: "" }] }],
    ["不认识的动作", "arrange", { branch: "main", action: "burn", chapterId: "c1" }],
    ["分章的位置不是整数", "arrange", { branch: "main", action: "split", chapterId: "c1", at: 1.5 }],
    ["枝条没有名字", "branches", { branch: "main", title: " ", chapterId: "c1" }],
    ["没有这条枝", "branches/open", { branch: "../main" }],
  ])("%s：拒绝", async (_, action, body) => {
    const server = buildServer();
    await open(server);
    expect((await post(server, `${path}/${action}`, body)).statusCode).toBe(400);
  });

  test("别的网页读不到书架，也改不了", async () => {
    const server = buildServer();
    await open(server);
    const headers = { host: "evil.example.com:5210" };
    expect((await server.inject({ url: path, headers })).statusCode).toBe(403);
    expect((await post(server, `${path}/corrections`, {}, { origin: "https://evil.example.com" })).statusCode).toBe(403);
  });

  test("没有网络和密钥时，写作、开枝、切换、改资料、存档、导出都照常", async () => {
    const server = buildServer({
      choose: () => {
        throw new AiError("连不上");
      },
    });
    await open(server);
    const [c1] = chapters;
    const writing = { branch: "main", chapters: [{ ...c1, text: "重写。", was: fingerprint(c1!) }], archive: "manual" };
    expect((await post(server, `${path}/save`, writing)).json().chapters[0].text).toBe("重写。");
    const forked = (await post(server, `${path}/branches`, { branch: "main", title: "试试", chapterId: "c1" })).json();
    expect(forked.branches).toMatchObject([{ id: forked.branch, title: "试试" }]);
    const { chapters: more } = (await post(server, `${path}/arrange`, { branch: forked.branch, action: "add", after: "c3" })).json();
    expect(more).toHaveLength(4);
    const back = await post(server, `${path}/branches/open`, { branch: "main" });
    expect(back.json()).toMatchObject({ branch: "main", chapters: [{ text: "重写。" }, {}, {}] });
    const file = await get(server, `${path}/export?branch=${forked.branch}`);
    expect(file.headers["content-disposition"]).toContain(encodeURIComponent("潮汐钟（试试）.txt"));
    expect(file.body).toContain("第四章");

    const added = await post(server, `${path}/corrections`, { op: "character", who: "母亲", to: "added" });
    expect(added.json().story.characters).toMatchObject([{ name: "母亲", mine: true }]);
    expect((await get(server, `${path}/export`)).statusCode).toBe(200);
  });
});
