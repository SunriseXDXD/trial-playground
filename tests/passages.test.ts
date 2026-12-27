import { describe, expect, test } from "vitest";
import { shiftMarks, toLines, toPieces } from "../web/passages.ts";

describe("把正文按标记切开，一个字也不少", () => {
  const joined = (text: string, marks: Parameters<typeof toPieces>[1]) => toPieces(text, marks).map((p) => p.text).join("");

  test("没有标记时是一整块，空行照原样", () => {
    expect(toPieces("　　一。\n\n　　二。", [])).toEqual([{ start: 0, text: "　　一。\n\n　　二。", marble: null }]);
    expect(toPieces("", [])).toEqual([]);
  });

  test("标记从中间开始，跨段也是一块", () => {
    expect(toPieces("甲乙\n丙丁", [{ start: 1, end: 4, marble: 2 }])).toEqual([
      { start: 0, text: "甲", marble: null },
      { start: 1, text: "乙\n丙", marble: 2 },
      { start: 4, text: "丁", marble: null },
    ]);
  });

  test("两处重叠时，排在前面的优先，文字不重复", () => {
    const marks = [{ start: 2, end: 4, marble: 1 }, { start: 0, end: 3, marble: 0 }];
    expect(toPieces("甲乙丙丁戊", marks).map(({ text, marble }) => [text, marble])).toEqual([["甲乙", 0], ["丙丁", 1], ["戊", null]]);
    expect(joined("甲乙丙丁戊", marks)).toBe("甲乙丙丁戊");
  });
});

describe("一段一段地切开，标记分到各段里", () => {
  test("位置从这一段的开头算起；跨段的标记两段各有一半", () => {
    const marks = [{ start: 1, end: 5, marble: 2 }, { start: 7, end: 8, marble: 0 }];
    expect(toLines("甲乙\n丙丁\n\n戊", marks)).toEqual([
      { start: 0, text: "甲乙", marks: [{ start: 1, end: 2, marble: 2 }] },
      { start: 3, text: "丙丁", marks: [{ start: 0, end: 2, marble: 2 }] },
      { start: 6, text: "", marks: [] },
      { start: 7, text: "戊", marks: [{ start: 0, end: 1, marble: 0 }] },
    ]);
  });
  test("空的正文也有一段，光标才有地方放", () => expect(toLines("", [])).toEqual([{ start: 0, text: "", marks: [] }]));
});

describe("作者写字的时候，标记跟着挪", () => {
  const before = "　　他是左撇子。她也是。";
  const mark = { start: 2, end: 7, marble: 0 }; // 他是左撇子
  test.each([
    ["在后面写，不动", "　　他是左撇子。她也是。真的。", [mark]],
    ["在前面写，往后挪", "　　真的，他是左撇子。她也是。", [{ ...mark, start: 5, end: 10 }]],
    ["紧挨着开头写，不算在标记里", "　　啊他是左撇子。她也是。", [{ ...mark, start: 3, end: 8 }]],
    ["紧挨着结尾写，也不算", "　　他是左撇子啊。她也是。", [mark]],
    ["改了标记里的字，标记就没了", "　　他是右撇子。她也是。", []],
    ["整段删掉", "　　她也是。", []],
  ])("%s", (_, after, expected) => expect(shiftMarks([mark], before, after)).toEqual(expected));
});
