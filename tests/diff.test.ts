import { describe, expect, test } from "vitest";
import { writtenChars, diffParagraphs } from "../src/diff.ts";

describe("一条枝新增了多少字", () => {
  const book = (...texts: string[]) => texts.map((text, i) => ({ id: `c${i}`, title: `第${i}章`, text }));
  const old = book("　　海面很平。\n\n　　他数着灯，一盏，两盏。", "　　天亮了。");
  test.each([
    ["没动", old, 0],
    ["加一段，标点和空格不算", book(`${old[0]!.text}\n　　风停了，真的。`, old[1]!.text), 5],
    ["改几个字，只算新的", book("　　海面不平。\n\n　　他数着灯，一盏，两盏。", old[1]!.text), 1],
    ["删掉的不算", book("　　海面很平。", old[1]!.text), 0],
    ["换了位置、并章分章都不算", book(`${old[1]!.text}\n${old[0]!.text}`), 0],
    ["新的一章全算", [...old, { id: "c9", title: "第九章", text: "　　又是一年。" }], 4],
    ["整段重写，和原来不像的全算", book("　　海面很平。\n\n　　码头上空无一人。", old[1]!.text), 7],
  ])("%s", (_, now, count) => expect(writtenChars(old, now)).toBe(count));

  test("很长的一整段也算得动", () => {
    const long = "他走在路上，想着昨天的事。".repeat(4000);
    const started = performance.now();
    expect(writtenChars(book(long), book(`${long}然后停下。`))).toBe(4);
    expect(writtenChars(book(long), book([...long].reverse().join("")))).toBeGreaterThan(0);
    expect(performance.now() - started).toBeLessThan(1500);
  });
});

describe("按段落比较", () => {
  const kinds = (before: string, after: string) => diffParagraphs(before, after).map((p) => (p.kind === "changed" ? p.kind : `${p.kind}:${p.text}`));
  test("标出新增和删除的段落，空行和缩进不算", () => {
    expect(kinds("　　雨停了。\n\n他走了。\n灯灭了。", "雨停了。\n他留下来，坐到天亮。\n灯灭了。\n")).toEqual([
      "same:雨停了。",
      "removed:他走了。",
      "added:他留下来，坐到天亮。",
      "same:灯灭了。",
    ]);
    expect(kinds("", "第一句。")).toEqual(["added:第一句。"]);
    expect(kinds("一段。\n二段。", "一段。\n\n二段。").every((k) => k.startsWith("same"))).toBe(true);
  });
  test("同一段里只改了几个字，就标出是哪几个字", () => {
    const [part, ...rest] = diffParagraphs("他把信藏进抽屉，没有拆开。", "他把信藏进琴箱，没有拆开。");
    expect(rest).toEqual([]);
    expect(part).toEqual({
      kind: "changed",
      parts: [
        { kind: "same", text: "他把信藏进" },
        { kind: "removed", text: "抽屉" },
        { kind: "added", text: "琴箱" },
        { kind: "same", text: "，没有拆开。" },
      ],
    });
  });
  test("几千段的一章也比得动", () => {
    const long = Array.from({ length: 3000 }, (_, i) => `第${i}段，说的是第${i}件事。`);
    const started = Date.now();
    const parts = diffParagraphs(long.join("\n"), long.toSpliced(1500, 2, "全新的一段。").join("\n"));
    expect(parts.filter((p) => p.kind !== "same")).toHaveLength(3);
    expect(diffParagraphs(long.join("\n"), long.map((l) => `${l}又`).join("\n"))).not.toHaveLength(0);
    expect(Date.now() - started).toBeLessThan(3000);
  });
});
