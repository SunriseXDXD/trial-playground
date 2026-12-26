import { describe, expect, test } from "vitest";
import { openManuscript } from "../src/manuscript.ts";

const bytes = (text: string) => new TextEncoder().encode(text);

describe("打开稿子", () => {
  test("分好章，文件名当作没有标题时的章名", () => {
    expect(openManuscript("旧稿.txt", bytes("只有一段。"))).toEqual([{ id: "c1", title: "旧稿", text: "只有一段。" }]);
  });
  test("Word 文件说明怎么另存", () => {
    expect(() => openManuscript("稿子.DOCX", bytes("PK"))).toThrow(/另存为/);
  });
  test("空文件", () => {
    expect(() => openManuscript("空.txt", bytes(" \n"))).toThrow(/没有文字/);
  });
});
