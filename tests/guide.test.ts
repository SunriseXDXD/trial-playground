import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import type { AiRequest, Provider } from "../src/ai/complete.ts";
import { mockProvider } from "../src/ai/mock.ts";
import { openLibrary } from "../src/book.ts";
import { MAIN } from "../src/config.ts";
import { NotYetError } from "../src/errors.ts";
import { pathTo } from "../web/passages.ts";
import { chapters, useShelf } from "./helpers.ts";

const { shelf, write, readAll } = useShelf();
const book = async () => (await shelf.library.create("书", chapters)).id;
const here = async (id: string) => (await shelf.library.view(id)).branch;
const ask = async (id: string, provider = mockProvider(), chapterId = "c3") =>
  shelf.library.ask(id, { branch: await here(id), chapterId }, provider);
/** 找好问题，并答了第一个 */
async function answered(id: string, answer = "她怕弟弟先看到。") {
  const { view } = await ask(id);
  return (await shelf.library.answer(id, view.questions[0]!.id, answer)).questions[0]!;
}
type Fork = { title?: string; questionId?: string; hint?: string };
const fork = async (id: string, { title = "弟弟先找到了信", ...from }: Fork = {}) =>
  shelf.library.fork(id, { branch: await here(id), chapterId: "c3", title, ...from });
/** 按顺序给出几个回答，并记下收到了什么 */
function replying(...answers: object[]) {
  const received: AiRequest[] = [];
  const provider: Provider = {
    destination: "测试",
    send: async (request) => {
      received.push(request);
      const answer = answers[Math.min(received.length, answers.length) - 1];
      return { text: JSON.stringify(answer), model: "m", inputTokens: 1, outputTokens: 1 };
    },
  };
  return { provider, received, given: () => provider };
}
const given = (provider = mockProvider()) => () => provider;
/** 300 个不重样的字，算作新写的一段 */
const long = (from: number, count: number) => Array.from({ length: count }, (_, i) => String.fromCodePoint(0x4e00 + from + i)).join("");

describe("找三个问题", () => {
  test("问题和出处存进书里，关掉再打开还在", async () => {
    const id = await book();
    const { view, dropped } = await ask(id);
    expect(view.questions).toHaveLength(3);
    expect(view.calls).toBe(1);
    expect(dropped.toSorted()).toEqual(["advice", "quote"]);
    expect(view.questions[0]).toEqual({
      ...{ kind: "question", id: expect.any(String), parentId: MAIN, chapterId: "c3", type: "dropped" },
      ...{ question: "她把信藏进钢琴后再没提过。她是忘了，还是不敢看？", quotes: [expect.objectContaining({ chapterId: "c1" })] },
      ...{ status: "open", answer: null, pushes: [], createdAt: expect.any(String) },
    });
    for (const { quotes } of view.questions)
      for (const { chapterId, start, end, text } of quotes) expect(chapters.find((c) => c.id === chapterId)!.text.slice(start, end)).toBe(text);
    expect((await openLibrary(shelf.root).view(id)).questions).toEqual(view.questions);
  });

  test("问过的不再问，在枝条上也一样；跳过的也算问过", async () => {
    const id = await book();
    const { view } = await ask(id);
    await shelf.library.skip(id, view.questions[0]!.id);
    expect((await ask(id)).view.questions).toHaveLength(3);
    await fork(id);
    const { view: onBranch, dropped } = await ask(id);
    expect(onBranch.questions).toHaveLength(3);
    expect(dropped.filter((d) => d === "repeat")).toHaveLength(3);
  });

  test("只读到正在看的那一章，后面的不发，也不当出处", async () => {
    const id = await book();
    const later = { type: "motive", question: "她为什么买了蛏子却没有回家？", quotes: [{ chapterId: "c3", text: "想着阿照爱吃" }] };
    const { provider, received } = replying({ items: [later] });
    const { view, dropped } = await ask(id, provider, "c2");
    expect(received[0]!.user).not.toContain("蛏子");
    expect([view.questions, dropped]).toEqual([[], ["quote"]]);
  });

  test("整理过故事资料：带上资料，读过的章节不再重复读", async () => {
    const id = await book();
    await readAll(id);
    const { provider, received } = replying({ items: [] });
    const { view } = await ask(id, provider);
    expect(view.calls).toBe(1);
    expect(received.map((r) => r.task)).toEqual(["gaps"]);
    expect(received[0]!.user).toContain("惯用手：左撇子 c1「他是左撇子」");
    // 只看到第二章时，不能把第三章的事说出来
    await ask(id, provider, "c2");
    expect(received[1]!.user).not.toContain("c3");
  });

  test("等 AI 的时候换了枝条，问题记在原来的那条上", async () => {
    const id = await book();
    const slow: Provider = {
      destination: "测试",
      send: async (request) => {
        await fork(id);
        return mockProvider().send(request);
      },
    };
    const { view } = await ask(id, slow);
    expect(view.branch).not.toBe(MAIN);
    expect(view.questions.map((q) => q.parentId)).toEqual([MAIN, MAIN, MAIN]);
  });

  test("还一个字都没写时，不发送", async () => {
    const { id } = await shelf.library.create("新书", [{ id: "c1", title: "第一章", text: "　　" }]);
    const { provider, received } = replying({ items: [] });
    await expect(ask(id, provider, "c1")).rejects.toThrow("先写一点");
    expect(received).toEqual([]);
  });
});

describe("答一句", () => {
  test("至少 5 个字，标点不算；答过了还能改", async () => {
    const id = await book();
    const [first] = (await ask(id)).view.questions;
    for (const short of ["", "她忘了", "她忘了……？！"]) await expect(shelf.library.answer(id, first!.id, short)).rejects.toThrow("至少 5 个字");
    const view = await shelf.library.answer(id, first!.id, "  她怕弟弟先看到。\n");
    expect(view.questions[0]).toMatchObject({ status: "answered", answer: "她怕弟弟先看到。" });
    expect((await shelf.library.answer(id, first!.id, "她早就看过了。")).questions[0]!.answer).toBe("她早就看过了。");
    await expect(shelf.library.answer(id, "没有", "她早就看过了。")).rejects.toThrow("找不到这个问题");
  });

  test("跳过的以后还能回答；答过的不会被跳过", async () => {
    const id = await book();
    const [first] = (await ask(id)).view.questions;
    expect((await shelf.library.skip(id, first!.id)).questions[0]!.status).toBe("skipped");
    expect((await shelf.library.answer(id, first!.id, "她怕弟弟先看到。")).questions[0]!.status).toBe("answered");
    expect((await shelf.library.skip(id, first!.id)).questions[0]!.status).toBe("answered");
  });

  test("作者自己的问题：可以没有出处，之后一样回答", async () => {
    const id = await book();
    const own = { branch: MAIN, chapterId: "c2", question: "  沈姨到底知道多少？ " };
    const [question] = (await shelf.library.ownQuestion(id, own)).questions;
    expect(question).toMatchObject({ type: "own", question: "沈姨到底知道多少？", quotes: [], chapterId: "c2", status: "open" });
    for (const bad of ["  ", "问".repeat(201)]) await expect(shelf.library.ownQuestion(id, { ...own, question: bad })).rejects.toThrow("200");
    expect((await shelf.library.answer(id, question!.id, "她什么都知道。")).questions[0]!.status).toBe("answered");
  });
});

describe("推我一把", () => {
  test("没写答案时不给提示，连 AI 都不问", async () => {
    const id = await book();
    const [first] = (await ask(id)).view.questions;
    const ai = replying({ text: "她最怕谁先看到？" });
    await expect(shelf.library.push(id, first!.id, "ask", ai.given)).rejects.toThrow(NotYetError);
    await shelf.library.skip(id, first!.id);
    await expect(shelf.library.push(id, first!.id, "ask", ai.given)).rejects.toThrow("先写下你自己的答案");
    expect(ai.received).toEqual([]);
  });

  test("三种推法各来一次，第四次不再给", async () => {
    const id = await book();
    const { id: questionId } = await answered(id);
    for (const kind of ["ask", "limit", "whatif"] as const) expect((await shelf.library.push(id, questionId, kind, given())).calls).toBe(1);
    const { pushes } = (await shelf.library.view(id)).questions[0]!;
    expect(pushes.map((p) => p.kind)).toEqual(["ask", "limit", "whatif"]);
    const ai = replying({ text: "还有一句。" });
    await expect(shelf.library.push(id, questionId, "ask", ai.given)).rejects.toThrow("最多推 3 次");
    expect(ai.received).toEqual([]);
  });

  test("不合格的重试一次，再不合格就不显示，也不占次数", async () => {
    const id = await book();
    const { id: questionId } = await answered(id);
    const bad = { text: "让她说“我早就看过了。”" };
    const twice = replying(bad, bad);
    await expect(shelf.library.push(id, questionId, "ask", twice.given)).rejects.toThrow("AI 两次的回答");
    expect((await shelf.library.view(id)).questions[0]!.pushes).toEqual([]);

    const once = replying(bad, { text: "她最怕谁先看到这封信？" });
    const view = await shelf.library.push(id, questionId, "ask", once.given);
    expect(view.calls).toBe(2);
    expect(once.received[1]!.user).toContain("对白");
    expect(view.questions[0]!.pushes.map((p) => p.text)).toEqual(["她最怕谁先看到这封信？"]);
  });

  test("同时点了几次，也不会超过三句", async () => {
    const id = await book();
    const { id: questionId } = await answered(id);
    const texts = ["她怕的是谁？", "信要是被雨打湿了呢？", "这一场只有一盏灯。", "如果父亲当晚就回来呢？"];
    await Promise.allSettled(texts.map((text) => shelf.library.push(id, questionId, "ask", replying({ text }).given)));
    expect((await shelf.library.view(id)).questions[0]!.pushes).toHaveLength(3);
  });
});

describe("从问题开枝", () => {
  test("枝条长在问题下面，记着当时的答案和选中的提示", async () => {
    const id = await book();
    const { id: questionId } = await answered(id);
    await shelf.library.push(id, questionId, "ask", given());
    const hint = (await shelf.library.view(id)).questions[0]!.pushes[0]!.text;
    const view = await fork(id, { questionId, hint });
    const [branch] = view.branches;
    expect(branch).toMatchObject({ parentId: questionId, status: "seed", answer: "她怕弟弟先看到。", hint });
    // 回去换一个答案再开一条，先前那条不变
    await shelf.library.open(id, MAIN);
    await shelf.library.answer(id, questionId, "她早就看过了。");
    const again = await fork(id, { title: "她早就看过了", questionId });
    expect(again.branches.map((b) => [b.answer, b.hint])).toEqual([["她怕弟弟先看到。", hint], ["她早就看过了。", null]]);
    expect(pathTo([...again.questions, ...again.branches], again.branch).map((n) => n.id)).toEqual([questionId, again.branch]);
  });

  test("没答过、不是这条枝上的问题、不是给过的提示，都不行", async () => {
    const id = await book();
    const [first] = (await ask(id)).view.questions;
    await expect(fork(id, { questionId: first!.id })).rejects.toThrow("先写下你自己的答案");
    await shelf.library.answer(id, first!.id, "她怕弟弟先看到。");
    await expect(fork(id, { questionId: first!.id, hint: "没给过的" })).rejects.toThrow("刷新");
    await expect(fork(id, { questionId: "没有" })).rejects.toThrow("找不到这个问题");
    await fork(id, { questionId: first!.id });
    await expect(fork(id, { questionId: first!.id })).rejects.toThrow("刷新");
    expect((await shelf.library.view(id)).branches).toHaveLength(1);
  });

  test("问题的编号不能当成枝条打开", async () => {
    const id = await book();
    const { id: questionId } = await answered(id);
    await expect(shelf.library.open(id, questionId)).rejects.toThrow("找不到这条枝");
  });
});

describe("种子和活枝", () => {
  const seeds = async (id: string, ...titles: string[]) => {
    for (const title of titles) {
      await fork(id, { title });
      await shelf.library.open(id, MAIN);
    }
  };

  test("第 4 颗种子会被拦下，说明是哪几颗、怎么办，什么都没变", async () => {
    const id = await book();
    await seeds(id, "甲", "乙", "丙");
    const before = await shelf.library.archives(id);
    await expect(fork(id, { title: "丁" })).rejects.toThrow(NotYetError);
    await expect(fork(id, { title: "丁" })).rejects.toThrow(/「甲」「乙」「丙」.*300 字.*搁置/);
    expect((await shelf.library.view(id)).branches).toHaveLength(3);
    expect(await shelf.library.archives(id)).toEqual(before);
  });

  test("改写满 300 字就变成活枝，不再占种子的位置；之后删掉也还是活枝", async () => {
    const id = await book();
    await seeds(id, "甲", "乙");
    const { branch } = await fork(id, { title: "丙" });
    const statusOf = async () => (await shelf.library.view(id)).branches.find((b) => b.id === branch)!.status;
    await write(id, { c3: `　　${long(0, 299)}。` });
    expect(await statusOf()).toBe("seed");
    await write(id, { c3: `　　${long(0, 300)}。` });
    expect(await statusOf()).toBe("alive");
    await write(id, { c3: "　　又删掉了。" });
    expect(await statusOf()).toBe("alive");
    await shelf.library.open(id, MAIN);
    expect(await statusOf()).toBe("alive");
    expect((await fork(id, { title: "丁" })).branches).toHaveLength(4);
  });

  test("搁置要写一句理由，之后可以再开；恢复时也要有空位", async () => {
    const id = await book();
    await seeds(id, "甲", "乙", "丙");
    const [first] = (await shelf.library.view(id)).branches;
    await expect(shelf.library.park(id, first!.id, { basis: "self", reason: "  " })).rejects.toThrow("理由");
    const parked = (await shelf.library.park(id, first!.id, { basis: "self", reason: " 先想清楚弟弟的动机 " })).branches[0]!;
    expect(parked).toMatchObject({ status: "parked", reason: "先想清楚弟弟的动机" });
    await seeds(id, "丁");
    await expect(shelf.library.unpark(id, first!.id)).rejects.toThrow(NotYetError);
    await shelf.library.park(id, (await shelf.library.view(id)).branches[1]!.id, { basis: "self", reason: "不想写了" });
    expect((await shelf.library.unpark(id, first!.id)).branches[0]).toMatchObject({ status: "seed", reason: null });
    // 搁置的枝条照样能打开看
    expect((await shelf.library.open(id, (await shelf.library.view(id)).branches[1]!.id)).chapters).toEqual(chapters);
  });

  test("以前开的枝条没有记状态：写满 300 字的算活枝", async () => {
    const id = await book();
    await seeds(id, "甲", "乙");
    const file = join(shelf.root, id, "data/tree.json");
    const tree = JSON.parse(readFileSync(file, "utf8"));
    const nodes = tree.nodes.map(({ status, answer, hint, decision, ...old }: Record<string, unknown>, i: number) => ({ ...old, written: i * 300 }));
    writeFileSync(file, JSON.stringify({ ...tree, nodes }));
    expect((await shelf.library.view(id)).branches).toMatchObject([
      { status: "seed", answer: null, hint: null, reason: null, basis: null, readingIds: [] },
      { status: "alive", written: 300 },
    ]);
  });
});
