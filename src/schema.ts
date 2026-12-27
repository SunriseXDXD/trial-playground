import { z } from "zod";
import { IMPACT_NAMES, MAX_ASKS, MAX_CANDIDATES, MAX_IDEA_CANDIDATES, MAX_IDEA_CHARS, MAX_IMPACTS, MAX_NOTE_CHARS, MAX_POINT_CHARS, MAX_POINTS, MAX_PUSH_CHARS, MAX_QUESTION_CHARS, MAX_QUOTE_CHARS, MIN_QUOTE_CHARS } from "./config.ts";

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

/** 读一章：发给 AI 的格式要求 */
export const ReadChapter = z.object({
  summary: z.object({ happened: z.string().max(120), changed: z.string().max(80) }),
  characters: z.array(
    z.object({
      name: z.string(),
      aliases: z.array(z.string()),
      facts: z.array(z.object({ attr: z.string(), value: z.string(), quote: z.string() })),
      stateAtEnd: z.string().max(60),
    }),
  ),
  threads: z.array(
    z.object({ desc: z.string().max(40), action: z.enum(["planted", "mentioned", "resolved"]), quote: z.string() }),
  ),
});
/** 收到时不核对长度，理由同上 */
export const ReadAnswer = ReadChapter.extend({
  summary: z.object({ happened: z.string(), changed: z.string() }),
  characters: z.array(ReadChapter.shape.characters.element.extend({ stateAtEnd: z.string() })),
  threads: z.array(ReadChapter.shape.threads.element.extend({ desc: z.string() })),
});
export type ReadAnswer = z.infer<typeof ReadAnswer>;

/** 归并：refs 形如 "c1#c0"（人物）、"c1#t0"（伏笔） */
export const MergeAnswer = z.object({
  characters: z.array(z.object({ name: z.string(), refs: z.array(z.string()) })),
  threads: z.array(z.object({ desc: z.string(), refs: z.array(z.string()) })),
});
export type MergeAnswer = z.infer<typeof MergeAnswer>;

/** 推一把：发给 AI 的格式要求。收到时怎么核对，见 push.ts */
export const PushText = z.object({ text: z.string().max(MAX_PUSH_CHARS) });

/** 给灵感：发给 AI 的格式要求。收到时不核对长度和个数，由 ideas.ts 逐条检查 */
export const FindIdeas = z.object({ items: z.array(z.object({ text: z.string().max(MAX_IDEA_CHARS), quote: Quote })).max(MAX_IDEA_CANDIDATES) });
export const IdeaAnswer = z.object({ items: z.array(z.object({ text: z.string(), quote: z.object({ chapterId: z.string(), text: z.string() }) })) });
export type IdeaCandidate = z.infer<typeof IdeaAnswer>["items"][number];

/** 写之前问清楚：发给 AI 的格式要求。收到时怎么核对，见 commission.ts */
const By = z.enum(["author", "ai"]);
export const Interview = z.object({
  questions: z.array(z.object({ text: z.string().max(MAX_QUESTION_CHARS), quote: Quote })).max(MAX_ASKS),
  points: z.array(z.object({ text: z.string().max(MAX_POINT_CHARS), by: By })).max(MAX_POINTS),
});
export const InterviewAnswer = z.object({
  questions: z.array(z.object({ text: z.string(), quote: z.object({ chapterId: z.string(), text: z.string() }) })),
  points: z.array(z.object({ text: z.string(), by: By })),
});
export type AskCandidate = z.infer<typeof InterviewAnswer>["questions"][number];
/** 写一段 */
export const WriteDraft = z.object({ paragraphs: z.array(z.string()) });

/** 影响检查：采用一条枝之后，后文的一章里哪些地方可能对不上 */
export const ImpactType = z.enum(Object.keys(IMPACT_NAMES) as (keyof typeof IMPACT_NAMES)[]);
export type ImpactType = z.infer<typeof ImpactType>;
const ImpactItem = z.object({ type: ImpactType, quote: z.string(), note: z.string() });
export type ImpactItem = z.infer<typeof ImpactItem>;
export const FindImpact = z.object({
  items: z.array(ImpactItem.extend({ quote: z.string().min(MIN_QUOTE_CHARS).max(MAX_QUOTE_CHARS), note: z.string().max(MAX_NOTE_CHARS) })).max(MAX_IMPACTS),
});
/** 收到时不核对长度，理由同上 */
export const ImpactAnswer = z.object({ items: z.array(ImpactItem) });

/** 按作者改过的资料改原句。revised 为空：换几个字解决不了，留给作者自己写 */
export const ReviseAnswer = z.object({
  items: z.array(
    z.object({ change: z.number().int(), original: z.string(), revised: z.string().nullable(), reason: z.string() }),
  ),
});
export type Revision = z.infer<typeof ReviseAnswer>["items"][number];
