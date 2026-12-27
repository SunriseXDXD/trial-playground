import { describe, expect, test } from "vitest";
import { readDocx } from "../src/docx.ts";
import { openFile } from "../src/manuscript.ts";
import { writeDocx } from "../src/word.ts";
import { chapters } from "./helpers.ts";

const read = (all: { title: string; text: string }[]) => readDocx(writeDocx(all));

describe("导出 Word", () => {
  test("导出的 Word 能原样再打开", async () => {
    expect(await openFile("书.docx", writeDocx(chapters))).toEqual(chapters);
  });

  test("特殊符号、制表符、空行和段首空格都在", async () => {
    const text = `　　“A<B & C>D”，'他说'。\n\n\t缩进\n  两个空格  \n𠮷`;
    expect(await read([{ title: "第一章 <&>", text }])).toBe(`第一章 <&>\n${text}\n`);
  });

  test("Word 不认的控制字符去掉，其余的字一个不少", async () => {
    expect(await read([{ title: "一", text: "前\u0000\u000b\u001f\ud800后" }])).toBe("一\n前\ufffd后\n");
  });

  test("空的章节只有章名", async () => {
    expect(await read([{ title: "一", text: "" }, { title: "二", text: "字" }])).toBe("一\n二\n字\n");
  });

  test("Word 要的几个文件都在", () => {
    const parts = Buffer.from(writeDocx([{ title: "第一章", text: "字" }])).toString("latin1");
    for (const name of ["[Content_Types].xml", "_rels/.rels", "word/document.xml", "word/styles.xml", "word/_rels/document.xml.rels"])
      expect(parts).toContain(name);
  });
});
