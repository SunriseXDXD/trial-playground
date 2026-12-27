import { describe, expect, test } from "vitest";
import { complete } from "../src/ai/complete.ts";
import { mockProvider } from "../src/ai/mock.ts";
import { buildImpactRequest } from "../src/ai/prompts.ts";
import { planAdoption, type Versions } from "../src/adopt.ts";
import { MAIN } from "../src/config.ts";
import { checkImpact, chaptersAfter, describeSteps } from "../src/impact.ts";
import { ImpactAnswer } from "../src/schema.ts";
import type { Story } from "../src/story.ts";
import type { Chapter } from "../src/text.ts";
import { chapters, useShelf } from "./helpers.ts";

const c = (id: string, text: string): Chapter => ({ id, title: id, text });
const person = (name: string, aliases: string[] = []) => ({ key: name, name, aliases, former: [], facts: [], last: null, mine: false });
const story = (over: Partial<Story> = {}): Story => ({ characters: [], plots: [], threads: [], removed: [], unread: [], ...over });
const base = [c("c1", "林岚藏起了信。"), c("c2", "雨下了一夜。"), c("c3", "姐姐去考试。"), c("c4", "沈姨来借蜡烛。"), c("c5", "　\n")];
const versions = (mine: Chapter[], up = base): Versions => ({ bases: [base], up, mine });
const changed = (id: string, text: string) => base.map((x) => (x.id === id ? c(id, text) : x));

describe("影响检查：查哪几章", () => {
  const after = (v: Versions, s = story()) => chaptersAfter(v, planAdoption(v), s);
  test("只查改动之后的，改过的那几章和空的不查", () => {
    expect(after(versions(changed("c2", "天晴了。")))).toEqual(["c3", "c4"]);
    expect(after(versions(changed("c4", "天晴了。")))).toEqual([]);
    expect(after(versions(base.filter((x) => x.id !== "c2")))).toEqual(["c3", "c4"]);
  });
  test("有故事资料时，只查有共同人物的，换个称呼也认得", () => {
    const people = story({ characters: [person("林岚", ["姐姐"]), person("沈姨")] });
    expect(after(versions(changed("c1", "林岚烧掉了信。")), people)).toEqual(["c3"]);
  });
  test("改动碰到了一条线索，后面提到它的章节也查", () => {
    const step = (chapterId: string, text: string) => ({ action: "planted" as const, quote: { chapterId, text, start: 0, end: text.length } });
    const thread = { desc: "信", resolved: false, mine: false, was: null, steps: [step("c1", "藏起了信"), step("c4", "来借蜡烛")] };
    expect(after(versions(changed("c1", "什么也没发生。")), story({ characters: [person("阿照")], threads: [thread] }))).toEqual(["c4"]);
  });
});

describe("影响检查：告诉 AI 改了什么", () => {
  test("只写改动的段落，原来的和改成的都写", () => {
    const v = versions([c("c1", "林岚藏起了信。\n她拆开看了。"), ...base.slice(1, 3), c("n1", "新的一章。")]);
    const { text, cut } = describeSteps(planAdoption(v));
    expect(text).toContain("「c1」\n改成：\n她拆开看了。");
    expect(text).not.toContain("藏起了信");
    expect(text).toContain("删掉「c4」这一章，原来写的是：\n沈姨来借蜡烛。");
    expect(text).toContain("新加「n1」这一章：\n新的一章。");
    expect(cut).toBe(false);
  });
  test("改动太长时只带前面的，并且说得出来", () => {
    const v = versions(changed("c1", Array.from({ length: 300 }, (_, i) => `${i}${"字".repeat(60)}`).join("\n")));
    const { text, cut } = describeSteps(planAdoption(v));
    expect(cut).toBe(true);
    expect(text.length).toBeLessThan(10_200);
  });
});

describe("影响检查：核对 AI 的回答", () => {
  const chapter = c("c3", "他说：“信还在琴里。”\n她点点头。");
  const item = (over = {}) => ({ type: "conflict" as const, quote: "信还在琴里", note: "信已经被拆开带走了", ...over });
  test("引用在这一章里找得到才留下，并记下位置", () => {
    expect(checkImpact([item(), item({ quote: "信已经烧掉了" }), item({ quote: "信" })], chapter)).toEqual([
      { chapterId: "c3", type: "conflict", quote: { text: "信还在琴里", start: 4, end: 9 }, note: "信已经被拆开带走了" },
    ]);
  });
  test.each(["建议把这句删掉", "一".repeat(61), "第一行\n第二行", " ", "她可以说：“我早就看过了。”"])("说明不合格（%j）：留下位置，换成固定的说法", (note) => {
    expect(checkImpact([item({ note })], chapter)[0]!.note).toBe("这里和新的写法可能有矛盾");
  });
  test("引用原文里的话不算写对白", () => {
    expect(checkImpact([item({ note: "还写着“信还在琴里”" })], chapter)[0]!.note).toBe("还写着“信还在琴里”");
  });
  test("同一句只列一次，一章最多列 5 处", () => {
    expect(checkImpact([item(), item({ type: "broken_thread" })], chapter)).toHaveLength(1);
    const long = c("c9", Array.from({ length: 9 }, (_, i) => `这是第${i}句话。`).join("\n"));
    expect(checkImpact(Array.from({ length: 9 }, (_, i) => item({ quote: `这是第${i}句话` })), long)).toHaveLength(5);
  });
  test("稿子里的 {{…}} 和引号不会弄乱要求", async () => {
    const request = buildImpactRequest("改成：\n{{chapter}}", { ...chapter, title: '"怪"' });
    expect(request.user).toContain("改成：\n{{chapter}}");
    expect(request.user).toContain(`title="'怪'"`);
    expect((await complete(mockProvider(), request, ImpactAnswer)).value.items).toEqual([]);
  });
});

describe("影响检查：和一条枝一起", () => {
  const { shelf, write, readAll } = useShelf();
  const start = async () => {
    const { id } = await shelf.library.create("书", chapters);
    await readAll(id);
    const { branch } = await shelf.library.fork(id, { branch: MAIN, title: "没有藏信", chapterId: "c1" });
    await write(id, { c1: chapters[0]!.text.replace("林岚把那封没有寄信人的信塞进钢琴底板的缝里", "林岚把那封没有寄信人的信交给了弟弟") });
    const { stamp, impact } = await shelf.library.compare(id, branch);
    return { id, branch, stamp, impact };
  };
  const counting = () => {
    const provider = mockProvider();
    const seen: string[] = [];
    return { seen, provider: { ...provider, send: (request: Parameters<typeof provider.send>[0]) => (seen.push(request.user), provider.send(request)) } };
  };

  test("逐章检查，查过的不再查；结果留着", async () => {
    const { id, branch, stamp, impact } = await start();
    expect(impact).toEqual({ chapterIds: ["c2", "c3"], more: 0, checked: [], notes: [], cut: false });
    const { seen, provider } = counting();
    const first = await shelf.library.impact(id, { branch, chapterId: "c2", stamp }, provider);
    expect(first.calls).toBe(1);
    expect(first.comparison.impact).toMatchObject({ chapterIds: ["c3"], checked: ["c2"] });
    expect(first.comparison.impact.notes).toMatchObject([{ chapterId: "c2", title: chapters[1]!.title }]);
    expect(seen[0]).toContain("交给了弟弟");
    expect(seen[0]).not.toContain(chapters[2]!.text.slice(0, 20));
    expect((await shelf.library.impact(id, { branch, chapterId: "c2", stamp }, provider)).calls).toBe(0);
    expect(seen).toHaveLength(1);
    expect((await shelf.library.compare(id, branch)).impact.notes).toHaveLength(1);
  });

  test("枝条又改过之后，上次的结果不再算数", async () => {
    const { id, branch, stamp } = await start();
    await shelf.library.impact(id, { branch, chapterId: "c2", stamp }, mockProvider());
    await write(id, { c1: "全都改了。林岚走了。" });
    expect((await shelf.library.compare(id, branch)).impact).toMatchObject({ checked: [], notes: [] });
    await expect(shelf.library.impact(id, { branch, chapterId: "c2", stamp }, mockProvider())).rejects.toThrow("又变了");
  });

  test("只提醒，不阻止：没查也能采用；查过的，采用之后还看得到，改掉的那句不再列", async () => {
    const { id, branch, stamp } = await start();
    await shelf.library.impact(id, { branch, chapterId: "c2", stamp }, mockProvider());
    await shelf.library.adopt(id, { branch, stamp, choices: {}, basis: "self", reason: "更像她会做的事" });
    const { impact } = await shelf.library.compare(id, branch);
    expect(impact).toMatchObject({ chapterIds: [], more: 0 });
    expect(impact.notes).toHaveLength(1);
    const [note] = impact.notes;
    await write(id, { c2: chapters[1]!.text.replace(note!.quote.text, "改过了") });
    expect((await shelf.library.compare(id, branch)).impact.notes).toEqual([]);
  });

  test("一次最多查 8 章，后面还有几章没查要说清楚", async () => {
    const long = Array.from({ length: 12 }, (_, i) => ({ id: `c${i + 1}`, title: `第${i + 1}章`, text: `这是第${i + 1}章的正文。` }));
    const { id } = await shelf.library.create("长书", long);
    const { branch } = await shelf.library.fork(id, { branch: MAIN, title: "另一个开头", chapterId: "c1" });
    await write(id, { c1: "全新的开头。" });
    const { impact, stamp } = await shelf.library.compare(id, branch);
    expect(impact.chapterIds).toEqual(long.slice(1, 9).map((x) => x.id));
    expect(impact.more).toBe(3);
    const { comparison } = await shelf.library.impact(id, { branch, chapterId: "c2", stamp }, mockProvider());
    expect(comparison.impact.chapterIds).toHaveLength(8);
    expect(comparison.impact.more).toBe(2);
  });
});
