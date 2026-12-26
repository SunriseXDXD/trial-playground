import { describe, expect, test } from "vitest";
import { toParagraphs } from "../web/passages.ts";

describe("把正文切成段落，标出出处", () => {
  test("空行不显示，其余一字不改", () => {
    expect(toParagraphs("　　一。\n\n　　二。", [])).toEqual([
      { start: 0, pieces: [{ text: "　　一。", marble: null }] },
      { start: 6, pieces: [{ text: "　　二。", marble: null }] },
    ]);
  });

  test("引用从段落中间开始", () => {
    expect(toParagraphs("他是左撇子，字总歪。", [{ start: 0, end: 5, marble: 1 }])[0]!.pieces).toEqual([
      { text: "他是左撇子", marble: 1 },
      { text: "，字总歪。", marble: null },
    ]);
  });

  test("跨段的引用，每段各标一截", () => {
    const pieces = toParagraphs("甲乙\n丙丁", [{ start: 1, end: 4, marble: 2 }]).map((p) => p.pieces);
    expect(pieces).toEqual([
      [{ text: "甲", marble: null }, { text: "乙", marble: 2 }],
      [{ text: "丙", marble: 2 }, { text: "丁", marble: null }],
    ]);
  });

  test("两处引用重叠时，排在前面的优先，文字不重复", () => {
    const marks = [{ start: 2, end: 4, marble: 1 }, { start: 0, end: 3, marble: 0 }];
    const [paragraph] = toParagraphs("甲乙丙丁戊", marks);
    expect(paragraph!.pieces).toEqual([
      { text: "甲乙", marble: 0 },
      { text: "丙丁", marble: 1 },
      { text: "戊", marble: null },
    ]);
  });
});
