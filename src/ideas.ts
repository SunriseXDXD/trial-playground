import { ADVICE_WORDS, MAX_IDEA_CHARS, MAX_IDEAS } from "./config.ts";
import { hasDialogue } from "./push.ts";
import { isRepeat } from "./questions.ts";
import { checkQuote, type LocatedQuote } from "./quotes.ts";
import type { IdeaCandidate } from "./schema.ts";
import type { Chapter } from "./text.ts";

/** quote：这条灵感是从稿子的哪一句长出来的 */
export type CheckedIdea = { text: string; quote: LocatedQuote };

/** 逐条检查 AI 给的灵感，留下最多三条。before 是给过的灵感和已有枝条的名字 */
export function pickIdeas(candidates: IdeaCandidate[], chapters: Chapter[], before: string[] = []): CheckedIdea[] {
  const written = chapters.map((c) => c.text);
  const picked: CheckedIdea[] = [];
  for (const candidate of candidates) {
    const text = candidate.text.trim();
    const { chapterId } = candidate.quote;
    const quote = checkQuote(chapters.find((c) => c.id === chapterId)?.text ?? "", candidate.quote.text);
    const formed = text !== "" && !text.includes("\n") && [...text].length <= MAX_IDEA_CHARS;
    if (!quote || !formed || hasDialogue(text, written)) continue;
    if (ADVICE_WORDS.some((word) => text.includes(word))) continue;
    if ([...before, ...picked.map((p) => p.text)].some((old) => isRepeat(old, text))) continue;
    picked.push({ text, quote: { chapterId, ...quote } });
  }
  return picked.slice(0, MAX_IDEAS);
}
