import { MAX_MANUSCRIPT_CHARS } from "./config.ts";
import { readDocx } from "./docx.ts";
import { UsageError } from "./errors.ts";
import { type Chapter, countChars, decodeText, markdownTitle, splitChapters } from "./text.ts";

/** 去掉后缀的文件名，用作书名 */
export const bookName = (fileName: string) => fileName.replace(/\.[^.]*$/, "");

/** 把一个纯文本文件读成分好章的稿子。网页里直接在浏览器中运行 */
export function openManuscript(fileName: string, content: Uint8Array | string): Chapter[] {
  if (/\.(docx?|wps|pdf|rtf|odt)$/i.test(fileName))
    throw new UsageError("只能读 txt、md 和 docx。请在 Word 或 WPS 里把稿子“另存为”docx 或纯文本（.txt）再试。");
  const text = typeof content === "string" ? content : decodeText(content);
  const chapters = splitChapters(text, bookName(fileName), /\.(md|markdown)$/i.test(fileName) ? markdownTitle : undefined);
  if (chapters.length === 0) throw new UsageError("这个文件里没有文字。");
  return chapters;
}

/** 打开一个稿子文件，Word 的也行 */
export async function openFile(fileName: string, content: Uint8Array): Promise<Chapter[]> {
  return /\.docx$/i.test(fileName) ? openManuscript(`${bookName(fileName)}.txt`, await readDocx(content)) : openManuscript(fileName, content);
}

/** 决定这次发哪几章。最后一章是当前章，一定要发；总字数超限时，先去掉离当前章最远的章节。 */
export function fitChapters(chapters: Chapter[]): { sent: Chapter[]; skipped: Chapter[]; count: number } {
  const current = chapters.at(-1);
  if (!current) throw new Error("没有章节");
  let count = countChars(current.text);
  if (count > MAX_MANUSCRIPT_CHARS)
    throw new RangeError(`「${current.title}」有 ${count} 字，一次最多 ${MAX_MANUSCRIPT_CHARS} 字。请先截取其中一段再试。`);

  let from = chapters.length - 1;
  while (from > 0) {
    const more = count + countChars(chapters[from - 1]!.text);
    if (more > MAX_MANUSCRIPT_CHARS) break;
    count = more;
    from--;
  }
  return { sent: chapters.slice(from), skipped: chapters.slice(0, from), count };
}
