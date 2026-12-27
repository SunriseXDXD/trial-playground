// 所有阈值集中放在这里，不要散落在代码里。都是估计值，等试用后调整。

export const MAX_QUESTIONS = 3; // 一次最多给作者看几个问题
export const MAX_CANDIDATES = 6; // 一次最多向 AI 要几个候选
export const MAX_QUESTION_CHARS = 60;
export const MIN_QUOTE_CHARS = 4;
export const MAX_QUOTE_CHARS = 80;
export const MAX_MANUSCRIPT_CHARS = 30_000; // 一次最多发给 AI 多少字正文

export const MAX_CHAPTER_CHARS = 20_000; // 整理资料时，一章超过这么多字就按段落切开
export const MAX_REVISE_CHAPTERS = 8; // 按资料改稿子时，点一次最多查几章
export const MAX_SENTENCE_CHARS = 200; // AI 一次最多动多长的一句
/** AI 改一句话时，最多比作者新写的资料多加几个字。再多就是在写新内容，只指出位置，不显示改法 */
export const SPARE_CHARS = 8;
export const MAX_FACT_CHARS = 200; // 一条资料最多写多少字

export const MAX_RELATED = 2; // 找问题时，除了当前章，再发几章看过资料的全文
export const MAX_OWN_QUESTION = 200; // 作者自己的问题最多多少字
export const MIN_ANSWER_CHARS = 5; // 作者的答案至少写几个字，标点不算
export const MAX_ANSWER_CHARS = 500;
/** 三种推法 */
export const PUSH_NAMES = { ask: "追问", limit: "加限制", whatif: "换条件" } as const;
export const MAX_PUSHES = 3; // 同一个问题最多推几次
export const MAX_PUSH_CHARS = 40;
export const MAX_IDEAS = 3; // 点一次「点我获取灵感」，最多给几条
export const MAX_IDEA_CANDIDATES = 5; // 一次最多向 AI 要几条候选
export const MAX_IDEA_CHARS = 60;
/** 让 AI 写一段时，可以选的长短 */
export const DRAFT_LENGTHS = [500, 1500, 4000] as const;
export const MAX_WISH_CHARS = 500; // 开头说想写什么，最多多少字
export const MAX_STYLE_CHARS = 2000; // 设置里的写作风格，每次请 AI 写都会带上
export const MAX_ASKS = 5; // 动笔之前，一轮最多问几个问题
export const MAX_POINTS = 20; // 要点最多几条
export const MAX_POINT_CHARS = 100;
/** 影响检查里的三种情况 */
export const IMPACT_NAMES = { conflict: "对不上", needs_setup: "缺铺垫", broken_thread: "线索断了" } as const;
export const MAX_IMPACT_CHAPTERS = 8; // 影响检查点一次最多查几章
export const MAX_IMPACTS = 5; // 一章最多列几处
export const MAX_NOTE_CHARS = 60; // 为什么对不上，最多说多少字
export const MAX_CHANGE_CHARS = 10_000; // 影响检查时，最多带多少字的改动
export const ALIVE_CHARS = 300; // 枝条新写多少字，就从种子变成活枝
export const MAX_SEEDS = 3; // 同时最多几颗种子

/** 请朋友试读时问的三个问题 */
export const READING_QUESTIONS = ["你读到哪里想停下来？", "你觉得主角现在最想要什么？", "你想不想看下一章？"] as const;
export const MAX_READER_CHARS = 20; // 试读人的代号最多多少字
export const MAX_READING_CHARS = 2000; // 试读记录里一栏最多多少字
export const READ_PER_MINUTE = 400; // 估计朋友一分钟读多少字

/** 两个问题的相似度达到多少算重复（0 到 1） */
export const REPEAT_SIMILARITY = 0.6;

/** 问题里出现这些词，说明它在指导写作，不是在问作者 */
export const ADVICE_WORDS = ["应该", "建议", "不如", "可以让"];

/** 两段有多少相同的地方，才算是同一段改写的（0 到 1）。用来数一条枝新写了多少字 */
export const SAME_PARAGRAPH = 0.3;
/** 主稿的编号。枝条各有自己的编号 */
export const MAIN = "main";
export const MAX_BRANCH_NAME = 40;
export const ARCHIVE_EVERY = 10 * 60_000; // 连续写作多久自动存档一次，毫秒
export const LOG_EVERY = 60_000; // 使用记录里，一直写的时候多久记一次，毫秒
export const START_WITHIN = 10 * 60_000; // 看到问题后多久之内写了字，算是动笔了，毫秒

/** 用 Claude 时的默认模型。其他服务商的默认模型在 ai/services.ts */
export const DEFAULT_MODEL = "claude-opus-5-6";
/** 影响检查 */
export const CHECKING_MODEL = "claude-sonnet-5-6";
/** 整理资料要逐章读完全书，用便宜的模型 */
export const READING_MODEL = "claude-haiku-5-5";
