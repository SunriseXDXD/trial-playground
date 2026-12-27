import { deflateRawSync } from "node:zlib";
import { describe, expect, test } from "vitest";
import { openFile } from "../src/manuscript.ts";

/** 按 zip 的格式拼一个最小的 Word 文件 */
function docx(body: string, { stored = false } = {}): Uint8Array {
  const xml = `<?xml version="1.0"?><w:document xmlns:w="x"><w:body>${body}<w:sectPr/></w:body></w:document>`;
  const files = { "[Content_Types].xml": "<Types/>", "word/document.xml": xml };
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const raw = Buffer.from(content);
    const data = stored ? raw : deflateRawSync(raw);
    const path = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(stored ? 0 : 8, 8);
    local.writeUInt16LE(path.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(stored ? 0 : 8, 10);
    entry.writeUInt32LE(data.length, 20);
    entry.writeUInt32LE(raw.length, 24);
    entry.writeUInt16LE(path.length, 28);
    entry.writeUInt32LE(offset, 42);
    locals.push(local, path, data);
    central.push(entry, path);
    offset += local.length + path.length + data.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(2, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, directory, end]));
}
const p = (text: string, properties = "") => `<w:p w:rsidR="1">${properties}<w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;

describe("打开 Word 文件", () => {
  test("按段落读出来，照样分章", async () => {
    const file = docx(p("第一章 灯") + p("海面很平。") + "<w:p/>" + p("第二章 雾") + p("他说：“走。”"));
    expect(await openFile("灯塔.docx", file)).toEqual([
      { id: "c1", title: "第一章 灯", text: "海面很平。" },
      { id: "c2", title: "第二章 雾", text: "他说：“走。”" },
    ]);
  });

  test("一段里分成几截、有换行和特殊符号，都不丢字", async () => {
    const body = "<w:p><w:r><w:t>甲</w:t></w:r><w:r><w:br/><w:t>乙 &amp; &lt;丙&gt;</w:t><w:tab/><w:t>&#x4E01;</w:t></w:r></w:p>";
    expect((await openFile("稿.docx", docx(body)))[0]!.text).toBe("甲\n乙 & <丙>\t丁");
  });

  test("用格式设置的首行缩进，换成两个全角空格", async () => {
    const indent = '<w:pPr><w:ind w:firstLineChars="200" w:firstLine="420"/></w:pPr>';
    expect((await openFile("稿.docx", docx(p("他走了。", indent) + p("居中的一行"))))[0]!.text).toBe("　　他走了。\n居中的一行");
  });

  test("修订里已经删掉的字不算，文本框的备用内容不重复", async () => {
    const body = `<w:p><w:del><w:r><w:delText>旧的</w:delText></w:r></w:del><w:r><w:t>新的</w:t></w:r></w:p><mc:Fallback>${p("重复")}</mc:Fallback>`;
    expect((await openFile("稿.docx", docx(body)))[0]!.text).toBe("新的");
  });

  test("没有压缩的也能读", async () => {
    expect((await openFile("稿.docx", docx(p("一句话。"), { stored: true })))[0]!.text).toBe("一句话。");
  });

  test.each([
    ["改了后缀名的旧文件", "稿.docx", new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 1, 2, 3])],
    ["不是 Word 文件", "稿.docx", new TextEncoder().encode("只是文字")],
    ["旧的 doc", "稿.doc", new Uint8Array([0xd0, 0xcf, 0x11, 0xe0])],
  ])("%s：说明怎么办", async (_, name, content) => {
    await expect(openFile(name, content)).rejects.toThrow(/另存为/);
  });
});

describe("打开 Markdown", () => {
  test("井号开头的是章名，书名那一行不算一章", async () => {
    const file = new TextEncoder().encode("# 灯塔\n\n## 一、灯\n\n海面很平。\n\n## 二、雾 ##\n\n起雾了。\n");
    expect(await openFile("灯塔.md", file)).toEqual([
      { id: "c1", title: "一、灯", text: "海面很平。" },
      { id: "c2", title: "二、雾", text: "起雾了。" },
    ]);
  });
  test("txt 里的井号是正文", async () => {
    expect((await openFile("稿.txt", new TextEncoder().encode("# 号楼\n有人。")))[0]!.text).toBe("# 号楼\n有人。");
  });
});
