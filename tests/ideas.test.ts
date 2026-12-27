import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import type { AiRequest, Provider } from "../src/ai/complete.ts";
import { mockProvider } from "../src/ai/mock.ts";
import { buildIdeaRequest } from "../src/ai/prompts.ts";
import { openLibrary } from "../src/book.ts";
import { MAIN } from "../src/config.ts";
import { NotYetError } from "../src/errors.ts";
import { pickIdeas } from "../src/ideas.ts";
import { openIdeas } from "../web/passages.ts";
import { chapters, useShelf } from "./helpers.ts";

const { shelf, write, readAll } = useShelf();
const book = async () => (await shelf.library.create("书", chapters)).id;
const here = async (id: string) => (await shelf.library.view(id)).branch;
const inspire = async (id: string, provider = mockProvider(), chapterId = "c3") => shelf.library.inspire(id, { branch: await here(id), chapterId }, provider);
const fork = async (id: string, ideaId: string | undefined, title = "弟弟先拿走了信") =>
  shelf.library.fork(id, { branch: await here(id), chapterId: "c3", title, ideaId });
/** 每次都给同样的回答，并记下收到了什么 */
function replying(...items: object[]) {
  const received: AiRequest[] = [];
  const provider: Provider = {
    destination: "测试",
    send: async (request) => {
      received.push(request);
      return { text: JSON.stringify({ items }), model: "m", inputTokens: 1, outputTokens: 1 };
    },
  };
  return { provider, received };
}

const LETTER = { chapterId: "c1", text: "林岚把那封没有寄信人的信塞进钢琴底板的缝里" };
const idea = (text: string, quote = LETTER) => ({ text, quote });
const picked = (...texts: string[]) => pickIdeas(texts.map((text) => idea(text)), chapters).map((i) => i.text);

describe("灵感的核对", () => {
  test("合格的留下，出处取自原文，最多三条", () => {
    const all = ["弟弟先拿走了信，装作没看见。", "沈姨认出信封，开始躲着林岚。", "调琴师上门，在底板里摸到了信。", "父亲托人带话，说信不能拆。"];
    const ideas = pickIdeas(all.map((text) => idea(text)), chapters);
    expect(ideas.map((i) => i.text)).toEqual(all.slice(0, 3));
    const { chapterId, start, end, text } = ideas[0]!.quote;
    expect(chapters.find((c) => c.id === chapterId)!.text.slice(start, end)).toBe(text);
  });
  test("原文对不上的不要", () => {
    expect(pickIdeas([idea("弟弟先拿走了信。", { chapterId: "c1", text: "林岚后来把信烧掉了" })], chapters)).toEqual([]);
    expect(pickIdeas([idea("弟弟先拿走了信。", { chapterId: "c9", text: LETTER.text })], chapters)).toEqual([]);
  });
  test("空的、超过 60 字、分成几行的不要", () => {
    expect(picked("  ", "字".repeat(61), "弟弟拿走了信。\n林岚发现了。")).toEqual([]);
    expect(picked("字".repeat(60))).toHaveLength(1);
  });
  test("夹带对白的不要；引号里是稿子里的字，不算", () => {
    expect(picked("弟弟说“我早就看过了”，把信还给她。")).toEqual([]);
    expect(picked("弟弟发现那句“广告”是假话，去找信。")).toHaveLength(1);
  });
  test("带指导语气的不要", () => expect(picked("可以让弟弟先拿走信。")).toEqual([]));
  test("和给过的、和这一次前面的差不多的不要", () => {
    const again = ["弟弟先拿走了信，装作没看见。", "弟弟先拿走了信，装作没有看见。"];
    expect(picked(...again)).toHaveLength(1);
    expect(pickIdeas([idea(again[1]!)], chapters, [again[0]!])).toEqual([]);
  });
});

describe("要灵感的提示词", () => {
  test("读到当前章，写明给过哪些、已经在写哪些；不用“让作者自己想”的那份", () => {
    const { task, system, user } = buildIdeaRequest(chapters.slice(0, 2), ["弟弟先拿走了信"]);
    expect(task).toBe("ideas");
    expect(system).toContain("不写正文");
    expect(system).not.toContain("让作者自己想出下一步");
    expect(user).toContain("弟弟先拿走了信");
    expect(user).toContain(chapters[1]!.text);
    expect(user).not.toContain("{{");
    expect(user).not.toContain('id="c3"');
  });
});

describe("点我获取灵感", () => {
  test("不用先答就能要。挂在正在写的那条枝上，稿子不变，关掉再打开还在", async () => {
    const id = await book();
    const view = await inspire(id);
    expect(view.calls).toBe(1);
    expect(view.ideas).toHaveLength(3);
    expect(view.ideas[0]).toEqual({
      ...{ id: expect.any(String), parentId: MAIN, chapterId: "c3", text: expect.any(String), status: "open", createdAt: expect.any(String) },
      quote: expect.objectContaining({ chapterId: "c1" }),
    });
    expect([view.chapters, view.branches, view.questions]).toEqual([chapters, [], []]);
    expect((await openLibrary(shelf.root).view(id)).ideas).toEqual(view.ideas);
  });

  test("再点一次：给过的和已有的枝条告诉 AI，也不再显示重复的", async () => {
    const id = await book();
    const [first] = (await inspire(id)).ideas;
    await fork(id, undefined, "她把信烧了");
    await shelf.library.open(id, MAIN);
    const { provider, received } = replying(idea(first!.text), idea("调琴师上门，在底板里摸到了信。"));
    const { ideas } = await inspire(id, provider);
    expect(received[0]!.user).toContain(first!.text);
    expect(received[0]!.user).toContain("她把信烧了");
    expect(ideas.slice(3).map((i) => i.text)).toEqual(["调琴师上门，在底板里摸到了信。"]);
  });

  test("只读到正在看的那一章；整理过的资料也只取到这一章", async () => {
    const id = await book();
    await readAll(id);
    const { provider, received } = replying();
    await inspire(id, provider, "c2");
    expect(received[0]!.user).toContain("惯用手：左撇子");
    expect(received[0]!.user).not.toContain("c3");
    expect(received[0]!.user).not.toContain("蛏子");
  });

  test("等 AI 的时候换了枝条，灵感还挂在原来的那条上", async () => {
    const id = await book();
    const mock = mockProvider();
    const provider: Provider = {
      ...mock,
      send: async (request) => {
        await fork(id, undefined, "她拆开了信");
        return mock.send(request);
      },
    };
    const view = await inspire(id, provider);
    expect(view.branch).not.toBe(MAIN);
    expect(view.ideas.map((i) => i.parentId)).toEqual([MAIN, MAIN, MAIN]);
  });

  test("还一个字都没写时，不发送", async () => {
    const { id } = await shelf.library.create("空", [{ id: "c1", title: "第一章", text: "" }]);
    const { provider, received } = replying();
    await expect(inspire(id, provider, "c1")).rejects.toThrow("先写一点");
    expect(received).toEqual([]);
  });

  test("从灵感开枝：长在同一处，记着那条灵感；用过的不再列", async () => {
    const id = await book();
    const [first, second] = (await inspire(id)).ideas;
    const view = await fork(id, first!.id);
    expect(view.branches).toEqual([expect.objectContaining({ parentId: MAIN, title: "弟弟先拿走了信", status: "seed", answer: null, hint: first!.text })]);
    expect(view.ideas.map((i) => i.status)).toEqual(["used", "open", "open"]);
    expect(view.chapters).toEqual(chapters); // 灵感不会写进稿子
    // 灵感是在主稿上要的，不能从这条枝上开
    await expect(fork(id, second!.id)).rejects.toThrow("另一条枝");
    await expect(fork(id, "没有这个")).rejects.toThrow("找不到这条灵感");
  });

  test("种子满了，也不能从灵感开；灵感还留着", async () => {
    const id = await book();
    const [first] = (await inspire(id)).ideas;
    for (const title of ["一", "二", "三"]) {
      await fork(id, undefined, title);
      await shelf.library.open(id, MAIN);
    }
    await expect(fork(id, first!.id)).rejects.toThrow(NotYetError);
    expect((await shelf.library.view(id)).ideas[0]!.status).toBe("open");
  });

  test("跳过的收起来，不会删掉；以后还能从它开枝", async () => {
    const id = await book();
    const [first] = (await inspire(id)).ideas;
    const { ideas } = await shelf.library.skipIdea(id, first!.id);
    expect(ideas.map((i) => i.status)).toEqual(["skipped", "open", "open"]);
    const view = await fork(id, first!.id);
    expect(view.ideas[0]!.status).toBe("used");
    expect((await shelf.library.skipIdea(id, first!.id)).ideas[0]!.status).toBe("used"); // 开过枝的不受影响
  });

  test("使用记录只记编号，不记灵感的内容", async () => {
    const id = await book();
    const { ideas } = await inspire(id);
    await shelf.library.skipIdea(id, ideas[1]!.id);
    const { branch } = await fork(id, ideas[0]!.id);
    const log = readFileSync(join(shelf.root, id, "data/log.jsonl"), "utf8");
    const events = log.trim().split("\n").map((line) => JSON.parse(line));
    expect(events).toMatchObject([
      { type: "inspired", branch: MAIN, ideaIds: ideas.map((i) => i.id) },
      { type: "passed", ideaId: ideas[1]!.id },
      { type: "forked", branch, questionId: null, ideaId: ideas[0]!.id },
    ]);
    for (const { text } of ideas) expect(log).not.toContain(text);
  });

  test("以前存的树里没有灵感，照样能打开", async () => {
    const id = await book();
    expect((await shelf.library.view(id)).ideas).toEqual([]);
    await write(id, { c1: "照样写" });
  });
});

describe("树上显示哪几条灵感", () => {
  const at = (n: number, status: "open" | "used" | "skipped", createdAt: string, parentId = MAIN) => ({
    ...{ id: `i${n}`, parentId, chapterId: "c1", text: `灵感${n}`, status, createdAt },
    quote: { ...LETTER, start: 0, end: 4 },
  });
  test("最近一次的用虚线挂着，以前的和跳过的收起来，用过的不列", () => {
    const all = [at(1, "open", "1"), at(2, "used", "1"), at(3, "open", "2"), at(4, "skipped", "2"), at(5, "used", "2"), at(6, "open", "3", "别的枝")];
    const { fresh, earlier } = openIdeas(all, MAIN);
    expect(fresh.map((i) => i.id)).toEqual(["i3"]);
    expect(earlier.map((i) => i.id)).toEqual(["i4", "i1"]);
    expect(openIdeas(all, "没有")).toEqual({ fresh: [], earlier: [] });
  });
});
