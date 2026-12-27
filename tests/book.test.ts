import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { AiError, type AiRequest, type Provider } from "../src/ai/complete.ts";
import { mockProvider } from "../src/ai/mock.ts";
import { openLibrary } from "../src/book.ts";
import { openManuscript } from "../src/manuscript.ts";
import type { Change } from "../src/story.ts";
import type { Chapter } from "../src/text.ts";

const chapters = openManuscript("潮汐钟.txt", readFileSync(new URL("../fixtures/潮汐钟.txt", import.meta.url)));
const toRight: Change = {
  op: "fact",
  who: "阿照",
  was: { attr: "惯用手", value: "左撇子" },
  to: { attr: "惯用手", value: "右撇子" },
};

let root: string;
let library: ReturnType<typeof openLibrary>;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "试错 娱乐场-"));
  library = openLibrary(root);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

/** 用演示数据，并数一数调用了几次 */
function counting(send: Provider["send"] = mockProvider().send) {
  const received: AiRequest[] = [];
  const provider: Provider = { destination: "测试", send: (request) => (received.push(request), send(request)) };
  return { provider, received };
}
async function readAll(id: string, provider = mockProvider()) {
  for (const { id: chapterId } of chapters) await library.read(id, chapterId, provider);
  return library.merge(id, provider);
}
const textOf = async (id: string, chapterId = "c1") => (await library.view(id)).chapters.find((c) => c.id === chapterId)!.text;

describe("存稿子", () => {
  test("存进去再读出来，一个字不差", async () => {
    const { id } = await library.create("潮汐钟", chapters);
    expect((await library.view(id)).chapters).toEqual(chapters);
    expect(readFileSync(join(root, "潮汐钟/manuscript/chapters/c1.md"), "utf8")).toMatch(/^# 第一章 信\n　　邮差走后/);
    expect(await library.list()).toMatchObject([{ id: "潮汐钟", chapters: 3, tail: "走出考场时雨停了，码头上有人在卖蛏子，她买了一斤，想着阿照爱吃。" }]);
  });

  test("书名里有文件夹不能用的字，也能存", async () => {
    for (const name of ["她：忘了/还是不敢？", "CON", ".."]) await library.create(name, chapters);
    const names = (await library.list()).map((b) => b.id);
    expect(names).toHaveLength(3);
    expect(readdirSync(root).sort()).toEqual([...names].sort());
  });

  test("不能用编号去读别的文件夹", async () => {
    await expect(library.view("../..")).rejects.toThrow("找不到这本书");
    await expect(library.view("没有的书")).rejects.toThrow("找不到这本书");
  });

  test("再打开同一份稿子，接着上次的；内容不一样时先问作者", async () => {
    const { id } = await library.create("潮汐钟", chapters);
    expect(await library.create("潮汐钟", chapters)).toEqual({ id, state: "same" });

    const changed = chapters.with(1, { ...chapters[1]!, text: "　　没有台风。" });
    expect(await library.create("潮汐钟", changed)).toEqual({ id, state: "different" });
    expect(await textOf(id, "c2")).toBe(chapters[1]!.text);

    expect(await library.create("潮汐钟", changed, "look")).toEqual({ id, state: "different" });
    expect(await library.create("潮汐钟", changed, "copy")).toEqual({ id: "潮汐钟（2）", state: "new" });
    expect(await library.create("潮汐钟", changed, "update")).toEqual({ id, state: "updated" });
    expect(await textOf(id, "c2")).toBe("　　没有台风。");
  });

  test("只看看的时候，什么都不写", async () => {
    expect(await library.create("新书", chapters, "look")).toEqual({ id: "新书", state: "new" });
    expect(await library.list()).toEqual([]);
  });

  test("分章的方式不同，字都一样，算同一份稿子", async () => {
    const [first, second, third] = chapters as [Chapter, Chapter, Chapter];
    const joined = { ...first, text: `${first.text}\n\n${second.title}\n${second.text}` };
    const { id } = await library.create("书", [joined, third]);
    expect(await library.create("书", chapters)).toEqual({ id, state: "same" });
  });

  test("更新稿子时，标题一样的还是同一章；旧的内容找得回来", async () => {
    const { id } = await library.create("书", chapters);
    const next = [{ id: "c1", title: "楔子", text: "很久以前。" }, { ...chapters[2]!, id: "c2" }];
    await library.create("书", next, "update");
    expect((await library.view(id)).chapters.map((c) => [c.id, c.title])).toEqual([[expect.stringMatching(/^c\d+$/), "楔子"], ["c3", "第三章 考试"]]);

    const archives = await library.archives(id);
    expect(archives.map((a) => a.message)).toEqual(["用新的文件更新稿子", "打开稿子"]);
    const restored = await library.restore(id, archives[1]!.id);
    expect(restored.chapters).toEqual(chapters);
    expect(await library.archives(id)).toHaveLength(3); // 恢复也是一次新的存档，更新后的那一份还在
  });

  test("作者直接改了文件夹里的文件，下次改动之前会先存档", async () => {
    const { id } = await library.create("书", chapters);
    writeFileSync(join(root, "书/manuscript/chapters/c3.md"), "# 第三章 考试\n我在记事本里改的。\n");
    await library.create("书", chapters, "update");
    const [, mine] = await library.archives(id);
    expect((await library.restore(id, mine!.id)).chapters[2]!.text).toBe("我在记事本里改的。");
  });

  test("导出的 txt 能原样再打开", async () => {
    const { id } = await library.create("书", chapters);
    expect(openManuscript("书.txt", (await library.exportText(id)).text)).toEqual(chapters);
  });
});

describe("整理故事资料", () => {
  test("读完各章，人物、梗概、伏笔都在，出处都能在原文里找到", async () => {
    const { id } = await library.create("潮汐钟", chapters);
    expect((await library.view(id)).story.unread).toEqual(["c1", "c2", "c3"]);
    const { story } = await readAll(id);
    expect(story.unread).toEqual([]);
    expect(story.characters.map((c) => c.name)).toEqual(expect.arrayContaining(["林岚", "阿照", "沈姨"]));
    expect(story.threads.length).toBeGreaterThan(1);
    const quotes = [...story.characters.flatMap((c) => c.facts.flatMap((f) => f.quotes)), ...story.threads.flatMap((t) => t.steps.map((s) => s.quote))];
    expect(quotes.length).toBeGreaterThan(5);
    for (const q of quotes) expect(chapters.find((c) => c.id === q.chapterId)!.text.slice(q.start, q.end)).toBe(q.text);
  });

  test("没改过的章节不会重复问 AI，重新打开程序也一样", async () => {
    const { id } = await library.create("潮汐钟", chapters);
    const { provider, received } = counting();
    await readAll(id, provider);
    const before = received.length;
    library = openLibrary(root);
    await readAll(id, provider);
    expect(received).toHaveLength(before);
  });

  test("还没归并过时说一声，归并好了就不再提", async () => {
    const { id } = await library.create("潮汐钟", chapters);
    expect((await library.view(id)).unmerged).toBe(false); // 什么都没整理，谈不上归并
    for (const chapter of chapters) await library.read(id, chapter.id, mockProvider());
    expect((await library.view(id)).unmerged).toBe(true);
    expect((await library.merge(id, mockProvider())).unmerged).toBe(false);
  });

  test("归并没成功时，各章的结果照样能看", async () => {
    const { id } = await library.create("潮汐钟", chapters);
    const failing = counting(async (request) => {
      if (request.task === "merge") throw new AiError("连不上");
      return mockProvider().send(request);
    });
    await expect(readAll(id, failing.provider)).rejects.toThrow("连不上");
    expect((await library.view(id)).story.characters.length).toBeGreaterThan(2);
  });
});

describe("按资料改稿子", () => {
  async function ready() {
    const { id } = await library.create("潮汐钟", chapters);
    await readAll(id);
    return id;
  }

  test("改资料本身不动稿子，也不调用 AI；会说明还有几章要查", async () => {
    const id = await ready();
    const view = await library.correct(id, toRight);
    expect(view.chapters).toEqual(chapters);
    expect(view.edits).toEqual([]);
    expect(view.pending.changes).toMatchObject([{ text: "阿照的惯用手从「左撇子」改成「右撇子」" }]);
    expect(view.pending).toMatchObject({ started: false, more: 0 });
    expect(view.pending.chapterIds[0]).toBe("c1");
  });

  test("AI 只给改法，作者点了采用才改稿子；改之前的样子找得回来", async () => {
    const id = await ready();
    await library.correct(id, toRight);
    const { edits } = await library.revise(id, "c1", mockProvider());
    expect(edits).toMatchObject([{ chapterId: "c1", status: "open", suggestion: expect.stringContaining("右撇子") }]);
    expect(await textOf(id)).toBe(chapters[0]!.text);

    const adopted = await library.settleEdit(id, edits[0]!.id, { action: "adopt", text: edits[0]!.suggestion! });
    expect(adopted.chapters[0]!.text).toBe(chapters[0]!.text.replace("左撇子", "右撇子"));
    expect(adopted.story.unread).toEqual([]); // 改一句话，不用整章重新整理
    expect(adopted.edits[0]!.status).toBe("adopted");

    const undone = await library.settleEdit(id, edits[0]!.id, { action: "undo" });
    expect(undone.chapters).toEqual(chapters);
    expect(undone.edits[0]!.status).toBe("open");
    expect((await library.archives(id)).length).toBeGreaterThanOrEqual(3);
  });

  test("作者可以自己写，也可以保留原文", async () => {
    const id = await ready();
    await library.correct(id, toRight);
    const { edits } = await library.revise(id, "c1", mockProvider());
    expect((await library.settleEdit(id, edits[0]!.id, { action: "keep" })).edits[0]!.status).toBe("kept");
    await library.settleEdit(id, edits[0]!.id, { action: "undo" });
    await library.settleEdit(id, edits[0]!.id, { action: "adopt", text: "他右手写字，字很正。" });
    expect(await textOf(id)).toContain("他右手写字，字很正。");
  });

  test("相关的章节都查完，这处修改就算处理好了", async () => {
    const id = await ready();
    let view = await library.correct(id, toRight);
    for (const chapterId of view.pending.chapterIds) view = await library.revise(id, chapterId, mockProvider());
    expect(view.pending).toMatchObject({ changes: [], chapterIds: [] });
  });

  test("AI 出错时，这一章还算没查过", async () => {
    const id = await ready();
    await library.correct(id, toRight);
    const failing = counting(async () => {
      throw new AiError("余额不足");
    });
    await expect(library.revise(id, "c1", failing.provider)).rejects.toThrow("余额不足");
    expect((await library.view(id)).pending.chapterIds).toContain("c1");
  });

  test("作者说稿子不用改，就不再提醒", async () => {
    const id = await ready();
    const { pending } = await library.correct(id, toRight);
    expect((await library.dismiss(id, pending.changes[0]!.id)).pending.changes).toEqual([]);
  });

  test("改名不用问 AI，每一处都列出来等作者确认，改回去就都撤掉", async () => {
    const id = await ready();
    const view = await library.correct(id, { op: "name", who: "阿照", to: "阿昭" });
    const places = chapters.flatMap((c) => c.text.match(/阿照/g) ?? []).length;
    expect(view.edits).toHaveLength(places);
    expect(view.pending.changes).toEqual([]);
    expect((await library.correct(id, { op: "name", who: "阿照", to: "阿照" })).edits).toEqual([]);
  });

  test("改名的几处可以一起采用", async () => {
    const id = await ready();
    const { edits } = await library.correct(id, { op: "name", who: "阿照", to: "阿昭" });
    const view = await library.adoptAll(id, edits[0]!.correctionId);
    expect(view.chapters.map((c) => c.text)).toEqual(chapters.map((c) => c.text.replaceAll("阿照", "阿昭")));
    expect(view.story.characters.find((c) => c.key === "阿照")!.name).toBe("阿昭");
    // 再改一次名，从新名字接着改
    const again = await library.correct(id, { op: "name", who: "阿照", to: "阿钊" });
    expect(again.edits.filter((e) => e.status === "open")).toMatchObject(edits.map(() => ({ current: "阿昭", suggestion: "阿钊" })));
    // 改回原来的名字，稿子也能改回去
    const back = await library.correct(id, { op: "name", who: "阿照", to: "阿照" });
    expect((await library.adoptAll(id, back.edits[0]!.correctionId)).chapters).toEqual(chapters);
  });

  test("改名和改句子落在同一句时，两处都能改对", async () => {
    const id = await ready();
    await library.correct(id, { op: "fact", who: "阿照", was: null, to: { attr: "写字的手", value: "左手" } });
    const swapHand = counting(async (request) =>
      request.task === "revise"
        ? { text: JSON.stringify({ items: [{ change: 1, original: "阿照右手握着铅笔，在船票背面抄下一串数字，抄完就把船票折起来，塞进了袜子。", revised: "阿照左手握着铅笔，在船票背面抄下一串数字，抄完就把船票折起来，塞进了袜子。", reason: "写着右手" }] }), model: "m", inputTokens: 0, outputTokens: 0 }
        : mockProvider().send(request),
    );
    const { edits } = await library.revise(id, "c2", swapHand.provider);
    const line = edits.find((e) => e.status === "open")!;
    const renamed = await library.correct(id, { op: "name", who: "阿照", to: "阿昭" });
    // 先采用整句，句子里没处理的旧名字要重新列出来
    const after = await library.settleEdit(id, line.id, { action: "adopt", text: line.suggestion! });
    const names = (view: typeof after) => view.edits.filter((e) => e.current === "阿照").length;
    expect(names(after)).toBe(names(renamed));
    const done = await library.adoptAll(id, after.edits.find((e) => e.current === "阿照")!.correctionId);
    expect(done.chapters[1]!.text).toContain("阿昭左手握着铅笔");
    expect(done.chapters[1]!.text).not.toContain("阿照");
  });

  test("恢复以前的存档之后，资料的修改还在，稿子重新变成要查", async () => {
    const id = await ready();
    await library.correct(id, toRight);
    const { edits } = await library.revise(id, "c1", mockProvider());
    await library.settleEdit(id, edits[0]!.id, { action: "adopt", text: edits[0]!.suggestion! });
    const first = (await library.archives(id)).at(-1)!;
    const view = await library.restore(id, first.id);
    expect(view.chapters).toEqual(chapters);
    expect(view.story.characters.find((c) => c.name === "阿照")!.facts.map((f) => f.value)).toContain("右撇子");
    expect(view.pending.chapterIds).toContain("c1");
  });

  test("作者的修改每次都留一份备份", async () => {
    const id = await ready();
    await library.correct(id, toRight);
    await library.correct(id, { op: "character", who: "母亲", to: "added" });
    expect(readdirSync(join(root, id, "data/backup")).filter((f) => f.startsWith("corrections"))).toHaveLength(1);
  });

  test("不合理的修改会说明原因", async () => {
    const id = await ready();
    await expect(library.correct(id, { op: "name", who: "阿照", to: "林岚" })).rejects.toThrow("已经有");
    await expect(library.correct(id, { op: "character", who: "沈姨", to: "added" })).rejects.toThrow("已经有");
  });
});

describe("换一个地方放书", () => {
  const elsewhere = () => join(root, "../", `${basename(root)}-新的`);
  afterEach(() => rmSync(elsewhere(), { recursive: true, force: true }));

  test("把书一起带过去：存档和资料都在，原来的那份不动", async () => {
    const { id } = await library.create("书", chapters);
    await readAll(id);
    const before = await library.view(id);
    expect(await library.relocate(elsewhere(), true)).toBe(1);
    expect(library.root).toBe(elsewhere());
    const { version, folder, savedAt, ...after } = await library.view(id);
    expect(before).toMatchObject(after);
    expect(folder).toBe(join(elsewhere(), id));
    expect(Date.parse(savedAt)).toBeCloseTo(Date.parse(before.savedAt), -3);
    expect(await library.archives(id)).toHaveLength(1);
    await openLibrary(elsewhere()).view(id);
    expect((await openLibrary(root).view(id)).chapters).toEqual(chapters);
    expect(readdirSync(elsewhere())).toEqual([id]); // 没有留下复制到一半的
  });

  test("只换位置：新的地方是空的，原来的书还在原处", async () => {
    await library.create("书", chapters);
    expect(await library.relocate(elsewhere(), false)).toBe(0);
    expect(await library.list()).toEqual([]);
    expect(await openLibrary(root).list()).toHaveLength(1);
  });

  test("那里已经有同名的书：不搬，也不覆盖", async () => {
    await library.create("书", chapters);
    await openLibrary(elsewhere()).create("书", chapters.with(0, { ...chapters[0]!, text: "别的" }));
    await expect(library.relocate(elsewhere(), true)).rejects.toThrow("《书》");
    expect(library.root).toBe(root);
    expect((await openLibrary(elsewhere()).view("书")).chapters[0]!.text).toBe("别的");
  });

  test.each([
    ["不完整的位置", () => "小说", "完整"],
    ["空的", () => "  ", "完整"],
    ["现在的位置", () => root, "已经"],
    ["现在的文件夹里面", () => join(root, "书", "里面"), "里面"],
    ["放不进去的地方", () => join(root, "一个文件", "里面"), "写不进去"],
  ])("%s：不换", async (name, where, message) => {
    await library.create("书", chapters);
    if (name === "放不进去的地方") {
      writeFileSync(elsewhere(), "占住");
      await expect(library.relocate(join(elsewhere(), "里面"), true)).rejects.toThrow(message);
    } else await expect(library.relocate(where(), true)).rejects.toThrow(message);
    expect(library.root).toBe(root);
  });

  test("放书的硬盘没插好：说明原因，不当成一本书都没有", async () => {
    const away = openLibrary(elsewhere(), { settled: true });
    await expect(away.list()).rejects.toThrow("找不到放书的文件夹");
    await expect(away.create("书", chapters)).rejects.toThrow("找不到放书的文件夹");
    expect(existsSync(elsewhere())).toBe(false);
  });
});
