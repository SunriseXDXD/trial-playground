import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, test, vi } from "vitest";
import { mockProvider } from "../src/ai/mock.ts";
import { openLibrary } from "../src/book.ts";
import { fingerprint } from "../src/text.ts";
import { chapters, useShelf } from "./helpers.ts";

const { shelf, write, readAll } = useShelf();
const book = async () => (await shelf.library.create("书", chapters)).id;
const messages = async (id: string) => (await shelf.library.archives(id)).map((a) => a.message);
afterEach(() => vi.useRealTimers());

describe("写", () => {
  test("写的字马上在硬盘上，程序突然关掉也还在", async () => {
    const id = await book();
    const view = await write(id, { c2: "　　重写第二章。\n\n　　\n" });
    expect(view.chapters[1]!.text).toBe("　　重写第二章。\n\n　　\n");
    expect(view.chapters[0]).toEqual(chapters[0]);
    expect(readFileSync(join(shelf.root, id, "manuscript/chapters/c2.md"), "utf8")).toBe("# 第二章 台风\n　　重写第二章。\n\n　　\n\n");
    expect((await openLibrary(shelf.root).view(id)).chapters).toEqual(view.chapters);
  });

  test("章名也能改，清空了也行", async () => {
    const id = await book();
    const [c1] = (await shelf.library.view(id)).chapters;
    const view = await shelf.library.write(id, { branch: "main", chapters: [{ ...c1!, title: "", was: fingerprint(c1!) }] });
    expect(view.chapters[0]).toEqual({ ...c1, title: "" });
  });

  test("平时只存文件，按了存档才留下一个能找回的版本；没改动时不留空的", async () => {
    const id = await book();
    await write(id, { c1: "一。" });
    expect(await messages(id)).toEqual(["打开稿子"]);
    await write(id, { c1: "二。" }, "manual");
    await write(id, {}, "manual");
    expect(await messages(id)).toEqual(["手动存档", "打开稿子"]);
  });

  test("连着写满十分钟，自动存档一次", async () => {
    const id = await book();
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 9 * 60_000 });
    await write(id, { c1: "一。" });
    expect(await messages(id)).toHaveLength(1);
    vi.setSystemTime(Date.now() + 2 * 60_000);
    await write(id, { c1: "二。" });
    await write(id, { c1: "三。" });
    expect(await messages(id)).toEqual(["自动存档", "打开稿子"]);
  });

  test("别的窗口或记事本里也改了同一章：两份都找得到", async () => {
    const id = await book();
    const seen = (await shelf.library.view(id)).chapters[0]!;
    writeFileSync(join(shelf.root, id, "manuscript/chapters/c1.md"), "# 第一章 信\n记事本里写的。\n");
    const view = await shelf.library.write(id, { branch: "main", chapters: [{ ...seen, text: "页面里写的。", was: fingerprint(seen) }] });
    expect(view.chapters[0]!.text).toBe("页面里写的。");
    const [other] = await shelf.library.archives(id);
    expect((await shelf.library.restore(id, other!.id)).chapters[0]!.text).toBe("记事本里写的。");
  });

  test("要存的那一章已经不在了，说清楚，不悄悄丢掉", async () => {
    const id = await book();
    const lost = { id: "c9", title: "九", text: "字", was: "" };
    await expect(shelf.library.write(id, { branch: "main", chapters: [lost] })).rejects.toThrow("复制");
  });
});

describe("写的时候，故事资料怎么办", () => {
  test("改过的一章，资料先留着旧的，标明要重新整理；改回去就不用了", async () => {
    const id = await book();
    const before = await readAll(id);
    expect(before.stale).toEqual([]);
    const after = await write(id, { c1: `${chapters[0]!.text}\n　　又写了一段。` });
    expect(after.stale).toEqual(["c1"]);
    expect(after.story.unread).toEqual([]);
    expect(after.story.characters).toEqual(before.story.characters);
    expect((await write(id, { c1: chapters[0]!.text })).stale).toEqual([]);
  });

  test("出处那句话删掉了，资料还在，只是没有出处", async () => {
    const id = await book();
    const facts = (await readAll(id)).story.characters.find((c) => c.name === "阿照")!.facts;
    const after = await write(id, { c1: "　　全删了。" });
    const now = after.story.characters.find((c) => c.name === "阿照")!.facts;
    expect(now.map((f) => f.value)).toEqual(facts.map((f) => f.value));
    expect(now.flatMap((f) => f.quotes).filter((q) => q.chapterId === "c1")).toEqual([]);
  });

  test("重新整理那一章之后，不再提醒", async () => {
    const id = await book();
    await readAll(id);
    await write(id, { c1: `　　开头加一句。\n${chapters[0]!.text}` });
    expect((await shelf.library.read(id, "c1", mockProvider())).stale).toEqual([]);
  });

  test("AI 正在读的时候作者又写了几句：读到的结果留着，算旧的", async () => {
    const id = await book();
    const slow = { destination: "测试", send: async (request: Parameters<ReturnType<typeof mockProvider>["send"]>[0]) => {
      await write(id, { c1: `${chapters[0]!.text}\n　　边读边写。` });
      return mockProvider().send(request);
    } };
    const view = await shelf.library.read(id, "c1", slow);
    expect(view.stale).toEqual(["c1"]);
    expect(view.story.characters.length).toBeGreaterThan(0);
  });

  test("空的一章不用整理", async () => {
    const { id } = await shelf.library.create("新书", [{ id: "c1", title: "第一章", text: "　　" }]);
    expect((await shelf.library.view(id)).story.unread).toEqual([]);
  });

  test("作者自己改掉了 AI 指出的那一句，跟着去掉；没指出的地方照旧", async () => {
    const id = await book();
    await readAll(id);
    await shelf.library.correct(id, { op: "fact", who: "阿照", was: { attr: "惯用手", value: "左撇子" }, to: { attr: "惯用手", value: "右撇子" } });
    const { edits } = await shelf.library.revise(id, "c1", mockProvider());
    const pushed = await write(id, { c1: `　　前面加一句。\n${chapters[0]!.text}` });
    expect(pushed.edits[0]!.start).toBe(edits[0]!.start + "　　前面加一句。\n".length);
    const rewritten = await write(id, { c1: "　　整章重写。" });
    expect(rewritten.edits).toEqual([]);
  });

  test("采用过的一句又自己改写了，不再要求重新查", async () => {
    const id = await book();
    await readAll(id);
    await shelf.library.correct(id, { op: "fact", who: "阿照", was: { attr: "惯用手", value: "左撇子" }, to: { attr: "惯用手", value: "右撇子" } });
    const { edits } = await shelf.library.revise(id, "c1", mockProvider());
    const { chapters: now } = await shelf.library.settleEdit(id, edits[0]!.id, { action: "adopt", text: edits[0]!.suggestion! });
    const after = await write(id, { c1: now[0]!.text.replace(edits[0]!.suggestion!, "他用哪只手都行。") });
    expect(after.pending.chapterIds).not.toContain("c1");
  });
});

describe("增删和调整章节", () => {
  const titles = async (id: string) => (await shelf.library.view(id)).chapters.map((c) => c.title);

  test("接在最后的新章节，编号往下排，首行缩进跟着前一章", async () => {
    const id = await book();
    const view = await shelf.library.arrange(id, "main", { action: "add", after: "c3" });
    expect(view.chapters.at(-1)).toEqual({ id: expect.stringMatching(/^c\d+$/), title: "第四章", text: "　　" });
    expect(new Set(view.chapters.map((c) => c.id)).size).toBe(4);
  });

  test("插在中间的，不编号", async () => {
    const id = await book();
    await shelf.library.arrange(id, "main", { action: "add", after: "c1" });
    expect(await titles(id)).toEqual(["第一章 信", "新的一章", "第二章 台风", "第三章 考试"]);
  });

  test("上移、下移，到头了就不动", async () => {
    const id = await book();
    await shelf.library.arrange(id, "main", { action: "up", chapterId: "c3" });
    expect(await titles(id)).toEqual(["第一章 信", "第三章 考试", "第二章 台风"]);
    await shelf.library.arrange(id, "main", { action: "up", chapterId: "c1" });
    await shelf.library.arrange(id, "main", { action: "down", chapterId: "c3" });
    expect(await titles(id)).toEqual(["第一章 信", "第二章 台风", "第三章 考试"]);
  });

  test("删掉的一章，从存档里找得回来；最后一章不能删", async () => {
    const id = await book();
    await write(id, { c2: "刚写的，还没存档。" });
    const view = await shelf.library.arrange(id, "main", { action: "remove", chapterId: "c2" });
    expect(view.chapters.map((c) => c.id)).toEqual(["c1", "c3"]);
    const [, before] = await shelf.library.archives(id);
    expect((await shelf.library.restore(id, before!.id)).chapters[1]!.text).toBe("刚写的，还没存档。");
    const { id: single } = await shelf.library.create("一章", [chapters[0]!]);
    await expect(shelf.library.arrange(single, "main", { action: "remove", chapterId: "c1" })).rejects.toThrow("只剩这一章");
  });

  test("并到上一章再从原处分开，字都还在", async () => {
    const id = await book();
    await readAll(id);
    const joined = await shelf.library.arrange(id, "main", { action: "join", chapterId: "c2" });
    expect(joined.chapters.map((c) => c.id)).toEqual(["c1", "c3"]);
    expect(joined.story.unread).toEqual([]); // 两章的资料也合在一起，不用重新问 AI
    expect(joined.stale).toEqual([]);
    const at = joined.chapters[0]!.text.indexOf("第二章 台风");
    const split = await shelf.library.arrange(id, "main", { action: "split", chapterId: "c1", at });
    expect(split.chapters.map(({ title, text }) => ({ title, text }))).toEqual(chapters.map(({ title, text }) => ({ title, text })));
  });

  test("分章时，后一半没有章名就先叫新的一章；光标在头尾时说明怎么做", async () => {
    const { id } = await shelf.library.create("书", [{ id: "c1", title: "一", text: "甲。\n乙。\n\n丙。" }]);
    const view = await shelf.library.arrange(id, "main", { action: "split", chapterId: "c1", at: 3 });
    expect(view.chapters.map(({ title, text }) => [title, text])).toEqual([["一", "甲。"], ["新的一章", "乙。\n\n丙。"]]);
    for (const at of [0, 99]) await expect(shelf.library.arrange(id, "main", { action: "split", chapterId: "c1", at })).rejects.toThrow("光标");
  });

  test("合并和分开时，还没决定的几处改法跟着走", async () => {
    const id = await book();
    await readAll(id);
    const { edits } = await shelf.library.correct(id, { op: "name", who: "阿照", to: "阿昭" });
    const joined = await shelf.library.arrange(id, "main", { action: "join", chapterId: "c2" });
    expect(joined.edits).toHaveLength(edits.length);
    for (const e of joined.edits) expect(joined.chapters.find((c) => c.id === e.chapterId)!.text.startsWith("阿照", e.start)).toBe(true);
    const at = joined.chapters[0]!.text.indexOf("第二章 台风");
    const split = await shelf.library.arrange(id, "main", { action: "split", chapterId: "c1", at });
    expect(split.edits.map((e) => e.id).sort()).toEqual(joined.edits.map((e) => e.id).sort());
  });
});
