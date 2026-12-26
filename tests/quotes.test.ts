import { describe, expect, test } from "vitest";
import { locateQuote } from "../src/quotes.ts";

const text = "　　“谁的信？”他头也不抬。\n　　“广告。”林岚说。";
const found = (quote: string) => {
  const at = locateQuote(text, quote);
  return at && text.slice(at.start, at.end);
};

describe("引用核对", () => {
  test("一字不差的引用能找到", () => {
    expect(found("他头也不抬")).toBe("他头也不抬");
  });

  test("半角引号和多余空白不影响核对，返回的是原文本来的样子", () => {
    expect(found('"谁的信？" 他头也不抬')).toBe("“谁的信？”他头也不抬");
  });

  test("可以跨段落", () => {
    expect(found("他头也不抬。“广告。”")).toBe("他头也不抬。\n　　“广告。”");
  });

  test.each(["他头也没抬", "“谁的信？”她头也不抬", "他头也不抬!"])("改了字或标点就不算：%s", (quote) => {
    expect(locateQuote(text, quote)).toBeNull();
  });

  test("空引用不算找到", () => {
    expect(locateQuote(text, " 　\n")).toBeNull();
  });
});
