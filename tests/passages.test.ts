import { describe, expect, test } from "vitest";
import type { BranchView, Question } from "../src/tree.ts";
import { alignRows, besides, foldSame, isWithered, place, shiftMarks, toAsked, toLines, toPieces } from "../web/passages.ts";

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

describe("引用现在在哪里", () => {
  const chapters = [
    { id: "c1", title: "一", text: "他走了。\n她把信藏进钢琴。" },
    { id: "c2", title: "二", text: "钟停了三年。" },
  ];
  const quote = { chapterId: "c1", text: "她把信藏进钢琴", start: 0, end: 7 };
  test("前面加了字，重新找位置", () => expect(place(chapters, quote)).toEqual({ ...quote, start: 5, end: 12 }));
  test("这一段分到或并到了别的章节，也找得到", () =>
    expect(place(chapters, { ...quote, chapterId: "c9" })).toEqual({ ...quote, start: 5, end: 12 }));
  test("这句话已经改掉了", () => expect(place(chapters, { ...quote, text: "她把信烧掉了" })).toBeNull());
});

describe("引导里列哪些问题", () => {
  const ask = (id: string, createdAt: string, more: Partial<Question> = {}): Question => ({
    ...{ kind: "question", id, parentId: "main", chapterId: "c1", type: "motive", question: `${id}？`, quotes: [] },
    ...{ status: "open", answer: null, pushes: [], createdAt, ...more },
  });
  const all = [
    ask("旧的", "1"),
    ask("答过的", "1", { status: "answered", answer: "她怕弟弟先看到。" }),
    ask("甲", "2"),
    ask("跳过的", "2", { status: "skipped" }),
    ask("丙", "2"),
    ask("自己的", "3", { type: "own" }),
    ask("别的枝上的", "4", { parentId: "a" }),
  ];
  const shown = (branch: string) => toAsked(all, branch).map(({ id, marble, earlier }) => [id, marble, earlier]);

  test("新的在前，最近一次的带弹珠；答过的和自己的一直在，其余收进以前的", () =>
    expect(shown("main")).toEqual([
      ["自己的", null, false],
      ["甲", 0, false],
      ["跳过的", null, true],
      ["丙", 2, false],
      ["旧的", null, true],
      ["答过的", null, false],
    ]));
  test("只列这条枝上提的", () => expect(shown("a")).toEqual([["别的枝上的", 0, false]]));
});

describe("收拢页", () => {
  const same = (text: string) => ({ kind: "same" as const, text });
  const added = (text: string) => ({ kind: "added" as const, text });

  test("没变的段落折起来，改动前后各留一段", () => {
    const passages = [same("一"), same("二"), same("三"), added("新"), same("四"), same("五"), same("六"), same("七"), added("又新"), same("八")];
    expect(foldSame(passages)).toEqual([
      { kind: "fold", texts: ["一", "二"] },
      ...[same("三"), added("新"), same("四")],
      { kind: "fold", texts: ["五", "六"] },
      ...[same("七"), added("又新"), same("八")],
    ]);
  });
  test("只多出一段时不折，折起来也省不了地方", () => {
    const passages = [same("一"), same("二"), added("新"), same("三"), same("四")];
    expect(foldSame(passages)).toEqual(passages);
  });
  test("只改了章名，正文整个折起来", () => {
    expect(foldSame([same("一"), same("二")])).toEqual([{ kind: "fold", texts: ["一", "二"] }]);
    expect(foldSame([])).toEqual([]);
  });

  test("两条枝改过的章节对齐，按稿子里的顺序排，新加的跟在它前面那一章后面", () => {
    const order = ["c1", "c2", "c3", "c4"];
    expect(alignRows(["c3", "n1"], ["c1", "c3"], order)).toEqual(["c1", "c3", "n1"]);
    expect(alignRows(["n1"], ["c1", "n2", "c4"], order)).toEqual(["c1", "n2", "c4", "n1"]);
    expect(alignRows([], [], order)).toEqual([]);
  });

  test("同一个问题下面的枝条放在一起比，还在写的排在前面", () => {
    const branch = (id: string, parentId: string, status: string) => ({ id, parentId, status }) as BranchView;
    const all = [branch("a", "q1", "dead"), branch("b", "q1", "alive"), branch("c", "main", "seed"), branch("d", "q1", "adopted"), branch("e", "q1", "seed")];
    expect(besides(all, "q1").map((b) => b.id)).toEqual(["b", "e", "d", "a"]);
  });

  test("枯枝折起来；上面还长着没决定的枝条，或正写在上面，就不折", () => {
    const node = (id: string, parentId: string, status?: string) => ({ id, parentId, ...(status && { status }) }) as BranchView;
    const all = [node("a", "main", "dead"), node("q", "a"), node("b", "q", "dead"), node("c", "main", "dead"), node("d", "c", "seed"), node("e", "main", "alive")];
    const folded = (current: string) => ["a", "c", "e"].filter((id) => isWithered(all, id, current));
    expect(folded("main")).toEqual(["a"]);
    expect(folded("b")).toEqual([]);
  });
});
