import { UsageError } from "./errors.ts";
import { type Chapter, decodeText, splitChapters } from "./text.ts";

/** 把一个 txt 文件读成分好章的稿子。命令行和网页共用，网页里直接在浏览器中运行 */
export function openManuscript(fileName: string, content: Uint8Array): Chapter[] {
  if (/\.(docx?|wps|pdf|rtf|odt)$/i.test(fileName))
    throw new UsageError("现在只能读 txt。请在 Word 里把稿子“另存为”纯文本（.txt）再试。");
  const chapters = splitChapters(decodeText(content), fileName.replace(/\.[^.]*$/, ""));
  if (chapters.length === 0) throw new UsageError("这个文件里没有文字。");
  return chapters;
}
