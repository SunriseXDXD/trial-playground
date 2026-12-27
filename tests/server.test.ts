import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { AiError } from "../src/ai/complete.ts";
import { mockProvider } from "../src/ai/mock.ts";
import { openFile, openManuscript } from "../src/manuscript.ts";
import { buildServer as build } from "../src/server/server.ts";
import { fingerprint } from "../src/text.ts";

// 书和设置都存在临时文件夹里，不碰作者自己的
let books: string;
let config: string;
beforeEach(() => ([books, config] = [mkdtempSync(join(tmpdir(), "books-")), mkdtempSync(join(tmpdir(), "config-"))]));
afterEach(() => [books, `${books}-新的`, config].forEach((path) => rmSync(path, { recursive: true, force: true })));
type Settings = NonNullable<Parameters<typeof build>[0]>;
const mock: Settings["choose"] = () => ({ provider: mockProvider(), model: "演示数据" });
/** 默认不联网，回答取自 fixtures */
const buildServer = (settings: Omit<Settings, "books" | "config"> = { choose: mock }) => build({ books, config, env: {}, ...settings });

const fixture = new URL("../fixtures/潮汐钟.txt", import.meta.url);
const chapters = openManuscript("潮汐钟.txt", readFileSync(fixture));
const demo = { branch: "main", chapterId: "c3", agreedTo: "本机（演示数据）" };
const real = { ...demo, agreedTo: "某家（api.example.com）" };

const get = (server: ReturnType<typeof build>, url: string) => server.inject({ url, headers: { host: "127.0.0.1:5210" } });
const post = (server: ReturnType<typeof build>, url: string, payload: object, headers = {}) =>
  server.inject({ method: "POST", url, payload, headers: { host: "127.0.0.1:5210", ...headers } });

const bookPath = `/api/books/${encodeURIComponent("潮汐钟")}`;
const QUESTIONS = `${bookPath}/questions`;
const openBook = (server: ReturnType<typeof build>) => post(server, "/api/books", { name: "潮汐钟", chapters });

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
    const server = buildServer();
    await openBook(server);
    const response = await post(server, QUESTIONS, demo);
    expect(response.statusCode).toBe(200);
    const { view, droppedNote } = response.json();
    expect(view.questions).toHaveLength(3);
    for (const { quotes } of view.questions)
      for (const { chapterId, start, end, text } of quotes)
        expect(chapters.find((c) => c.id === chapterId)!.text.slice(start, end)).toBe(text);
    expect(droppedNote).toContain("引用在稿子里找不到 1 个");
    expect(view.calls).toBe(1);
  });

  test("没有同意发给这一家时，什么都不发送", async () => {
    const { server, sent } = spying();
    await openBook(server);
    for (const agreedTo of ["", "别的服务商（api.other.com）"]) {
      const response = await post(server, QUESTIONS, { ...real, agreedTo });
      expect(response.statusCode).toBe(409);
      expect(response.json().message).toContain("某家（api.example.com）");
    }
    expect(sent()).toBe(0);
    expect((await post(server, QUESTIONS, real)).statusCode).toBe(200);
    expect(sent()).toBe(1);
  });

  test("发送之前可以先问清楚会发给谁，这一步不发送稿子", async () => {
    const { server, sent } = spying();
    const response = await post(server, "/api/services/check", { purpose: "read" });
    expect(response.json()).toEqual({ destination: "某家（api.example.com）", model: "某模型" });
    expect(sent()).toBe(0);
  });

  test("AI 出错时说明原因，不显示程序内部的报错", async () => {
    const failing = spying(async () => {
      throw new AiError("连不上某家");
    });
    await openBook(failing.server);
    const response = await post(failing.server, QUESTIONS, real);
    expect(response.statusCode).toBe(502);
    expect(response.json().message).toBe("这次没成功，稿子没有受影响。原因：连不上某家。");

    const broken = spying(async () => {
      throw new Error("内部细节 D:/secret");
    });
    const crashed = await post(broken.server, QUESTIONS, real);
    expect(crashed.statusCode).toBe(500);
    expect(crashed.body).not.toContain("secret");
  });

  test("请求内容不对时拒绝", async () => {
    const server = buildServer();
    await openBook(server);
    for (const wrong of [{ chapterId: undefined }, { chapterId: "c9" }, { branch: "../别处" }])
      expect((await post(server, QUESTIONS, { ...demo, ...wrong })).statusCode).toBe(400);
  });

  test.each([
    ["别的网页发来的请求", { origin: "https://evil.example.com" }],
    ["本机其他端口的网页", { origin: "http://127.0.0.1:3000" }],
    ["来源不明的网页", { origin: "null" }],
    ["域名被指到本机的网页", { host: "evil.example.com:5210", origin: "http://evil.example.com:5210" }],
  ])("拒绝%s", async (_, headers) => {
    expect((await post(buildServer(), QUESTIONS, demo, headers)).statusCode).toBe(403);
  });

  test("自己的页面可以用，而且页面不能连接其他服务器", async () => {
    const server = buildServer();
    await openBook(server);
    const response = await post(server, QUESTIONS, demo, { origin: "http://127.0.0.1:5210" });
    expect(response.statusCode).toBe(200);
    expect(response.headers["content-security-policy"]).toContain("default-src 'self'");
    expect(response.headers["content-security-policy"]).not.toContain("http");
  });
});

const demoAi = { agreedTo: "本机（演示数据）" };
const realAi = { agreedTo: "某家（api.example.com）" };

describe("引导循环", () => {
  const PUSH = `${QUESTIONS}/push`;

  test("没写答案时直接要提示：返回 409，不泄露任何提示，也没有发给 AI", async () => {
    const { server, sent } = spying();
    await openBook(server);
    const { view } = (await post(server, QUESTIONS, real)).json();
    const questionId = view.questions[0].id;
    // 同没同意发送都一样，先说的是还没有答案
    for (const ai of [realAi, { ...realAi, agreedTo: "" }]) {
      const refused = await post(server, PUSH, { questionId, kind: "ask", ...ai });
      expect(refused.statusCode).toBe(409);
      expect(refused.json()).toEqual({ message: "先写下你自己的答案，再往下走。" });
    }
    expect(sent()).toBe(1);

    await post(server, `${QUESTIONS}/answer`, { questionId, answer: "她怕弟弟先看到。" });
    expect((await post(server, PUSH, { questionId, kind: "ask", ...realAi, agreedTo: "" })).json().message).toContain("还没有得到你的同意");
    const pushed = await post(server, PUSH, { questionId, kind: "ask", ...realAi });
    expect(pushed.json().questions[0].pushes).toMatchObject([{ kind: "ask", text: "她最怕谁先看到这封信？" }]);
    expect((await post(server, PUSH, { questionId, kind: "write", ...realAi })).statusCode).toBe(400);
  });

  test("比较、影响检查、采用；没写理由或没写依据时不能决定去留", async () => {
    const { server, sent } = spying();
    await openBook(server);
    const { branch } = (await post(server, `${bookPath}/branches`, { branch: "main", title: "甲", chapterId: "c1" })).json();
    const was = fingerprint(chapters[0]!);
    await post(server, `${bookPath}/save`, { branch, chapters: [{ ...chapters[0]!, text: "全新的开头。", was }] });
    const compared = await get(server, `${bookPath}/branches/compare?branch=${branch}`);
    expect(compared.json()).toMatchObject({ into: "main", steps: [{ id: "c1", how: "change" }], impact: { chapterIds: ["c2", "c3"] } });
    const { stamp } = compared.json();

    const { agreedTo } = real;
    const impact = { branch, chapterId: "c2", stamp };
    expect((await post(server, `${bookPath}/branches/impact`, { ...impact, agreedTo: "" })).statusCode).toBe(409);
    expect(sent()).toBe(0);
    const checked = await post(server, `${bookPath}/branches/impact`, { ...impact, agreedTo });
    expect(checked.json()).toMatchObject({ calls: 1, comparison: { impact: { notes: [{ chapterId: "c2", type: "conflict" }] } } });

    for (const action of ["adopt", "park", "wither"])
      for (const why of [{}, { basis: "self" }, { reason: "好" }, { basis: "self", reason: " " }, { basis: "别的", reason: "好" }]) {
        const refused = await post(server, `${bookPath}/branches/${action}`, { branch, stamp, choices: {}, ...why });
        expect(refused.statusCode).toBe(400);
      }
    expect((await get(server, bookPath)).json().branches[0].status).toBe("seed");
    const why = { basis: "self", reason: "更像她" };
    expect((await post(server, `${bookPath}/branches/adopt`, { branch, stamp: "旧的", choices: {}, ...why })).statusCode).toBe(409);
    const adopted = await post(server, `${bookPath}/branches/adopt`, { branch, stamp, choices: {}, ...why });
    expect(adopted.json()).toMatchObject({ branch: "main", chapters: [{ text: "全新的开头。" }, {}, {}], branches: [{ status: "adopted" }] });
    expect((await post(server, `${bookPath}/branches/wither`, { branch, ...why })).json().branches[0]).toMatchObject({ status: "dead", reason: "更像她" });
  });

  test("从问题开枝；开第 4 颗种子返回 409，搁置一条之后可以再开", async () => {
    const server = buildServer();
    await openBook(server);
    const own = await post(server, `${QUESTIONS}/own`, { branch: "main", chapterId: "c3", question: "沈姨到底知道多少？" });
    const questionId = own.json().questions[0].id;
    const fork = async (title: string, from = {}) => {
      await post(server, `${bookPath}/branches/open`, { branch: "main" });
      return post(server, `${bookPath}/branches`, { branch: "main", title, chapterId: "c3", ...from });
    };
    expect((await fork("甲", { questionId })).statusCode).toBe(409);
    await post(server, `${QUESTIONS}/answer`, { questionId, answer: "她什么都知道。" });
    expect((await fork("甲", { questionId })).json().branches[0]).toMatchObject({ parentId: questionId, answer: "她什么都知道。" });
    await fork("乙");
    const { branch } = (await fork("丙")).json();
    const refused = await fork("丁");
    expect(refused.statusCode).toBe(409);
    expect(refused.json().message).toContain("「甲」「乙」「丙」");
    expect((await post(server, `${bookPath}/branches/park`, { branch, basis: "self", reason: "先放一放" })).json().branches[2]).toMatchObject({ status: "parked" });
    expect((await fork("丁")).statusCode).toBe(200);
    expect((await post(server, `${bookPath}/branches/unpark`, { branch })).statusCode).toBe(409);
    expect((await post(server, `${QUESTIONS}/skip`, { questionId })).json().questions[0].status).toBe("answered");
  });
});

describe("点我获取灵感", () => {
  const IDEAS = `${bookPath}/ideas`;

  test("同意之前不发送；不用先答，拿到之后能跳过、能开枝", async () => {
    const { server, sent } = spying();
    await openBook(server);
    const refused = await post(server, IDEAS, { ...real, agreedTo: "" });
    expect(refused.statusCode).toBe(409);
    expect(sent()).toBe(0);

    const { ideas } = (await post(server, IDEAS, real)).json();
    expect(ideas).toHaveLength(3);
    expect(sent()).toBe(1);
    const skipped = await post(server, `${IDEAS}/skip`, { ideaId: ideas[1].id });
    expect(skipped.json().ideas[1].status).toBe("skipped");
    const forked = await post(server, `${bookPath}/branches`, { branch: "main", title: "弟弟先拿走了信", chapterId: "c3", ideaId: ideas[0].id });
    expect(forked.json().branches).toMatchObject([{ parentId: "main", hint: ideas[0].text, answer: null }]);
    expect((await post(server, `${IDEAS}/skip`, { ideaId: "没有" })).statusCode).toBe(400);
  });

  test("灵感是例外，推我一把照旧要先答", async () => {
    const server = buildServer();
    await openBook(server);
    await post(server, IDEAS, demo);
    const { view } = (await post(server, QUESTIONS, demo)).json();
    expect((await post(server, `${QUESTIONS}/push`, { questionId: view.questions[0].id, kind: "ask", ...demoAi })).statusCode).toBe(409);
  });
});

describe("让 AI 写", () => {
  const WRITE = `${bookPath}/commissions`;
  const order = { ...demo, wish: "", length: 500 };
  const allow = (server: ReturnType<typeof build>, aiWrites = true) => post(server, "/api/settings", { aiWrites });

  test("默认不许；没有允许时后端不发送，关掉以后也一样", async () => {
    const { server, sent } = spying();
    await openBook(server);
    expect((await get(server, "/api/settings")).json().aiWrites).toBe(false);
    const ordered = { ...order, ...real };
    expect((await post(server, WRITE, ordered)).statusCode).toBe(409);
    expect(sent()).toBe(0);

    expect((await allow(server)).json().aiWrites).toBe(true);
    expect((await post(server, WRITE, { ...ordered, agreedTo: "" })).statusCode).toBe(409); // 允许写，不等于同意发给这一家
    expect(sent()).toBe(0);
    const [{ id: commissionId, rounds }] = (await post(server, WRITE, ordered)).json().commissions;
    expect(sent()).toBe(1);

    await allow(server, false);
    const answers = Object.fromEntries(rounds[0].map((q: { id: string }) => [q.id, null]));
    expect((await post(server, `${WRITE}/reply`, { commissionId, answers, enough: false, agreedTo: real.agreedTo })).statusCode).toBe(409);
    expect((await post(server, `${WRITE}/draft`, { commissionId, agreedTo: real.agreedTo })).statusCode).toBe(409);
    expect(sent()).toBe(1);
  });

  test("设置里的写作风格只加进「让 AI 写」，改了马上生效；找问题和给灵感不带", async () => {
    const sent: { task: string; system: string }[] = [];
    const { server } = spying((request) => {
      sent.push(request);
      return mockProvider().send(request);
    });
    await openBook(server);
    await allow(server);
    await post(server, "/api/settings", { style: "全用短句" });
    const [{ id: commissionId, rounds }] = (await post(server, WRITE, { ...order, ...real })).json().commissions;
    const answers = Object.fromEntries(rounds[0].map((q: { id: string }) => [q.id, "信不见了"]));
    await post(server, `${WRITE}/reply`, { commissionId, answers, enough: false, ...realAi });
    await post(server, "/api/settings", { style: "全用长句" });
    await post(server, `${WRITE}/draft`, { commissionId, ...realAi });
    await post(server, QUESTIONS, real);
    await post(server, `${bookPath}/ideas`, real);
    const styleOf = ({ system }: { system: string }) => system.match(/全用.句/)?.[0] ?? null;
    expect(sent.map((r) => [r.task, styleOf(r)])).toEqual([
      ["interview", "全用短句"],
      ["interview", "全用短句"],
      ["draft", "全用长句"],
      ["gaps", null],
      ["ideas", null],
    ]);
  });

  test("问清楚、改要点、写草稿、采用进枝条", async () => {
    const server = buildServer();
    await openBook(server);
    await allow(server);
    const [{ id: commissionId, rounds }] = (await post(server, WRITE, order)).json().commissions;
    expect((await post(server, `${WRITE}/draft`, { commissionId, ...demoAi })).statusCode).toBe(409); // 还没问清楚
    const answers = Object.fromEntries(rounds[0].map((q: { id: string }) => [q.id, "信不见了"]));
    const [ready] = (await post(server, `${WRITE}/reply`, { commissionId, answers, enough: false, ...demoAi })).json().commissions;
    expect(ready.status).toBe("ready");
    expect((await post(server, `${WRITE}/points`, { commissionId, points: ["停在她关上琴盖的时候"] })).statusCode).toBe(200);
    const [{ drafts }] = (await post(server, `${WRITE}/draft`, { commissionId, ...demoAi })).json().commissions;
    const use = { commissionId, draftId: drafts[0].id };
    expect((await post(server, `${WRITE}/use`, { ...use, branch: "main" })).statusCode).toBe(409);
    const { branch } = (await post(server, `${bookPath}/branches`, { branch: "main", title: "信不见了", chapterId: "c3" })).json();
    const used = (await post(server, `${WRITE}/use`, { ...use, branch })).json();
    expect(used.commissions[0].status).toBe("used");
    expect(used.chapters[2].text).toContain(drafts[0].text.split("\n")[0]);
    expect((await post(server, `${WRITE}/stop`, { commissionId })).statusCode).toBe(200);
    expect((await post(server, `${WRITE}/drop`, { commissionId: "没有" })).statusCode).toBe(400);
  });
});

describe("书和故事资料", () => {
  const path = bookPath;
  const open = openBook;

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
    const word = await get(server, `${path}/export?format=docx`);
    expect(word.headers["content-disposition"]).toContain(encodeURIComponent("潮汐钟.docx"));
    expect(word.headers["content-type"]).toContain("wordprocessingml");
    expect((await openFile("潮汐钟.docx", new Uint8Array(word.rawPayload)))[0]!.text).toContain("右撇子");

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

  test("做试读卡、记一条试读、用它作依据，走完一遍", async () => {
    const server = buildServer();
    await open(server);
    const { branch } = (await post(server, `${path}/branches`, { branch: "main", title: "试试", chapterId: "c1" })).json();
    expect((await get(server, `${path}/cards?branch=${branch}`)).json()).toMatchObject({ chapters, suggested: [] });
    const { cards } = (await post(server, `${path}/cards`, { branch, chapterIds: ["c1"] })).json();
    const reply = { reader: "阿青", stoppedAt: "没停", heroWants: "", wantsMore: "yes", words: "" };
    const { readings } = (await post(server, `${path}/readings`, { branch, cardId: cards[0].id, ...reply })).json();
    expect(readings).toMatchObject([{ reader: "阿青", branchId: branch }]);
    const why = { branch, basis: "reader", reason: "他想看下去" };
    const alone = await post(server, `${path}/branches/park`, why);
    expect([alone.statusCode, alone.json().message]).toEqual([400, expect.stringContaining("试读记录")]);
    const parked = await post(server, `${path}/branches/park`, { ...why, readingIds: [readings[0].id] });
    expect(parked.json().branches[0]).toMatchObject({ status: "parked", readingIds: [readings[0].id] });
    expect((await post(server, `${path}/readings`, { branch, ...reply, wantsMore: "也许" })).statusCode).toBe(400);
  });

  test("别的网页读不到书架，也改不了", async () => {
    const server = buildServer();
    await open(server);
    const headers = { host: "evil.example.com:5210" };
    expect((await server.inject({ url: path, headers })).statusCode).toBe(403);
    expect((await post(server, `${path}/corrections`, {}, { origin: "https://evil.example.com" })).statusCode).toBe(403);
  });

  test("没有网络和密钥时，写作、开枝、切换、采用、改资料、存档、导出都照常", async () => {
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

    const { stamp } = (await get(server, `${path}/branches/compare?branch=${forked.branch}`)).json();
    const adopting = { branch: forked.branch, stamp, choices: {}, basis: "self", reason: "就写第四章" };
    expect((await post(server, `${path}/branches/adopt`, adopting)).json().chapters).toHaveLength(4);

    const added = await post(server, `${path}/corrections`, { op: "character", who: "母亲", to: "added" });
    expect(added.json().story.characters).toMatchObject([{ name: "母亲", mine: true }]);
    expect((await get(server, `${path}/export`)).statusCode).toBe(200);
  });
});
