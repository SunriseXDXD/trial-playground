// 所有阈值集中放在这里，不要散落在代码里。都是估计值，等试用后调整。

export const MAX_QUESTIONS = 3; // 一次最多给作者看几个问题
export const MAX_CANDIDATES = 6; // 一次最多向 AI 要几个候选
export const MAX_QUESTION_CHARS = 60;
export const MIN_QUOTE_CHARS = 4;
export const MAX_QUOTE_CHARS = 80;
export const MAX_MANUSCRIPT_CHARS = 30_000; // 一次最多发给 AI 多少字正文

/** 两个问题的相似度达到多少算重复（0 到 1） */
export const REPEAT_SIMILARITY = 0.6;

/** 问题里出现这些词，说明它在指导写作，不是在问作者 */
export const ADVICE_WORDS = ["应该", "建议", "不如", "可以让"];

/** 用 Claude 时的默认模型。其他服务商的默认模型在 ai/services.ts */
export const DEFAULT_MODEL = "claude-opus-5-6";
