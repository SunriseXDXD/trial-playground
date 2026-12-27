import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import git from "isomorphic-git";
import fs from "node:fs";
import { describe, expect, test } from "vitest";
import { mockProvider } from "../src/ai/mock.ts";
import type { Choice } from "../src/adopt.ts";
import { MAIN } from "../src/config.ts";
import { chapters, useShelf } from "./helpers.ts";

const { shelf, write, readAll, textOf } = useShelf();
const why = { basis: "self", reason: "这条写得最像她" } as const;
const book = async () => (await shelf.library.create("书", chapters)).id;
const fork = async (id: string, title = "她拆了信", questionId?: string) =>
  (await shelf.library.fork(id, { branch: (await shelf.library.view(id)).branch, title, chapterId: "c3", questionId })).branch;
const branch = async (id: string, which: string) => (await shelf.library.view(id)).branches.find((b) => b.id === which)!;
/** 看过比较的结果，再采用 */
const adopt = async (id: string, which: string, choices: Record<string, Choice> = {}, reason: { basis: "self" | "reader"; reason: string } = why) =>
  shelf.library.adopt(id, { branch: which, stamp: (await shelf.library.compare(id, which)).stamp, choices, ...reason });
const enough = "字".repeat(300);

describe("采用一条枝", () => {
  test("枝条改过的写进主稿，然后停在主稿上；没改过的不动", async () => {
    const id = await book();
    const node = await fork(id);
    await write(id, { c3: "她拆了信。" });
    const view = await adopt(id, node);
    expect(view.branch).toBe(MAIN);
    expect(view.chapters.map((c) => c.text)).toEqual([chapters[0]!.text, chapters[1]!.text, "她拆了信。"]);
    expect(view.branches[0]).toMatchObject({ id: node, status: "adopted", reason: why.reason, basis: "self" });
  });

  test("被替换的旧内容，恢复存档就能找回来", async () => {
    const id = await book();
    const node = await fork(id);
    await write(id, { c1: "枝条改过的第一章", c3: "她拆了信。" });
    await adopt(id, node);
    const archives = await shelf.library.archives(id);
    expect(archives[0]!.message).toBe("采用枝条：她拆了信");
    const back = await shelf.library.restore(id, archives[1]!.id);
    expect(back.chapters).toEqual(chapters);
    // 采用之后的样子也还在
    const again = await shelf.library.restore(id, archives[0]!.id);
    expect(again.chapters[2]!.text).toBe("她拆了信。");
  });

  test("主稿上刚写的、还没存档的字，采用之前先存档", async () => {
    const id = await book();
    const node = await fork(id);
    await write(id, { c3: "枝条写的" });
    await shelf.library.open(id, MAIN);
    await write(id, { c3: "主稿刚写的一句" });
    await adopt(id, node, { c3: { use: "branch" } });
    expect(await textOf(id, "c3")).toBe("枝条写的");
    const [, before] = await shelf.library.archives(id);
    await shelf.library.restore(id, before!.id);
    expect(await textOf(id, "c3")).toBe("主稿刚写的一句");
  });

  test("主稿的存档列表里，不混进枝条自己的存档", async () => {
    const id = await book();
    const node = await fork(id);
    for (const text of ["一稿", "二稿", "三稿"]) await write(id, { c3: text }, "manual");
    await adopt(id, node);
    expect((await shelf.library.archives(id)).map((a) => a.message)).toEqual(["采用枝条：她拆了信", "打开稿子"]);
    await shelf.library.open(id, node);
    expect(await shelf.library.archives(id)).toHaveLength(4);
  });

  test("采用产生一次有两个来源的存档", async () => {
    const id = await book();
    const node = await fork(id);
    await write(id, { c3: "她拆了信。" });
    await adopt(id, node);
    const dir = join(shelf.root, id, "manuscript");
    const [last] = await git.log({ fs, dir, depth: 1 });
    const tips = await Promise.all([last!.commit.parent[0]!, `refs/heads/node/${node}`].map((ref) => git.resolveRef({ fs, dir, ref })));
    expect(last!.commit.parent).toEqual(tips);
  });

  test("两边都改过的章节，没选用哪一份之前不能采用，什么都不变", async () => {
    const id = await book();
    const node = await fork(id);
    await write(id, { c1: "枝条的开头", c3: "枝条的结尾" });
    await shelf.library.open(id, MAIN);
    await write(id, { c3: "主稿的结尾" });
    expect((await shelf.library.compare(id, node)).steps.map((s) => [s.id, s.how])).toEqual([["c1", "change"], ["c3", "ask"]]);
    await expect(adopt(id, node)).rejects.toThrow("「第三章 考试」两边都改过");
    expect(await textOf(id, "c1")).toBe(chapters[0]!.text);
    expect((await branch(id, node)).status).toBe("seed");
    const view = await adopt(id, node, { c3: { use: "own", text: "两边合起来另写的结尾" } });
    expect(view.chapters.map((c) => c.text)).toEqual(["枝条的开头", chapters[1]!.text, "两边合起来另写的结尾"]);
  });

  test("看过之后稿子又变了，要再看一遍才能采用", async () => {
    const id = await book();
    const node = await fork(id);
    await write(id, { c3: "一稿" });
    const { stamp } = await shelf.library.compare(id, node);
    await write(id, { c3: "二稿" });
    await expect(shelf.library.adopt(id, { branch: node, stamp, choices: {}, ...why })).rejects.toThrow("又变了");
    expect((await branch(id, node)).status).toBe("seed");
  });

  test("和开枝时一样，没有可以采用的", async () => {
    const id = await book();
    await expect(adopt(id, await fork(id))).rejects.toThrow("没有可以采用的");
  });

  test("从另一条枝上长出来的，并进那条枝；那条枝已经采用了，就并进主稿", async () => {
    const id = await book();
    const outer = await fork(id, "甲");
    await write(id, { c1: "甲改的开头" });
    const inner = await fork(id, "乙");
    await write(id, { c3: "乙改的结尾" });
    const last = await fork(id, "丙");
    await write(id, { c2: "丙改的中间" });
    expect((await shelf.library.compare(id, inner)).into).toBe(outer);
    const view = await adopt(id, inner);
    expect(view.branch).toBe(outer);
    expect(view.chapters.map((c) => c.text)).toEqual(["甲改的开头", chapters[1]!.text, "乙改的结尾"]);
    expect((await shelf.library.open(id, MAIN)).chapters).toEqual(chapters);

    await adopt(id, outer);
    expect((await shelf.library.compare(id, last)).into).toBe(MAIN);
    const done = await adopt(id, last);
    expect(done.branch).toBe(MAIN);
    expect(done.chapters.map((c) => c.text)).toEqual(["甲改的开头", "丙改的中间", "乙改的结尾"]);
  });

  test("枝条上新加、删掉的章节也跟着并过来", async () => {
    const id = await book();
    const node = await fork(id);
    const { chapters: more } = await shelf.library.arrange(id, node, { action: "add", after: "c3" });
    await write(id, { [more[3]!.id]: "第四章的正文" });
    await shelf.library.arrange(id, node, { action: "remove", chapterId: "c2" });
    const { steps } = await shelf.library.compare(id, node);
    expect(steps.map((s) => [s.id, s.how])).toEqual([["c2", "remove"], [more[3]!.id, "add"]]);
    const view = await adopt(id, node);
    expect(view.chapters.map((c) => c.title)).toEqual(["第一章 信", "第三章 考试", "第四章"]);
  });

  test("枝条上整理过的资料和处理过的改法，跟着章节过来，不用再问 AI", async () => {
    const id = await book();
    await readAll(id);
    const node = await fork(id);
    await write(id, { c1: `${chapters[0]!.text}\n她又看了一眼钢琴。` });
    await shelf.library.correct(id, { op: "fact", who: "阿照", was: { attr: "惯用手", value: "左撇子" }, to: { attr: "惯用手", value: "右撇子" } });
    await shelf.library.read(id, "c1", mockProvider());
    const { edits } = await shelf.library.revise(id, "c1", mockProvider());
    const mine = edits.find((e) => e.chapterId === "c1")!;
    await shelf.library.settleEdit(id, mine.id, { action: "adopt", text: mine.suggestion! });
    const view = await adopt(id, node);
    expect(view.stale).toEqual([]);
    expect(view.chapters[0]!.text).toContain("右撇子");
    expect(view.edits.find((e) => e.id === mine.id)).toMatchObject({ status: "adopted", chapterId: "c1" });
    expect(view.pending.chapterIds).not.toContain("c1");
    expect(view.pending.chapterIds).toContain("c2");
  });

  test("采用之后在主稿上找问题，枝条上问过的不再问", async () => {
    const id = await book();
    const node = await fork(id);
    await write(id, { c3: `${chapters[2]!.text}\n她拆了信。` });
    const first = await shelf.library.ask(id, { branch: node, chapterId: "c3" }, mockProvider());
    expect(first.view.questions.length).toBeGreaterThan(0);
    await adopt(id, node);
    const { view } = await shelf.library.ask(id, { branch: MAIN, chapterId: "c3" }, mockProvider());
    expect(view.questions).toHaveLength(first.view.questions.length);
  });
});

describe("去留都要写理由", () => {
  test.each(["", "  \n"])("理由是空的（%j）：不能采用、搁置或留作枯枝", async (reason) => {
    const id = await book();
    const node = await fork(id);
    await write(id, { c3: "她拆了信。" });
    await expect(adopt(id, node, {}, { basis: "self", reason })).rejects.toThrow("写一句");
    await expect(shelf.library.park(id, node, { basis: "self", reason })).rejects.toThrow("写一句");
    await expect(shelf.library.wither(id, node, { basis: "self", reason })).rejects.toThrow("写一句");
    expect(await branch(id, node)).toMatchObject({ status: "seed", reason: null });
    await shelf.library.open(id, MAIN);
    expect((await shelf.library.view(id)).chapters).toEqual(chapters);
  });

  test("留作枯枝：不占种子名额，写的字都在，随时能打开和恢复", async () => {
    const id = await book();
    const node = await fork(id);
    await write(id, { c3: "她拆了信。" });
    await shelf.library.wither(id, node, { basis: "reader", reason: "两个朋友都说太早" });
    expect(await branch(id, node)).toMatchObject({ status: "dead", basis: "reader", reason: "两个朋友都说太早" });
    await shelf.library.open(id, MAIN);
    for (const title of ["一", "二", "三"]) {
      await fork(id, title);
      await shelf.library.open(id, MAIN);
    }
    await expect(shelf.library.unpark(id, node)).rejects.toThrow("3 颗种子");
    expect((await shelf.library.open(id, node)).chapters[2]!.text).toBe("她拆了信。");
    await write(id, { c3: enough });
    await shelf.library.unpark(id, node);
    expect(await branch(id, node)).toMatchObject({ status: "alive", reason: null, basis: null });
  });

  test("活枝搁置前又删短了，恢复之后还是活枝", async () => {
    const id = await book();
    const node = await fork(id);
    await write(id, { c3: enough });
    await write(id, { c3: "删到只剩一句。" });
    await shelf.library.park(id, node, why);
    await shelf.library.wither(id, node, why);
    await shelf.library.unpark(id, node);
    expect((await branch(id, node)).status).toBe("alive");
  });

  test("以前搁置的枝条没有写依据，照样打得开", async () => {
    const id = await book();
    const node = await fork(id);
    await shelf.library.park(id, node, why);
    const path = join(shelf.root, id, "data/tree.json");
    const tree = JSON.parse(readFileSync(path, "utf8"));
    tree.nodes[0].decision = { reason: "先放着", at: "2026-12-27T00:00:00Z" };
    writeFileSync(path, JSON.stringify(tree));
    expect(await branch(id, node)).toMatchObject({ status: "parked", basis: "self", reason: "先放着" });
  });

  test("采用过的可以恢复，再采用一次", async () => {
    const id = await book();
    const node = await fork(id);
    await write(id, { c3: "她拆了信。" });
    await adopt(id, node);
    const [, before] = await shelf.library.archives(id);
    await shelf.library.restore(id, before!.id);
    await shelf.library.unpark(id, node);
    const view = await adopt(id, node);
    expect(view.chapters[2]!.text).toBe("她拆了信。");
  });
});

describe("并排比较", () => {
  test("只列和开枝时不一样的章节", async () => {
    const id = await book();
    const node = await fork(id);
    await write(id, { c3: "她拆了信。" });
    await shelf.library.open(id, MAIN);
    await write(id, { c1: "主稿后来改的" });
    const { changed, moved, steps, into } = await shelf.library.compare(id, node);
    expect(changed).toEqual([{ before: chapters[2], after: { ...chapters[2], text: "她拆了信。" } }]);
    expect(steps).toEqual([{ id: "c3", how: "change", now: chapters[2], mine: { ...chapters[2], text: "她拆了信。" } }]);
    expect({ moved, into }).toEqual({ moved: false, into: MAIN });
  });

  test("比较不改动任何东西，也不切换枝条", async () => {
    const id = await book();
    const node = await fork(id);
    await write(id, { c3: "还没存档的一句" });
    const before = await shelf.library.archives(id);
    await shelf.library.compare(id, node);
    expect((await shelf.library.view(id)).branch).toBe(node);
    expect(await shelf.library.archives(id)).toEqual(before);
    await expect(shelf.library.compare(id, MAIN)).rejects.toThrow("找不到这条枝");
  });
});
