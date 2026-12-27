import { describe, expect, test } from "vitest";
import { fitChapters, type Known, openManuscript } from "../src/manuscript.ts";
import type { Character, Story, Thread } from "../src/story.ts";
import type { Chapter } from "../src/text.ts";

const bytes = (text: string) => new TextEncoder().encode(text);

describe("打开稿子", () => {
  test("分好章，文件名当作没有标题时的章名", () => {
    expect(openManuscript("旧稿.txt", bytes("只有一段。"))).toEqual([{ id: "c1", title: "旧稿", text: "只有一段。" }]);
  });
  test("读不了的格式说明怎么另存", () => {
    expect(() => openManuscript("稿子.WPS", bytes("PK"))).toThrow(/另存为/);
  });
  test("空文件", () => {
    expect(() => openManuscript("空.txt", bytes(" \n"))).toThrow(/没有文字/);
  });
});

describe("找问题时发哪几章的全文", () => {
  const chapter = (n: number, text: string): Chapter => ({ id: `c${n}`, title: `第${n}章`, text });
  const person = (name: string, aliases: string[] = []): Character => ({ key: name, name, aliases, former: [], facts: [], last: null, mine: false });
  const thread = (chapterId: string, resolved = false): Thread => ({
    ...{ desc: "一条伏笔", resolved, mine: false, was: null },
    steps: [{ action: "planted", quote: { chapterId, text: "", start: 0, end: 0 } }],
  });
  const known = (ids: string[], story: Partial<Story> = {}): Known => ({
    fresh: new Set(ids),
    story: { characters: [], plots: [], threads: [], removed: [], unread: [], ...story },
  });
  const ids = (chapters: Chapter[]) => chapters.map((c) => c.id);

  test("没有整理过资料：从当前章往前，放得下的都发", () => {
    const long = (n: number) => chapter(n, "字".repeat(14_000));
    const { sent, skipped, count } = fitChapters([long(1), long(2), long(3)]);
    expect([ids(sent), ids(skipped), count]).toEqual([["c2", "c3"], ["c1"], 28_000]);
  });

  test("最后几章还是空的：当前章是写了字的最后一章", () => {
    expect(ids(fitChapters([chapter(1, "甲"), chapter(2, "乙"), chapter(3, "　　")]).sent)).toEqual(["c1", "c2"]);
    expect(() => fitChapters([chapter(1, "　　"), chapter(2, "")])).toThrow("先写一点");
  });

  test("整理过的看资料就够了，只再发两章：同样的人物多，或者有没交代的伏笔", () => {
    const chapters = [chapter(1, "阿照和弟弟"), chapter(2, "沈姨"), chapter(3, "谁也没有"), chapter(4, "沈姨"), chapter(5, "谁也没有"), chapter(6, "阿照看见沈姨")];
    const story = { characters: [person("阿照"), person("沈姨")], threads: [thread("c1"), thread("c3", true)] };
    const { sent, skipped } = fitChapters(chapters, known(["c1", "c2", "c3", "c4", "c5"], story));
    expect(ids(sent)).toEqual(["c1", "c4", "c6"]);
    expect(skipped).toEqual([]);
  });

  test("称呼不同也认得是同一个人；都不相关时，发离得最近的两章", () => {
    const chapters = [chapter(1, "弟弟睡了"), chapter(2, "甲"), chapter(3, "乙"), chapter(4, "丙"), chapter(5, "阿照醒了")];
    const fresh = ["c1", "c2", "c3", "c4"];
    expect(ids(fitChapters(chapters, known(fresh, { characters: [person("阿照", ["弟弟"])] })).sent)).toEqual(["c1", "c4", "c5"]);
    expect(ids(fitChapters(chapters, known(fresh)).sent)).toEqual(["c3", "c4", "c5"]);
  });

  test("没整理过、后来改过的章节没有资料可看，先发它们；放不下时先减相关章节", () => {
    const long = (n: number, size: number) => chapter(n, "字".repeat(size));
    const { sent, skipped } = fitChapters([long(1, 9000), long(2, 9000), long(3, 9000), long(4, 9000)], known(["c1", "c3"]));
    expect(ids(sent)).toEqual(["c2", "c3", "c4"]);
    expect(skipped).toEqual([]);
    const tight = fitChapters([long(1, 9000), long(2, 9000), long(3, 9000), long(4, 9000)], known(["c3"]));
    expect([ids(tight.sent), ids(tight.skipped)]).toEqual([["c1", "c2", "c4"], []]);
  });
});
