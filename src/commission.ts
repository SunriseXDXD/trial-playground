import { z } from "zod";
import { MAX_ASKS, MAX_POINT_CHARS, MAX_POINTS, MAX_QUESTION_CHARS } from "./config.ts";
import { countWords } from "./diff.ts";
import { NotYetError, UsageError } from "./errors.ts";
import { isRepeat } from "./questions.ts";
import { checkQuote, type LocatedQuote } from "./quotes.ts";
import { type AskCandidate, InterviewAnswer, WriteDraft } from "./schema.ts";
import type { Chapter } from "./text.ts";
import { Located } from "./tree.ts";

/*
 * 作者授权以后，请 AI 写一段。一定先问清楚：至少问一轮，每个问题都有着落，列出了要点，才能写。
 * 写好的是草稿，和稿子分开存；作者采用了，才接到枝条里那一章的末尾。
 */

/** 动笔之前 AI 问的一个问题 */
const Ask = z.object({
  id: z.string().min(1),
  text: z.string().min(1),
  /** 为什么会问到它：稿子里的哪一句 */
  quote: Located,
  answer: z.string().nullable(),
  /** 作者说「你来定」 */
  left: z.boolean(),
});
export type Ask = z.infer<typeof Ask>;
/** 要写的一条。by：是作者说过的，还是 AI 自己定的 */
export const Point = z.object({ text: z.string().min(1), by: z.enum(["author", "ai"]) });
export type Point = z.infer<typeof Point>;
const Draft = z.object({
  id: z.string().min(1),
  /** 一行一段，不带缩进 */
  text: z.string().min(1),
  /** 写的时候那一章的指纹。对不上，说明后来又改过 */
  after: z.string(),
  /** 放进了哪条枝 */
  usedIn: z.string().nullable(),
  at: z.string(),
});
export type Draft = z.infer<typeof Draft>;

export const Commission = z.object({
  id: z.string().min(1),
  /** 在哪条枝上请 AI 写的；主稿是 "main" */
  branchId: z.string().min(1),
  /** 接在哪一章的末尾 */
  chapterId: z.string(),
  /** 作者开头说的一句，可以是空的 */
  wish: z.string(),
  /** 大约写多少字 */
  length: z.number().int().positive(),
  /** asking：还在问；ready：问清楚了，可以写；drafted：写好了，等作者决定；used：采用了；dropped：不用了 */
  status: z.enum(["asking", "ready", "drafted", "used", "dropped"]),
  rounds: z.array(z.array(Ask)),
  points: z.array(Point),
  /** 每重写一次多一份，以前的都留着 */
  drafts: z.array(Draft),
  createdAt: z.string(),
});
export type Commission = z.infer<typeof Commission>;

export const asksOf = ({ rounds }: Pick<Commission, "rounds">) => rounds.flat();
const settled = ({ answer, left }: Ask) => answer !== null || left;

/** 留下合格的问题：是一句问话，出处核对得上，没有问过 */
export function pickAsks(candidates: AskCandidate[], chapters: Chapter[], asked: string[]): { text: string; quote: LocatedQuote }[] {
  const picked: { text: string; quote: LocatedQuote }[] = [];
  for (const candidate of candidates) {
    const text = candidate.text.trim();
    const { chapterId } = candidate.quote;
    const quote = checkQuote(chapters.find((c) => c.id === chapterId)?.text ?? "", candidate.quote.text);
    if (!quote || !/^.+[？?]$/.test(text) || [...text].length > MAX_QUESTION_CHARS) continue;
    if ([...asked, ...picked.map((p) => p.text)].some((old) => isRepeat(old, text))) continue;
    picked.push({ text, quote: { chapterId, ...quote } });
  }
  return picked.slice(0, MAX_ASKS);
}

/** 问到哪一步了。round 是第几轮；enough：作者说不用再问；left：有没有哪个问题是「你来定」 */
export type Progress = { round: number; enough: boolean; left: boolean; asked: string[] };

/** 核对 AI 的这一轮。不合格就带着原因再问它一次 */
export const interviewAnswer = (chapters: Chapter[], { round, enough, left, asked }: Progress) =>
  InterviewAnswer.superRefine(({ questions, points }, context) => {
    const fail = (message: string) => context.addIssue({ code: "custom", message });
    const listed = points.filter((p) => p.text.trim() !== "");
    if (enough && questions.length > 0) return fail("作者说不用再问了，questions 必须留空，在 points 里列出要点");
    if (round === 1 && listed.length > 0) return fail("这是第一轮，只能提问，points 必须留空");
    if (questions.length > 0 && listed.length > 0) return fail("还有问题要问，points 就必须留空；都清楚了，questions 就必须留空");
    if (questions.length > 0) {
      if (pickAsks(questions, chapters, asked).length === 0)
        fail(`没有一个问题合格。每个问题都要是一句问话，不超过 ${MAX_QUESTION_CHARS} 个字，没有问过，并附一处和稿子一字不差的原文`);
    } else if (listed.length === 0) fail(round === 1 ? "第一轮至少要问一个问题" : "questions 和 points 不能都是空的");
    else if ((left || enough) && listed.every((p) => p.by === "author")) fail("作者有几处说由你定，你定的那几条要点，by 要填 ai");
  });

/** AI 列的要点，去掉空的和太长的部分 */
export const pickPoints = (points: Point[]): Point[] =>
  points
    .map(({ text, by }) => ({ text: [...text.trim().replace(/\s+/g, " ")].slice(0, MAX_POINT_CHARS).join(""), by }))
    .filter((p) => p.text !== "")
    .slice(0, MAX_POINTS);

/** 作者改过的要点。没动过的照旧，改过和新加的算作者的 */
export function editPoints(old: Point[], lines: string[]): Point[] {
  const texts = lines.map((line) => line.trim().replace(/\s+/g, " ")).filter(Boolean);
  if (texts.length === 0) throw new UsageError("至少写一条要点。");
  if (texts.length > MAX_POINTS) throw new UsageError(`要点最多 ${MAX_POINTS} 条。`);
  if (texts.some((text) => [...text].length > MAX_POINT_CHARS)) throw new UsageError(`一条要点最多 ${MAX_POINT_CHARS} 个字。`);
  return texts.map((text) => old.find((p) => p.text === text) ?? { text, by: "author" });
}

/** 记下作者对最后一轮的回答。null 是「你来定」；enough：没答的都由 AI 定 */
export function settleRound({ rounds }: Commission, answers: Record<string, string | null>, enough: boolean, most: number): Ask[][] {
  if (enough && rounds.length < 2) throw new NotYetError("先答完这一轮。拿不定的，可以点「你来定」。");
  const last = rounds.at(-1)!.map((ask): Ask => {
    const said = answers[ask.id];
    if (typeof said === "string" && countWords(said) > 0) return { ...ask, answer: said.trim(), left: false };
    if (said === null) return { ...ask, answer: null, left: true };
    return enough && !settled(ask) ? { ...ask, left: true } : ask;
  });
  if (last.some((ask) => (ask.answer?.length ?? 0) > most)) throw new UsageError(`一个回答最多 ${most} 个字。`);
  const waiting = last.filter((ask) => !settled(ask)).length;
  if (waiting > 0) throw new NotYetError(`还有 ${waiting} 个问题没答。写一句，或者点「你来定」。`);
  return [...rounds.slice(0, -1), last];
}

/** 问清楚了才能写。页面上的按钮之外，这里再检查一次 */
export function needClear({ rounds, points, status }: Commission): void {
  if (rounds.length === 0 || !asksOf({ rounds }).every(settled) || points.length === 0 || status === "asking")
    throw new NotYetError("还没问清楚。先答完问题，AI 列出要点以后才能写。");
}

const linesOf = (text: string) => text.split("\n").map((line) => line.trim()).filter(Boolean);

/** 收到草稿时的核对 */
export const draftAnswer = WriteDraft.refine(({ paragraphs }) => paragraphs.some((p) => p.trim() !== ""), { message: "paragraphs 不能是空的" });

/** 整理成一行一段。AI 有时会把前文的结尾再抄一遍，去掉 */
export function tidyDraft(paragraphs: string[], chapterText: string): string {
  const written = new Set(linesOf(chapterText));
  const lines = paragraphs.flatMap(linesOf);
  const fresh = lines.findIndex((line) => !written.has(line));
  return lines.slice(Math.max(fresh, 0)).join("\n");
}

/** 把草稿接在一章的末尾。缩进和空行跟着这一章，这一章还没有字，就跟着前一章 */
export function appendDraft(chapters: Chapter[], chapterId: string, draft: string): string {
  const at = chapters.findIndex((c) => c.id === chapterId);
  const { text } = chapters[at]!;
  const model = chapters.slice(0, at + 1).findLast((c) => c.text.trim() !== "")?.text.trimEnd() ?? "";
  const lines = model.split("\n");
  const [indent] = lines.findLast((line) => line.trim() !== "")?.match(/^[ \t\u3000]*/) ?? [""];
  const gap = lines.some((line, i) => i > 0 && line.trim() === "") ? "\n\n" : "\n";
  const added = linesOf(draft).map((line) => indent + line);
  return [...(text.trim() === "" ? [] : [text.trimEnd()]), ...added].join(gap);
}
