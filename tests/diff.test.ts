import { describe, expect, test } from "vitest";
import { writtenChars } from "../src/diff.ts";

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
