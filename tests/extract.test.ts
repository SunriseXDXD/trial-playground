import { describe, expect, test } from "vitest";
import { carryExtract, checkExtract, joinExtracts, splitLong } from "../src/extract.ts";
import type { ReadAnswer } from "../src/schema.ts";

const text = "　　弟弟阿照坐在门槛上写作业。他是左撇子，写出来的字总是往一边倒。\n　　“谁的信？”他头也不抬。";
const answer = (part: Partial<ReadAnswer> = {}): ReadAnswer => ({
  summary: { happened: "林岚藏起一封信。", changed: "弟弟起了疑心。" },
  characters: [
    { name: "阿照", aliases: ["弟弟", "他"], facts: [{ attr: "惯用手", value: "左撇子", quote: "他是左撇子" }], stateAtEnd: "在写作业" },
  ],
  threads: [{ desc: "没有寄信人的信", action: "planted", quote: '"谁的信？"他头也不抬。' }],
  ...part,
});

describe("核对一章的整理结果", () => {
  test("出处取自原文，不用 AI 抄写的那份", () => {
    const extract = checkExtract(answer(), text);
    expect(extract.characters[0]!.facts).toEqual([{ attr: "惯用手", value: "左撇子", quote: "他是左撇子" }]);
    expect(extract.threads[0]!.quote).toBe("“谁的信？”他头也不抬。");
  });

  test("出处在稿子里找不到的，不记", () => {
    const made = { attr: "年龄", value: "十二岁", quote: "阿照今年十二岁" };
    const extract = checkExtract(
      answer({
        characters: [{ ...answer().characters[0]!, facts: [made] }],
        threads: [{ desc: "烧掉的信", action: "planted", quote: "她把信烧掉了" }],
      }),
      text,
    );
    expect(extract.characters[0]!.facts).toEqual([]);
    expect(extract.threads).toEqual([]);
  });

  test("这一章里没出现的人物不记，代词不当作称呼", () => {
    const extract = checkExtract(
      answer({ characters: [...answer().characters, { name: "沈姨", aliases: [], facts: [], stateAtEnd: "" }] }),
      text,
    );
    expect(extract.characters.map((c) => c.name)).toEqual(["阿照"]);
    expect(extract.characters[0]!.aliases).toEqual(["弟弟"]);
  });
});

describe("太长的章节", () => {
  test("按段落切开，一个字不少", () => {
    const long = Array.from({ length: 50 }, (_, i) => `　　第${i}段。`.padEnd(100, "字")).join("\n");
    const parts = splitLong(long, 1000);
    expect(parts.length).toBeGreaterThan(4);
    expect(parts.every((p) => p.length <= 1000)).toBe(true);
    expect(parts.join("\n")).toBe(long);
  });

  test("短的不切，一整段超长时也能切开", () => {
    expect(splitLong(text, 1000)).toEqual([text]);
    expect(splitLong("字".repeat(2500), 1000).join("")).toBe("字".repeat(2500));
  });

  test("各部分的结果合到一起，同一个人只记一次", () => {
    const one = checkExtract(answer(), text);
    const joined = joinExtracts([one, { ...one, happened: "停电了。" }]);
    expect(joined.happened).toBe("林岚藏起一封信。停电了。");
    expect(joined.characters).toHaveLength(1);
    expect(joined.characters[0]!.facts).toHaveLength(1);
  });
});

test("改了一句之后，出处跟着改，不用重新问 AI", () => {
  const extract = checkExtract(answer(), text);
  const start = text.indexOf("左撇子");
  const after = text.replace("左撇子", "右撇子");
  const carried = carryExtract(extract, text, after, { start, end: start + 3 }, 3);
  expect(carried.characters[0]!.facts[0]).toEqual({ attr: "惯用手", value: "左撇子", quote: "他是右撇子" });
  expect(carried.threads).toEqual(extract.threads);
});
