import { type AiReply, complete, type Provider } from "./ai/complete.ts";
import { buildGapRequest } from "./ai/prompts.ts";
import { ADVICE_WORDS, MAX_QUESTION_CHARS, MAX_QUESTIONS, REPEAT_SIMILARITY } from "./config.ts";
import type { Known } from "./manuscript.ts";
import { namesOf } from "./names.ts";
import { checkQuote, type LocatedQuote } from "./quotes.ts";
import { GapAnswer, type GapCandidate, type GapType } from "./schema.ts";
import type { Character } from "./story.ts";
import type { Chapter } from "./text.ts";

export type CheckedQuestion = { type: GapType; question: string; quotes: LocatedQuote[] };

/** 丢弃的原因：引用对不上、不是合格的问句、带指导语气、问过了 */
export type DropReason = "quote" | "form" | "advice" | "repeat";

/** 有一条引用对不上，整个问题就不要 */
function locateAll(candidate: GapCandidate, chapters: Chapter[]): LocatedQuote[] | null {
  const located: LocatedQuote[] = [];
  for (const { chapterId, text } of candidate.quotes) {
    const chapter = chapters.find((c) => c.id === chapterId);
    const quote = chapter && checkQuote(chapter.text, text);
    if (!quote) return null;
    located.push({ chapterId, ...quote });
  }
  return located.length > 0 ? located : null;
}

function pairs(text: string): Set<string> {
  const chars = [...text.replace(/[\p{P}\p{S}\s]/gu, "")];
  return new Set(chars.slice(1).map((c, i) => chars[i]! + c));
}

/** 相邻两字的重合程度，换几个字的同一个问题也能认出来 */
export function isRepeat(a: string, b: string): boolean {
  const [x, y] = [pairs(a), pairs(b)];
  if (x.size + y.size === 0) return a === b;
  return (2 * x.intersection(y).size) / (x.size + y.size) >= REPEAT_SIMILARITY;
}

function overlaps(a: CheckedQuestion, b: CheckedQuestion): boolean {
  return a.quotes.some((p) => b.quotes.some((q) => p.chapterId === q.chapterId && p.start < q.end && q.start < p.end));
}

/** 逐条检查 AI 给的候选，再从合格的里面挑出最多三个给作者看 */
export function pickQuestions(
  candidates: GapCandidate[],
  chapters: Chapter[],
  asked: string[] = [],
  people: Character[] = [],
): { questions: CheckedQuestion[]; dropped: DropReason[] } {
  const passed: CheckedQuestion[] = [];
  const dropped: DropReason[] = [];

  for (const candidate of candidates) {
    const question = candidate.question.trim();
    const quotes = locateAll(candidate, chapters);
    if (!quotes) dropped.push("quote");
    else if (!/[？?]$/.test(question) || [...question].length > MAX_QUESTION_CHARS) dropped.push("form");
    else if (ADVICE_WORDS.some((word) => question.includes(word))) dropped.push("advice");
    else if ([...asked, ...passed.map((p) => p.question)].some((q) => isRepeat(q, question))) dropped.push("repeat");
    else passed.push({ type: candidate.type, question, quotes });
  }

  /** 问的是谁。没有故事资料时都一样，不影响挑选 */
  const about = ({ question, quotes }: CheckedQuestion) => {
    const said = [question, ...quotes.map((q) => q.text)].join("\n");
    return people.filter((c) => namesOf(c).some((name) => said.includes(name))).map((c) => c.key).join("\n");
  };

  // AI 已经按“最能让作者想动笔”排过序。每次取类型没出现过的，其次问不同的人，再其次取出处没出现过的，最后按原来的顺序。
  const questions: CheckedQuestion[] = [];
  while (questions.length < MAX_QUESTIONS && passed.length > 0) {
    const score = (q: CheckedQuestion) =>
      (questions.some((p) => p.type === q.type) ? 0 : 4) +
      (questions.some((p) => about(p) === about(q)) ? 0 : 2) +
      (questions.some((p) => overlaps(p, q)) ? 0 : 1);
    const best = passed.reduce((a, b) => (score(b) > score(a) ? b : a));
    questions.push(...passed.splice(passed.indexOf(best), 1));
  }
  return { questions, dropped };
}

export type Found = { questions: CheckedQuestion[]; dropped: DropReason[]; replies: AiReply[] };

/** 找一次问题：问 AI、核对出处、筛选。known 和 story 是整理好的故事资料，没有就只读正文 */
export async function findQuestions(chapters: Chapter[], provider: Provider, asked: string[] = [], known?: Known, story = ""): Promise<Found> {
  const { value, replies } = await complete(provider, buildGapRequest(chapters, asked, known, story), GapAnswer);
  return { ...pickQuestions(value.items, chapters, asked, known?.story.characters), replies };
}
