import { readFileSync } from "node:fs";
import { PUSH_NAMES } from "../config.ts";
import type { Extract } from "../extract.ts";
import { fitChapters, type Known } from "../manuscript.ts";
import { FindIdeas, FindImpact, GapQuestions, MergeAnswer, PushText, ReadChapter, ReviseAnswer } from "../schema.ts";
import type { Names } from "../story.ts";
import type { Chapter } from "../text.ts";
import type { PushKind, Question } from "../tree.ts";
import type { AiRequest } from "./complete.ts";

// 提示词放在单独的文本文件里，调整时不用碰代码
const load = (name: string) => readFileSync(new URL(`../../prompts/${name}.txt`, import.meta.url), "utf8").trim();

/** 一次填完所有占位符，稿子里碰巧出现的 {{…}} 不会被二次替换 */
function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (_, name: string) => {
    const value = values[name];
    if (value === undefined) throw new Error(`提示词里有不认识的占位符：${name}`);
    return value;
  });
}

const attribute = (text: string) => text.replaceAll('"', "'");
const list = (lines: string[], none: string) => (lines.length > 0 ? lines.map((line) => `- ${line}`).join("\n") : none);
const wrap = (c: Chapter) => `<chapter id="${c.id}" title="${attribute(c.title)}">\n${c.text}\n</chapter>`;

/** 要发的几章正文和故事资料。最后一章是当前章。known 用来决定哪几章不用发全文，story 是写成文字的故事资料 */
function manuscript(chapters: Chapter[], known: Known | undefined, story: string) {
  const { sent, skipped } = fitChapters(chapters, known);
  const values = {
    composedStory: story,
    currentChapterText: wrap(sent.at(-1)!),
    relatedChaptersText: sent.slice(0, -1).map(wrap).join("\n"),
  };
  return { values, skipped };
}

/** 找问题。asked 是问过的 */
export function buildGapRequest(chapters: Chapter[], asked: string[] = [], known?: Known, story = ""): AiRequest & { skipped: Chapter[] } {
  const { values, skipped } = manuscript(chapters, known, story);
  return {
    task: "gaps",
    system: load("系统"),
    user: fill(load("找问题"), { askedQuestions: list(asked, "（还没有）"), ...values }),
    schema: GapQuestions,
    example: { items: [{ type: "dropped", question: "……，还是……？", quotes: [{ chapterId: "c1", text: "照抄的原文" }] }] },
    skipped,
  };
}

/** 给灵感。before 是给过的和作者已经在试写的 */
export function buildIdeaRequest(chapters: Chapter[], before: string[] = [], known?: Known, story = ""): AiRequest {
  return {
    task: "ideas",
    system: load("系统-给灵感"),
    user: fill(load("给灵感"), { before: list(before, "（还没有）"), ...manuscript(chapters, known, story).values }),
    schema: FindIdeas,
    example: { items: [{ text: "谁做了什么，局面因此怎么变。", quote: { chapterId: "c1", text: "照抄的原文" } }] },
  };
}

/** 读一章，整理出人物、梗概和伏笔。part 说明这是一章里的第几部分，没切开时留空 */
export function buildReadRequest({ id, title, text }: Chapter, part = ""): AiRequest {
  return {
    task: "read",
    system: load("系统"),
    user: fill(load("读一章"), { chapterId: id, title: attribute(title), text, part }),
    schema: ReadChapter,
    example: {
      summary: { happened: "……", changed: "……" },
      characters: [{ name: "名字", aliases: ["别的称呼"], facts: [{ attr: "惯用手", value: "……", quote: "照抄的原文" }], stateAtEnd: "……" }],
      threads: [{ desc: "……", action: "planted", quote: "照抄的原文" }],
    },
  };
}

/** 把各章里指同一个人、同一条伏笔的归到一起 */
export function buildMergeRequest(extracts: Map<string, Extract>, names: Names | null): AiRequest {
  const items = [...extracts].flatMap(([chapterId, { characters, threads }]) => [
    ...characters.map(({ name, aliases, facts }, i) => {
      const also = aliases.length > 0 ? `（也叫：${aliases.join("、")}）` : "";
      return `${chapterId}#c${i} 人物：${name}${also} ${facts.map((f) => `${f.attr}：${f.value}`).join("；")}`.trim();
    }),
    ...threads.map(({ desc, quote }, i) => `${chapterId}#t${i} 伏笔：${desc} 「${quote}」`),
  ]);
  const known = [...(names?.characters.map((c) => c.name) ?? []), ...(names?.threads.map((t) => t.desc) ?? [])];
  return {
    task: "merge",
    system: load("系统"),
    user: fill(load("归并"), { items: items.join("\n"), known: list(known, "（还没有）") }),
    schema: MergeAnswer,
    example: { characters: [{ name: "名字", refs: ["c1#c0", "c2#c1"] }], threads: [{ desc: "……", refs: ["c1#t0"] }] },
  };
}

/** 顺着作者的答案推一把。没有答案就不该走到这里 */
export function buildPushRequest({ question, answer, quotes, pushes }: Pick<Question, "question" | "answer" | "quotes" | "pushes">, kind: PushKind): AiRequest {
  return {
    task: "push",
    system: load("系统"),
    user: fill(load("推一把"), {
      kindName: PUSH_NAMES[kind],
      previousPushes: list(pushes.map((p) => p.text), "（还没有）"),
      question,
      answer: answer!,
      quotes: list(quotes.map((q) => q.text), "（没有）"),
    }),
    schema: PushText,
    example: { text: "只有一句的提示" },
  };
}

/** 影响检查：看后文的一章，和 changedPassages 说的改动对不对得上 */
export function buildImpactRequest(changedPassages: string, chapter: Chapter): AiRequest {
  return {
    task: "impact",
    system: load("系统"),
    user: fill(load("影响检查"), { changedPassages, chapter: wrap(chapter) }),
    schema: FindImpact,
    example: { items: [{ type: "conflict", quote: "照抄的原文", note: "……" }] },
  };
}

/** 按作者改过的资料，找出要跟着改的原句 */
export function buildReviseRequest({ id, title, text }: Chapter, changes: string[]): AiRequest {
  return {
    task: "revise",
    system: load("系统-改原句"),
    user: fill(load("改原句"), {
      changes: changes.map((change, i) => `${i + 1}. ${change}`).join("\n"),
      chapterId: id,
      title: attribute(title),
      text,
    }),
    schema: ReviseAnswer,
    example: { items: [{ change: 1, original: "照抄的原句", revised: "只换了几个字的原句", reason: "……" }] },
  };
}
