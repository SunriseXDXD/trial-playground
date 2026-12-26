export type Chapter = { id: string; title: string; text: string };

/** 先严格按 UTF-8 解码，失败再按 GB18030。很多中文旧稿是 GBK 编码。 */
export function decodeText(buf: Uint8Array): string {
  // 旧版记事本的“Unicode”是 UTF-16，开头两个字节固定，先认出来
  if (buf[0] === 0xff && buf[1] === 0xfe) return new TextDecoder("utf-16le").decode(buf);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buf);
  } catch {
    return new TextDecoder("gb18030").decode(buf);
  }
}

// “第X章”后面可以直接跟标题；“第X节”必须有分隔，避免误认“第二节课”
const NUM = "[零〇一二两三四五六七八九十百千0-9０-９]{1,8}";
const TITLE = new RegExp(
  `^[ \\t\\u3000]*(?:第${NUM}[章回]|第${NUM}节(?=$|[ \\t\\u3000：:、.．])|序章|楔子|引子|尾声|番外|Chapter\\s+\\d+)`,
  "i",
);

export function isChapterTitle(line: string): boolean {
  const s = line.trim();
  return s.length > 0 && s.length <= 30 && TITLE.test(line) && !/[。，,；;”」]$/.test(s);
}

/** 按标题分章。没有正文的标题（比如书前的目录）不算一章。 */
export function splitChapters(text: string, fallbackTitle: string): Chapter[] {
  const sections: { title: string | null; lines: string[] }[] = [{ title: null, lines: [] }];
  for (const line of text.split(/\r\n|\r|\n/)) {
    if (isChapterTitle(line)) sections.push({ title: line.trim(), lines: [] });
    else sections.at(-1)!.lines.push(line);
  }
  const untitled = sections.length === 1 ? fallbackTitle : "开头";
  return sections
    .map(({ title, lines }) => ({ title: title ?? untitled, text: lines.join("\n").replace(/^\s*\n|\s+$/g, "") }))
    .filter((c) => c.text.trim() !== "")
    .map((c, i) => ({ id: `c${i + 1}`, ...c }));
}

/** 字数：不算空白 */
export function countChars(text: string): number {
  return [...text.replace(/\s/g, "")].length;
}
