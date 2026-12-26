import { MAX_MANUSCRIPT_CHARS } from "./config.ts";
import { UsageError } from "./errors.ts";
import { type Chapter, countChars, decodeText, splitChapters } from "./text.ts";

/** 把一个 txt 文件读成分好章的稿子。命令行和网页共用，网页里直接在浏览器中运行 */
export function openManuscript(fileName: string, content: Uint8Array): Chapter[] {
  if (/\.(docx?|wps|pdf|rtf|odt)$/i.test(fileName))
    throw new UsageError("现在只能读 txt。请在 Word 里把稿子“另存为”纯文本（.txt）再试。");
  const chapters = splitChapters(decodeText(content), fileName.replace(/\.[^.]*$/, ""));
  if (chapters.length === 0) throw new UsageError("这个文件里没有文字。");
  return chapters;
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
