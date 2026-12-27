import { READ_PER_MINUTE, READING_QUESTIONS } from "./config.ts";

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

const titleOf = (line: string) => (isChapterTitle(line) ? line.trim() : null);
/** Markdown 里井号开头的是标题 */
export const markdownTitle = (line: string) => line.match(/^#{1,6}[ \t]+(.*?)[ \t]*#*$/)?.[1] || titleOf(line);

/** 按标题分章。没有正文的标题（比如书前的目录）不算一章。 */
export function splitChapters(text: string, fallbackTitle: string, findTitle: (line: string) => string | null = titleOf): Chapter[] {
  const sections: { title: string | null; lines: string[] }[] = [{ title: null, lines: [] }];
  for (const line of text.split(/\r\n|\r|\n/)) {
    const title = findTitle(line);
    if (title !== null) sections.push({ title, lines: [] });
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

/** 稿子最后写到的那一句，放在首页提醒作者写到哪了 */
export function lastSentence(text: string, limit = 50): string {
  const paragraph = text.trimEnd().split("\n").at(-1)!.trim();
  const sentences = (paragraph.match(/.*?(?:[。！？!?…]+[”」』’）]*|$)/g) ?? []).filter(Boolean);
  const count = (s: string, chars: RegExp) => s.match(chars)?.length ?? 0;
  let last = "";
  // 太短的、引号只剩一半的，连上前面一句才看得懂
  while (sentences.length > 0 && (countChars(last) < 6 || count(last, /[“「『（]/g) < count(last, /[”」』）]/g))) last = sentences.pop()! + last;
  const chars = [...last];
  return chars.length <= limit ? last : `……${chars.slice(2 - limit).join("")}`;
}

/** 作者还没起名的章节先叫这个 */
export const NEW_TITLE = "新的一章";

/** 把一章并到前一章后面。作者起的章名留作一行正文，一个字也不丢 */
export function joinChapters(before: Chapter, after: Chapter): Chapter {
  const title = after.title === NEW_TITLE ? "" : after.title;
  return { ...before, text: [before.text.trimEnd(), [title, after.text].filter(Boolean).join("\n")].filter(Boolean).join("\n\n") };
}

/** 发给朋友的试读卡：说明、节选正文、三个问题 */
export function composeCard(bookName: string, chapters: Pick<Chapter, "title" | "text">[]): string {
  const count = chapters.reduce((sum, c) => sum + countChars(c.text), 0);
  return [
    `《${bookName}》试读`,
    [
      `谢谢你愿意先看。下面是我正在写的小说里的一段，共 ${count} 字，读完大约 ${Math.ceil(count / READ_PER_MINUTE) || 1} 分钟。`,
      "读完请回答最后的三个问题，每题一两句话就好。怎么想就怎么说，不用客气。",
      "还没有写完，请先不要转给别人。",
    ].join("\n"),
    "——————",
    ...chapters.map(({ title, text }) => `${title}\n\n${text}`),
    "——————",
    READING_QUESTIONS.map((question, i) => `${i + 1}. ${question}`).join("\n"),
  ].join("\n\n");
}

const DIGITS = "零一二三四五六七八九";
const UNITS = ["", "十", "百", "千"];

function readNumber(text: string): number {
  const digit = (c: string) => DIGITS.indexOf(c.replace("〇", "零").replace("两", "二"));
  if (!/[十百千]/.test(text)) return Number([...text].map(digit).join(""));
  let total = 0;
  let pending = 1; // “十二”前面省略了“一”
  for (const c of text) {
    const unit = UNITS.indexOf(c, 1);
    if (unit < 0) pending = digit(c);
    else [total, pending] = [total + pending * 10 ** unit, 0];
  }
  return total + pending;
}
function writeNumber(n: number): string {
  const digits = [...String(n)].map(Number);
  const text = digits.map((d, i) => (d === 0 ? "零" : DIGITS[d]! + UNITS[digits.length - 1 - i])).join("");
  return text.replace(/零+/g, "零").replace(/零$/, "").replace(/^一十/, "十");
}

/** 接在后面的一章叫什么：跟着编号往下排，看不出编号就叫“新的一章” */
export function nextTitle(last: string): string {
  const [, before, number, after] = last.match(/^\s*(第|Chapter\s+)([零〇一二两三四五六七八九十百千]{1,8}|\d{1,8})([章回节]|$|(?=\s))/i) ?? [];
  if (number === undefined || (before === "第" && !after)) return NEW_TITLE;
  const next = /\d/.test(number) ? String(Number(number) + 1) : null;
  if (next) return before + next + after;
  const n = readNumber(number) + 1;
  // “二〇”这样一位一位念的，照样一位一位写
  const plain = number.length > 1 && !/[十百千]/.test(number);
  return before + (plain ? [...String(n)].map((d) => (number.includes("〇") && d === "0" ? "〇" : DIGITS[Number(d)])).join("") : writeNumber(n)) + after;
}

/** 一章内容的指纹。存稿子时用来发现别处也改过这一章 */
export function fingerprint({ title, text }: Pick<Chapter, "title" | "text">): string {
  let [a, b] = [0xdeadbeef, 0x41c6ce57];
  const all = `${title}\n${text}`;
  for (let i = 0; i < all.length; i++) {
    const code = all.charCodeAt(i);
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  return `${all.length}-${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}`;
}
