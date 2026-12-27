import { z } from "zod";
import { MAX_PUSH_CHARS } from "./config.ts";
import { isRepeat } from "./questions.ts";
import type { Question } from "./tree.ts";

/** 对白和引用都用这些引号 */
const QUOTED = /[“"「『]([^“”"「」『』]*)[”"」』]/g;

/** 引号里有没有作者没写过的话。given 是作者自己写的，引用里面的字不算写对白 */
export const hasDialogue = (text: string, given: string[]) => [...text.matchAll(QUOTED)].some(([, inside]) => !given.some((own) => own.includes(inside!)));

/**
 * 检查 AI 给的一句提示，返回不合格的原因。
 * given 是作者自己的问题、答案和原文：引用里面的字不算写对白
 */
export function checkPush(text: string, given: string[], before: string[]): string | null {
  const push = text.trim();
  if (push === "") return "是空的";
  if (/\n/.test(push)) return "只能有一句，不能换行";
  if ([...push].length > MAX_PUSH_CHARS) return `超过了 ${MAX_PUSH_CHARS} 个字`;
  if (hasDialogue(push, given)) return "不能写对白";
  if (before.some((old) => isRepeat(old, push))) return "和已经给过的提示重复";
  return null;
}

/** 收到提示时的核对。不合格就带着原因再问一次 */
export const pushAnswer = ({ question, answer, quotes, pushes }: Pick<Question, "question" | "answer" | "quotes" | "pushes">) =>
  z.object({ text: z.string() }).superRefine(({ text }, context) => {
    const problem = checkPush(text, [question, answer!, ...quotes.map((q) => q.text)], pushes.map((p) => p.text));
    if (problem) context.addIssue({ code: "custom", path: ["text"], message: problem });
  });
