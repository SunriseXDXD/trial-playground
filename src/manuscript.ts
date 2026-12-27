import { MAX_MANUSCRIPT_CHARS, MAX_RELATED } from "./config.ts";
import { readDocx } from "./docx.ts";
import { UsageError } from "./errors.ts";
import { namesOf } from "./names.ts";
import type { Story } from "./story.ts";
import { type Chapter, countChars, decodeText, markdownTitle, splitChapters } from "./text.ts";

/** 去掉后缀的文件名，用作书名 */
export const bookName = (fileName: string) => fileName.replace(/\.[^.]*$/, "");

/** 把一个纯文本文件读成分好章的稿子。网页里直接在浏览器中运行 */
export function openManuscript(fileName: string, content: Uint8Array | string): Chapter[] {
  if (/\.(docx?|wps|pdf|rtf|odt)$/i.test(fileName))
    throw new UsageError("支持 txt、md 和 docx。请在 Word 或 WPS 里“另存为”docx 或纯文本（.txt），再试一次。");
  const text = typeof content === "string" ? content : decodeText(content);
  const chapters = splitChapters(text, bookName(fileName), /\.(md|markdown)$/i.test(fileName) ? markdownTitle : undefined);
  if (chapters.length === 0) throw new UsageError("这个文件里没有文字。");
  return chapters;
}

/** 打开一个稿子文件，Word 的也行 */
export async function openFile(fileName: string, content: Uint8Array): Promise<Chapter[]> {
  return /\.docx$/i.test(fileName) ? openManuscript(`${bookName(fileName)}.txt`, await readDocx(content)) : openManuscript(fileName, content);
}

/** 已经整理好的故事资料。fresh 是资料和正文对得上的章节 */
export type Known = { fresh: Set<string>; story: Story };

/** 这一章和当前章有多相关：几个共同的人物，几条还没交代的伏笔 */
function relation({ id, text }: Chapter, current: Chapter, { story }: Known): number {
  const shared = story.characters.map(namesOf).filter((names) => [text, current.text].every((t) => names.some((name) => t.includes(name))));
  const open = story.threads.filter((t) => !t.resolved && t.steps.some((step) => step.quote.chapterId === id));
  return shared.length + open.length;
}

/**
 * 找问题和要灵感时，发哪几章的全文。最后一章是当前章，一定要发；空的章节不算。
 * 整理过资料的章节看资料就够了，只再发最相关的两章；没有资料可看的，从近到远，放得下多少发多少。
 */
export function fitChapters(chapters: Chapter[], known?: Known): { sent: Chapter[]; skipped: Chapter[]; count: number } {
  const written = chapters.filter((c) => c.text.trim() !== "");
  const current = written.pop();
  if (!current) throw new RangeError("先写一点，再让 AI 读。");
  let count = countChars(current.text);
  if (count > MAX_MANUSCRIPT_CHARS)
    throw new RangeError(`「${current.title}」有 ${count} 字，一次最多 ${MAX_MANUSCRIPT_CHARS} 字。请先截取其中一段再试。`);

  const nearest = written.toReversed();
  const chosen = new Set([current]);
  const add = (chapter: Chapter) => {
    const more = count + countChars(chapter.text);
    if (more > MAX_MANUSCRIPT_CHARS) return false;
    count = more;
    chosen.add(chapter);
    return true;
  };
  const unknown = nearest.filter((c) => !known?.fresh.has(c.id));
  unknown.every(add);
  if (known) {
    const rest = nearest.filter((c) => known.fresh.has(c.id)).map((chapter) => ({ chapter, score: relation(chapter, current, known) }));
    for (const { chapter } of rest.sort((a, b) => b.score - a.score).slice(0, MAX_RELATED)) add(chapter);
  }
  return { sent: chapters.filter((c) => chosen.has(c)), skipped: written.filter((c) => unknown.includes(c) && !chosen.has(c)), count };
}
