import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { mockProvider } from "../src/ai/mock.ts";
import { openLibrary } from "../src/book.ts";
import { MAIN } from "../src/config.ts";
import { openFile } from "../src/manuscript.ts";
import { fingerprint } from "../src/text.ts";
import { pathTo } from "../web/passages.ts";
import { chapters, useShelf } from "./helpers.ts";

const { shelf, write, readAll, textOf } = useShelf();
const book = async () => (await shelf.library.create("书", chapters)).id;
const fork = async (id: string, title = "他没有回头", chapterId = "c3") =>
  shelf.library.fork(id, { branch: (await shelf.library.view(id)).branch, title, chapterId });
const file = (id: string, path: string) => join(shelf.root, id, path);

describe("开枝和切换", () => {
  test("新枝条从现在的样子开始，开了就在上面写", async () => {
    const id = await book();
    await write(id, { c3: "刚写的，还没存档。" });
    const view = await fork(id, "  他没有回头 ");
    expect(view.branch).not.toBe(MAIN);
    expect(view.chapters[2]!.text).toBe("刚写的，还没存档。");
    expect(view.branches).toEqual([
      {
        ...{ id: view.branch, parentId: MAIN, title: "他没有回头", startChapterId: "c3", written: 0, savedAt: expect.any(String) },
        ...{ status: "seed", answer: null, hint: null, reason: null, basis: null, readingIds: [] },
      },
    ]);
  });

  test("在枝条上改三章，切回主稿后内容不变；再切回去，改动还在", async () => {
    const id = await book();
    const { branch } = await fork(id);
    const changed = { c1: "枝条一", c2: "枝条二", c3: "枝条三" };
    await write(id, changed);
    const main = await shelf.library.open(id, MAIN);
    expect(main.branch).toBe(MAIN);
    expect(main.chapters).toEqual(chapters);
    const back = await shelf.library.open(id, branch);
    expect(back.chapters.map((c) => c.text)).toEqual(Object.values(changed));
    // 关掉程序再打开，还在这条枝上
    expect(await openLibrary(shelf.root).view(id)).toMatchObject({ branch, chapters: back.chapters });
  });

  test("枝条上加的、删的、换了顺序的章节，不影响主稿", async () => {
    const id = await book();
    const { branch } = await fork(id);
    await shelf.library.arrange(id, branch, { action: "add", after: "c3" });
    await shelf.library.arrange(id, branch, { action: "remove", chapterId: "c1" });
    const { chapters: mine } = await shelf.library.arrange(id, branch, { action: "up", chapterId: "c3" });
    expect((await shelf.library.open(id, MAIN)).chapters).toEqual(chapters);
    expect(readdirSync(file(id, "manuscript/chapters")).sort()).toEqual(["c1.md", "c2.md", "c3.md"]);
    expect((await shelf.library.open(id, branch)).chapters).toEqual(mine);
  });

  test("枝条上还能再开枝", async () => {
    const id = await book();
    const first = await fork(id, "甲");
    await write(id, { c3: "甲写的" });
    const second = await fork(id, "乙", "c2");
    expect(second.chapters[2]!.text).toBe("甲写的");
    expect(second.branches.find((b) => b.id === second.branch)).toMatchObject({ parentId: first.branch, title: "乙", startChapterId: "c2" });
    await write(id, { c3: "乙写的" });
    expect((await shelf.library.open(id, first.branch)).chapters[2]!.text).toBe("甲写的");
  });

  test("切换之后只改一章，存档里其余各章不会串成别的枝条的", async () => {
    const id = await book();
    const { branch } = await fork(id);
    await write(id, { c1: "枝条一", c2: "枝条二" });
    await shelf.library.open(id, MAIN);
    await write(id, { c3: "主稿三" }, "manual");
    await shelf.library.open(id, branch);
    const main = await shelf.library.open(id, MAIN);
    expect(main.chapters.map((c) => c.text)).toEqual([chapters[0]!.text, chapters[1]!.text, "主稿三"]);
  });

  test("各有各的存档：在枝条上恢复，主稿不受影响", async () => {
    const id = await book();
    const { branch } = await fork(id);
    await write(id, { c1: "第一版" }, "manual");
    await write(id, { c1: "第二版" }, "manual");
    const archives = await shelf.library.archives(id);
    expect(archives.map((a) => a.message)).toEqual(["手动存档", "手动存档", "打开稿子"]);
    expect((await shelf.library.restore(id, archives[1]!.id)).chapters[0]!.text).toBe("第一版");
    await shelf.library.open(id, MAIN);
    expect((await shelf.library.archives(id)).map((a) => a.message)).toEqual(["打开稿子"]);
    expect(branch).toBeTruthy();
  });

  test("别的窗口切换过，这边写的不会存到别的枝条上", async () => {
    const id = await book();
    const { branch } = await fork(id);
    await shelf.library.open(id, MAIN);
    const c1 = chapters[0]!;
    const late = { branch, chapters: [{ ...c1, text: "写给枝条的", was: fingerprint(c1) }] };
    await expect(shelf.library.write(id, late)).rejects.toThrow("另一条枝");
    await expect(shelf.library.arrange(id, branch, { action: "add", after: "c1" })).rejects.toThrow("另一条枝");
    expect(await textOf(id)).toBe(c1.text);
  });

  test("没有这条枝时说清楚", async () => {
    const id = await book();
    await expect(shelf.library.open(id, "../别处")).rejects.toThrow("找不到这条枝");
    await expect(fork(id, "   ")).rejects.toThrow("名字");
  });
});

describe("切换到一半断电", () => {
  test("重新打开时接着换完，两边的字都不丢", async () => {
    const id = await book();
    const { branch } = await fork(id);
    await write(id, { c1: "枝条一", c2: "枝条二" });
    await shelf.library.open(id, MAIN);
    // 装作正要换到枝条上，只写好了一章
    writeFileSync(file(id, "data/switching.json"), JSON.stringify({ to: branch }));
    writeFileSync(file(id, "manuscript/chapters/c1.md"), "# 第一章 信\n枝条一\n");
    const library = openLibrary(shelf.root);
    const view = await library.view(id);
    expect(view.branch).toBe(branch);
    expect(view.chapters.map((c) => c.text)).toEqual(["枝条一", "枝条二", chapters[2]!.text]);
    expect(existsSync(file(id, "data/switching.json"))).toBe(false);
    expect((await library.open(id, MAIN)).chapters).toEqual(chapters);
  });
});

describe("故事资料在各条枝上", () => {
  const toRight = { op: "fact", who: "阿照", was: { attr: "惯用手", value: "左撇子" }, to: { attr: "惯用手", value: "右撇子" } } as const;

  test("没改过的章节共用整理结果；作者的修改处处有效", async () => {
    const id = await book();
    await readAll(id);
    await fork(id);
    await write(id, { c3: "　　重写。" });
    const mine = await shelf.library.correct(id, toRight);
    expect(mine.stale).toEqual(["c3"]);
    const main = await shelf.library.open(id, MAIN);
    expect(main.stale).toEqual([]);
    expect(main.story.characters.find((c) => c.name === "阿照")!.facts.map((f) => f.value)).toContain("右撇子");
  });

  test("在枝条上改好了，主稿还没改，要各算各的", async () => {
    const id = await book();
    await readAll(id);
    const { branch } = await fork(id);
    let view = await shelf.library.correct(id, toRight);
    for (const chapterId of view.pending.chapterIds) view = await shelf.library.revise(id, chapterId, mockProvider());
    const edit = view.edits[0]!;
    await shelf.library.settleEdit(id, edit.id, { action: "adopt", text: edit.suggestion! });

    const main = await shelf.library.open(id, MAIN);
    expect(main.chapters).toEqual(chapters);
    expect(main.edits).toEqual([]);
    expect(main.pending.changes).toHaveLength(1);
    const back = await shelf.library.open(id, branch);
    expect(back.pending.changes).toEqual([]);
    expect(back.edits[0]).toMatchObject({ id: edit.id, status: "adopted" });
  });

  test("说过稿子不用改的，到哪条枝上都不再问", async () => {
    const id = await book();
    await readAll(id);
    await fork(id);
    const { pending } = await shelf.library.correct(id, toRight);
    await shelf.library.dismiss(id, pending.changes[0]!.id);
    expect((await shelf.library.open(id, MAIN)).pending.changes).toEqual([]);
  });

  test("改名之后换一条枝，要改的地方按那条枝的正文重新找", async () => {
    const id = await book();
    await readAll(id);
    await fork(id);
    await write(id, { c1: "　　阿照。", c2: "　　", c3: "　　" });
    expect((await shelf.library.correct(id, { op: "name", who: "阿照", to: "阿昭" })).edits).toHaveLength(1);
    const places = chapters.flatMap((c) => c.text.match(/阿照/g) ?? []).length;
    expect((await shelf.library.open(id, MAIN)).edits).toHaveLength(places);
  });

  test("等 AI 的时候换了枝条，查到的不会记到别的枝条上", async () => {
    const id = await book();
    await readAll(id);
    await fork(id);
    await shelf.library.correct(id, toRight);
    const slow = { destination: "测试", send: async (request: Parameters<ReturnType<typeof mockProvider>["send"]>[0]) => {
      await shelf.library.open(id, MAIN);
      return mockProvider().send(request);
    } };
    const view = await shelf.library.revise(id, "c1", slow);
    expect(view.branch).toBe(MAIN);
    expect(view.edits).toEqual([]);
    expect(view.pending.started).toBe(false);
  });
});

describe("枝条的字数、导出和更新", () => {
  test("新增字数随写随算，离开之后也记得", async () => {
    const id = await book();
    const { branch } = await fork(id);
    const written = await write(id, { c3: `${chapters[2]!.text}\n　　他没有回头，一直走到海边。` });
    expect(written.branches[0]!.written).toBe(11);
    expect((await shelf.library.open(id, MAIN)).branches[0]).toMatchObject({ id: branch, written: 11 });
  });

  test("主稿和任何一条枝都能导出", async () => {
    const id = await book();
    const { branch } = await fork(id, "他没有/回头");
    await write(id, { c1: "枝条一" });
    expect(await shelf.library.exportText(id, MAIN)).toEqual({ name: "书.txt", text: expect.stringContaining(chapters[0]!.text) });
    expect(await shelf.library.exportText(id, branch)).toEqual({ name: "书（他没有_回头）.txt", text: expect.stringContaining("枝条一") });
    await shelf.library.open(id, MAIN);
    expect((await shelf.library.exportText(id, branch)).text).toContain("枝条一");
    const word = await shelf.library.exportWord(id, branch);
    expect(word.name).toBe("书（他没有_回头）.docx");
    expect((await openFile(word.name, word.file)).map((c) => c.text)).toEqual(["枝条一", chapters[1]!.text, chapters[2]!.text]);
  });

  test("用文件更新的是主稿，枝条不动", async () => {
    const id = await book();
    const { branch } = await fork(id);
    await write(id, { c1: "枝条一" });
    const next = chapters.with(0, { ...chapters[0]!, text: "文件里的新内容" });
    expect(await shelf.library.create("书", chapters)).toEqual({ id, state: "same" }); // 和主稿一样
    await shelf.library.create("书", next, "update");
    expect(await shelf.library.view(id)).toMatchObject({ branch: MAIN, chapters: [{ text: "文件里的新内容" }, {}, {}] });
    expect((await shelf.library.open(id, branch)).chapters[0]!.text).toBe("枝条一");
  });

  test("树的文件每次改动都留备份", async () => {
    const id = await book();
    await fork(id, "甲");
    await fork(id, "乙");
    expect(JSON.parse(readFileSync(file(id, "data/tree.json"), "utf8"))).toMatchObject({ version: 1, nodes: [{ title: "甲" }, { title: "乙" }] });
    expect(readdirSync(file(id, "data/backup")).some((name) => name.startsWith("tree-"))).toBe(true);
  });
});

describe("从主稿走到这条枝", () => {
  const branches = [{ id: "a", parentId: MAIN, title: "甲" }, { id: "b", parentId: "a", title: "乙" }, { id: "c", parentId: MAIN, title: "丙" }];
  test.each([
    [MAIN, []],
    ["c", ["丙"]],
    ["b", ["甲", "乙"]],
  ])("%s", (id, titles) => expect(pathTo(branches, id).map((b) => b.title)).toEqual(titles));
});
