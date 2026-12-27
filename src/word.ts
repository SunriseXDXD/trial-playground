import { crc32, deflateRawSync } from "node:zlib";
import type { Chapter } from "./text.ts";

/*
 * 写一个 Word 的 .docx：一个 zip 压缩包，里面是几个 XML 文件。只有章名和正文，
 * 章名用“标题 1”，在 Word 的导航窗格里能一章一章地翻。
 */
const HEAD = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n`;
const WORD = `xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"`;
const OFFICE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PACKAGE = "http://schemas.openxmlformats.org/package/2006";
const TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml";

const relation = (type: string, target: string) =>
  `${HEAD}<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="rId1" Type="${OFFICE}/${type}" Target="${target}"/></Relationships>`;
const PARTS = {
  "[Content_Types].xml":
    `${HEAD}<Types xmlns="${PACKAGE}/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Override PartName="/word/document.xml" ContentType="${TYPE}.document.main+xml"/>` +
    `<Override PartName="/word/styles.xml" ContentType="${TYPE}.styles+xml"/></Types>`,
  "_rels/.rels": relation("officeDocument", "word/document.xml"),
  "word/_rels/document.xml.rels": relation("styles", "styles.xml"),
  "word/styles.xml":
    `${HEAD}<w:styles ${WORD}><w:docDefaults><w:rPrDefault><w:rPr>` +
    `<w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="宋体"/><w:sz w:val="24"/><w:lang w:val="en-US" w:eastAsia="zh-CN"/>` +
    `</w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:line="360" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>` +
    `<w:style w:type="paragraph" w:default="1" w:styleId="a"><w:name w:val="Normal"/></w:style>` +
    `<w:style w:type="paragraph" w:styleId="1"><w:name w:val="heading 1"/><w:basedOn w:val="a"/><w:next w:val="a"/>` +
    `<w:pPr><w:keepNext/><w:spacing w:before="480" w:after="240"/><w:outlineLvl w:val="0"/></w:pPr>` +
    `<w:rPr><w:b/><w:sz w:val="32"/></w:rPr></w:style></w:styles>`,
};
/** A4 纸 */
const PAPER = `<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1800" w:bottom="1440" w:left="1800" w:header="851" w:footer="992" w:gutter="0"/></w:sectPr>`;

const ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;" };
/** 有些控制字符写进去，Word 会说文件坏了 */
const clean = (text: string) => text.toWellFormed().replace(/[^\t\n\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, "").replace(/[&<>]/g, (c) => ENTITIES[c]!);
function paragraph(text: string, style = ""): string {
  const runs = clean(text).split("\t").map((part) => part && `<w:t xml:space="preserve">${part}</w:t>`);
  const line = runs.join("<w:tab/>");
  return `<w:p>${style}${line && `<w:r>${line}</w:r>`}</w:p>`;
}

function zip(files: Record<string, string>): Uint8Array {
  const parts: Buffer[] = [];
  const list: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const [path, raw] = [Buffer.from(name), Buffer.from(content)];
    const data = deflateRawSync(raw);
    // 两处都要写的部分：版本、压缩方式、时间（1980 年 1 月 1 日）、校验和、大小
    const about = Buffer.alloc(26);
    about.writeUInt16LE(20, 0);
    about.writeUInt16LE(8, 4);
    about.writeUInt16LE(0x21, 8);
    about.writeUInt32LE(crc32(raw), 10);
    about.writeUInt32LE(data.length, 14);
    about.writeUInt32LE(raw.length, 18);
    about.writeUInt16LE(path.length, 22);
    const place = Buffer.alloc(14);
    place.writeUInt32LE(offset, 10);
    const local = [Buffer.from("PK\x03\x04"), about, path, data];
    parts.push(...local);
    list.push(Buffer.from("PK\x01\x02\x14\x00"), about, place, path);
    offset += local.reduce((sum, part) => sum + part.length, 0);
  }
  const directory = Buffer.concat(list);
  const end = Buffer.alloc(22);
  end.write("PK\x05\x06");
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...parts, directory, end]));
}

/** 把几章写成一个 Word 文件，一行一段 */
export function writeDocx(chapters: Pick<Chapter, "title" | "text">[]): Uint8Array {
  const title = `<w:pPr><w:pStyle w:val="1"/></w:pPr>`;
  const body = chapters.flatMap(({ title: name, text }) => [paragraph(name, title), ...(text === "" ? [] : text.split("\n").map((line) => paragraph(line)))]);
  return zip({ ...PARTS, "word/document.xml": `${HEAD}<w:document ${WORD}><w:body>${body.join("")}${PAPER}</w:body></w:document>` });
}
