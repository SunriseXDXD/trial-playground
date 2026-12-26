import { z } from "zod";
import { MAX_CANDIDATES, MAX_QUESTION_CHARS, MAX_QUOTE_CHARS, MIN_QUOTE_CHARS } from "./config.ts";

export const GapType = z.enum([
  "dropped", // 提过之后没再提
  "mismatch", // 前后对不上
  "motive", // 做了某事，但没有交代为什么
  "vanished", // 重要的人物不见了
  "too_easy", // 难题解决得太顺
]);
export type GapType = z.infer<typeof GapType>;

export const Quote = z.object({
  chapterId: z.string().min(1),
  text: z.string().min(MIN_QUOTE_CHARS).max(MAX_QUOTE_CHARS),
});

/** 发给 AI 的格式要求 */
export const GapQuestions = z.object({
  items: z
    .array(
      z.object({
        type: GapType,
        question: z.string().max(MAX_QUESTION_CHARS),
        quotes: z.array(Quote).min(1).max(2),
      }),
    )
    .max(MAX_CANDIDATES),
});

/**
 * 收到回答时只核对结构，不核对长度和个数。
 * 长度由 questions.ts 逐条检查：一个问题超长，不该连累同一批里的好问题。
 */
export const GapAnswer = z.object({
  items: z.array(
    z.object({
      type: GapType,
      question: z.string(),
      quotes: z.array(z.object({ chapterId: z.string(), text: z.string() })),
    }),
  ),
});
export type GapCandidate = z.infer<typeof GapAnswer>["items"][number];
