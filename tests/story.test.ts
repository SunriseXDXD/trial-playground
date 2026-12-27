import { describe, expect, test } from "vitest";
import type { Extract } from "../src/extract.ts";
import { addCorrection, type Change, composeStory, type Correction, storyText, toNames } from "../src/story.ts";

const chapters = [
  { id: "c1", title: "第一章 信", text: "阿照坐在门槛上。他是左撇子，字往一边倒。林岚把信塞进钢琴。" },
  { id: "c2", title: "第二章 台风", text: "弟弟右手握着铅笔。沈姨来借蜡烛。" },
];
const person = (name: string, aliases: string[] = [], facts: Extract["characters"][number]["facts"] = []) => ({
  name,
  aliases,
  facts,
  stateAtEnd: `${name}在家`,
});
const extracts = new Map<string, Extract>([
  [
    "c1",
    {
      happened: "林岚藏信。",
      changed: "有了秘密。",
      characters: [person("阿照", ["弟弟"], [{ attr: "惯用手", value: "左撇子", quote: "他是左撇子" }]), person("林岚")],
      threads: [{ desc: "藏进钢琴的信", action: "planted", quote: "林岚把信塞进钢琴" }],
    },
  ],
  [
    "c2",
    {
      happened: "台风来了。",
      changed: "停电。",
      characters: [person("弟弟", [], [{ attr: "惯用手", value: "右手写字", quote: "右手握着铅笔" }]), person("沈姨")],
      threads: [],
    },
  ],
]);

const story = (corrections: Correction[] = [], from = extracts) => composeStory(chapters, from, null, corrections);
/** 依次做几处修改 */
function edit(...changes: Change[]): Correction[] {
  let all: Correction[] = [];
  changes.forEach((change, i) => {
    all = addCorrection(all, change, { id: `r${i}`, at: "2026-12-27T00:00:00Z", adopted: () => false }).corrections;
  });
  return all;
}
const hand = (was: string | null, to: string | null): Change => ({
  op: "fact",
  who: "阿照",
  was: was === null ? null : { attr: "惯用手", value: was },
  to: to === null ? null : { attr: "惯用手", value: to },
});
const factsOf = (name: string, s = story()) => s.characters.find((c) => c.name === name)?.facts.map((f) => `${f.attr}：${f.value}`);

describe("合成故事资料", () => {
  test("同一个人在不同章节的称呼合到一起，前后不一样的说法都留着", () => {
    expect(story().characters.map((c) => c.name)).toEqual(["阿照", "林岚", "沈姨"]);
    expect(factsOf("阿照")).toEqual(["惯用手：左撇子", "惯用手：右手写字"]);
  });

  test("出处带着在原文里的位置", () => {
    const quote = story().characters[0]!.facts[0]!.quotes[0]!;
    expect(chapters[0]!.text.slice(quote.start, quote.end)).toBe("他是左撇子");
  });

  test("还没整理过的章节，如实说明", () => {
    const s = story([], new Map([["c1", extracts.get("c1")!]]));
    expect(s.unread).toEqual(["c2"]);
    expect(s.plots.map((p) => p.read)).toEqual([true, false]);
  });

  test("AI 的归并结果：漏掉和多出来的编号不影响", () => {
    const names = toNames(
      { characters: [{ name: "阿照", refs: ["c1#c0", "c2#c0", "c9#c9"] }], threads: [] },
      new Map([...extracts, ["c2", { ...extracts.get("c2")!, characters: [person("小照"), person("沈姨")] }]]),
    );
    expect(names.characters).toEqual([{ name: "阿照", also: ["阿照", "小照"] }]);
  });
});

describe("作者的修改", () => {
  test("改过的显示作者写的，标明原来是什么", () => {
    const fact = story(edit(hand("左撇子", "右撇子"))).characters[0]!.facts[0]!;
    expect(fact).toMatchObject({ value: "右撇子", mine: true, was: { attr: "惯用手", value: "左撇子" } });
  });

  test("重新整理之后，作者改过的仍然保留", () => {
    const again = new Map(extracts);
    const c1 = extracts.get("c1")!;
    again.set("c1", { ...c1, characters: [person("阿照", ["弟弟"], [{ attr: "惯用手", value: "用左手", quote: "他是左撇子" }])] });
    expect(factsOf("阿照", story(edit(hand("左撇子", "右撇子")), again))).toContain("惯用手：右撇子");
  });

  test("加一条、删掉一条，删掉的可以放回来", () => {
    const added = edit({ op: "fact", who: "林岚", was: null, to: { attr: "怕", value: "打雷" } });
    expect(factsOf("林岚", story(added))).toEqual(["怕：打雷"]);

    const removed = edit(hand("左撇子", null));
    expect(factsOf("阿照", story(removed))).toEqual(["惯用手：右手写字"]);
    const [item] = story(removed).removed;
    expect(item!.label).toBe("阿照的惯用手：左撇子");
    expect(edit(hand("左撇子", null), item!.undo)).toEqual([]);
  });

  test("连着改两次只算一次，改回原样就当没改过", () => {
    expect(edit(hand("左撇子", "右撇子"), hand("右撇子", "两只手都行"))).toMatchObject([hand("左撇子", "两只手都行")]);
    expect(edit(hand("左撇子", "右撇子"), hand("右撇子", "左撇子"))).toEqual([]);
  });

  test("刚改完马上删掉，删的就是这一条", () => {
    const log = edit(hand("左撇子", "右撇子"), hand("左撇子", null));
    expect(factsOf("阿照", story(log))).toEqual(["惯用手：右手写字"]);
    expect(story(log).removed).toHaveLength(1);
  });

  test("改名之后，AI 写的梗概和处境也用新名字；作者自己写的不动", () => {
    const own: Change = { op: "plot", chapterId: "c1", field: "changed", was: "有了秘密。", to: "林岚有了秘密。" };
    const s = story(edit(own, { op: "name", who: "林岚", to: "林蓝" }));
    expect(s.plots[0]).toMatchObject({ happened: "林蓝藏信。", changed: "林岚有了秘密。" });
    expect(s.characters.find((c) => c.name === "林蓝")!.last!.state).toBe("林蓝在家");
  });

  test("改名之后，这个人的资料和之后的修改都跟着走", () => {
    const log = edit(hand("左撇子", "右撇子"), { op: "name", who: "阿照", to: "阿昭" }, { op: "name", who: "阿照", to: "阿钊" });
    expect(log).toHaveLength(2);
    const s = story(log);
    expect(s.characters[0]).toMatchObject({ key: "阿照", name: "阿钊" });
    expect(s.characters[0]!.facts[0]!.value).toBe("右撇子");

    // 稿子改完名、重新整理之后，AI 看到的就是新名字，仍然认得是同一个人
    const renamed = new Map(extracts);
    renamed.set("c1", { ...extracts.get("c1")!, characters: [person("阿钊", ["弟弟"], [{ attr: "惯用手", value: "右撇子", quote: "他是左撇子" }])] });
    expect(story(log, renamed).characters.map((c) => c.name)).toEqual(["阿钊", "沈姨"]);
  });

  test("梗概和伏笔也能改；只有内容变了，稿子才需要跟着看", () => {
    const log = edit(
      { op: "plot", chapterId: "c1", field: "happened", was: "林岚藏信。", to: "林岚烧信。" },
      { op: "thread", was: { desc: "藏进钢琴的信", resolved: false }, to: { desc: "藏进钢琴的信", resolved: true } },
      { op: "fact", who: "阿照", was: { attr: "惯用手", value: "左撇子" }, to: { attr: "写字的手", value: "左撇子" } },
    );
    const s = story(log);
    expect(s.plots[0]).toMatchObject({ happened: "林岚烧信。", mine: { happened: true, changed: false } });
    expect(s.threads[0]).toMatchObject({ resolved: true, mine: true });
    expect(log.map((c) => c.review)).toEqual(["pending", "none", "none"]);
  });
});

describe("把故事资料写成文字，给 AI 看", () => {
  const both = new Set(["c1", "c2"]);

  test("人物、各章和伏笔都带上出处在哪一章", () => {
    expect(storyText(story(), both)).toBe(
      [
        "人物：",
        "- 阿照（也叫：弟弟）。惯用手：左撇子 c1「他是左撇子」；惯用手：右手写字 c2「右手握着铅笔」。最近：弟弟在家（c2）",
        "- 林岚。最近：林岚在家（c1）",
        "- 沈姨。最近：沈姨在家（c2）",
        "各章：",
        "- c1 第一章 信：林岚藏信。有了秘密。",
        "- c2 第二章 台风：台风来了。停电。",
        "伏笔：",
        "- 藏进钢琴的信（还没交代）c1「林岚把信塞进钢琴」",
      ].join("\n"),
    );
  });

  test("作者改过的为准；出处已经不在稿子里的不写", () => {
    const later = chapters.with(1, { ...chapters[1]!, text: "弟弟换了左手。" });
    const text = storyText(composeStory(later, extracts, null, edit(hand("左撇子", "右撇子"))), new Set(["c1"]));
    expect(text).toContain("惯用手：右撇子");
    expect(text).not.toContain("右手写字");
    expect(text).toContain("- c2 第二章 台风（后来改过，可能不准）：台风来了。");
  });

  test("什么都没整理过时是空的", () => {
    expect(storyText(story([], new Map()), new Set())).toBe("");
  });
});
