import { z } from "zod";
import { MAX_SENTENCE_CHARS, SPARE_CHARS } from "./config.ts";
import { addedChars } from "./diff.ts";
import { locateQuote } from "./quotes.ts";
import type { Revision } from "./schema.ts";
import { type Correction, namesOf, type Story } from "./story.ts";
import { type Chapter, countChars } from "./text.ts";

/** 稿子里要跟着资料改的一处。改不改、改成什么，都由作者点了才算 */
export const Edit = z.object({
  id: z.string(),
  correctionId: z.string(),
  chapterId: z.string(),
  /** current 在正文里从第几个字开始 */
  start: z.number().int(),
  /** 改之前的文字 */
  original: z.string(),
  /** 稿子里现在的文字 */
  current: z.string(),
  /** 建议改成什么；空的表示换几个字解决不了，要作者自己写 */
  suggestion: z.string().nullable(),
  reason: z.string(),
  status: z.enum(["open", "adopted", "kept"]),
});
export type Edit = z.infer<typeof Edit>;

/** 哪几章可能要跟着改，最可能的排在前面 */
export function candidateChapters(correction: Correction, story: Story, chapters: Chapter[]): string[] {
  const order = (first: Set<string>, others: Set<string>) => [
    ...chapters.filter((c) => first.has(c.id)),
    ...chapters.filter((c) => others.has(c.id) && !first.has(c.id)),
  ].map((c) => c.id);
  const mentioning = (names: string[]) => new Set(chapters.filter((c) => names.some((n) => c.text.includes(n))).map((c) => c.id));

  if (correction.op === "fact") {
    const character = story.characters.find((c) => c.key === correction.who);
    if (!character) return [];
    const fact = character.facts.find((f) => f.attr === correction.to?.attr && f.value === correction.to.value);
    return order(new Set(fact?.quotes.map((q) => q.chapterId)), mentioning(namesOf(character)));
  }
  if (correction.op === "plot") {
    // 这一章本身，和之后有同样人物出场的章节
    const at = chapters.findIndex((c) => c.id === correction.chapterId);
    if (at < 0) return [];
    const here = story.characters.map(namesOf).filter((names) => names.some((n) => chapters[at]!.text.includes(n)));
    const later = mentioning(here.flat());
    for (const { id } of chapters.slice(0, at)) later.delete(id);
    return order(new Set([correction.chapterId]), later);
  }
  if (correction.op === "thread") {
    const thread = story.threads.find((t) => t.desc === correction.to?.desc);
    return order(new Set(thread?.steps.map((s) => s.quote.chapterId)), new Set());
  }
  return [];
}

/** AI 常把中文引号写成直引号。个数对得上时，换回作者原来的写法 */
function restoreQuotes(original: string, revised: string): string {
  const QUOTES = /["“”＂'‘’＇「」『』]/g;
  const mine = original.match(QUOTES) ?? [];
  if (mine.length !== (revised.match(QUOTES) ?? []).length) return revised;
  let i = 0;
  return revised.replace(QUOTES, () => mine[i++]!);
}

/**
 * 核对 AI 给的改法。原句必须在稿子里；改法只能换掉必须换的字，加得太多就是在写新内容，
 * 这时不显示改法，只指出位置。chapter 可以是一章里的一部分，offset 是它在整章里的起点。
 * changes 是这次的几处资料修改，added 是作者新写了多少字。
 */
export function checkRevisions(items: Revision[], chapter: Chapter, offset: number, changes: { id: string; added: number }[]): Omit<Edit, "id">[] {
  const edits: Omit<Edit, "id">[] = [];
  for (const { change, original, revised, reason } of items) {
    const correction = changes[change - 1];
    const span = countChars(original) <= MAX_SENTENCE_CHARS ? locateQuote(chapter.text, original) : null;
    if (!correction || !span) continue;
    const start = span.start + offset;
    const current = chapter.text.slice(span.start, span.end);
    if (current.includes("\n") || edits.some((e) => start < e.start + e.current.length && e.start < start + current.length)) continue;

    let suggestion = revised === null ? null : restoreQuotes(current, revised.trim());
    if (suggestion === current) continue;
    if (suggestion !== null && (suggestion === "" || suggestion.includes("\n") || addedChars(current, suggestion) > correction.added + SPARE_CHARS))
      suggestion = null;
    const why = reason.trim().replace(/\s+/g, " ");
    edits.push({
      correctionId: correction.id,
      chapterId: chapter.id,
      start,
      original: current,
      current,
      suggestion,
      reason: why.length <= 60 ? why : "这里和你改过的资料对不上",
      status: "open",
    });
  }
  return edits;
}

/** 找出旧名字出现的每一处。others 是别人的名字和新名字，里面碰巧含有旧名字的不算 */
export function findNames(text: string, old: string[], others: string[]): number[] {
  const all = [...new Set([...old, ...others])].filter(Boolean).sort((a, b) => b.length - a.length);
  const pattern = new RegExp(all.map((name) => name.replace(/[\\^$.*+?()[\]{}|\/-]/g, "\\$&")).join("|"), "g");
  return [...text.matchAll(pattern)].filter(([name]) => !others.includes(name)).map((match) => match.index);
}

/**
 * 把一处改成 text，同一章其他几处跟着挪位置。edits 只能是同一章的。
 * 其他几处如果被整个盖掉，就作废；还没处理的，它们的来源记在 lost 里，要重新查。
 */
export function replaceIn(chapterText: string, edits: Edit[], id: string, text: string): { text: string; edits: Edit[]; lost: string[] } {
  const target = edits.find((e) => e.id === id)!;
  const [from, to] = [target.start, target.start + target.current.length];
  const after = chapterText.slice(0, from) + text + chapterText.slice(to);
  const delta = text.length - target.current.length;
  const swap = (s: string) => s.replace(target.current, () => text);
  const lost: string[] = [];

  const moved = edits.flatMap((edit): Edit[] => {
    if (edit === target) return [{ ...edit, current: text }];
    const [start, end] = [edit.start, edit.start + edit.current.length];
    if (end <= from) return [edit];
    if (start >= to) return [{ ...edit, start: start + delta }];
    // 改法里已经没有被换掉的那几个字时，照它改会把刚才的改动冲掉，也要重新查
    const usable = edit.status !== "open" || !edit.suggestion || edit.suggestion.includes(target.current);
    if (start <= from && to <= end && target.current !== "" && usable)
      return [
        {
          ...edit,
          current: after.slice(start, end + delta),
          original: swap(edit.original),
          suggestion: edit.suggestion && swap(edit.suggestion),
        },
      ];
    if (edit.status === "open") lost.push(edit.correctionId);
    return [];
  });
  return { text: after, edits: moved, lost };
}

/** 稿子从别处变过之后（恢复存档、更新稿子），重新找到每一处；找不到的作废 */
export function reanchor(chapterText: string | undefined, edits: Edit[]): { edits: Edit[]; lost: string[] } {
  const lost: string[] = [];
  const kept = edits.flatMap((edit) => {
    if (chapterText?.startsWith(edit.current, edit.start)) return [edit];
    const start = edit.current === "" ? -1 : (chapterText?.indexOf(edit.current) ?? -1);
    if (start >= 0) return [{ ...edit, start }];
    lost.push(edit.correctionId);
    return [];
  });
  return { edits: kept, lost };
}
