import { readFileSync } from "node:fs";
import type { Extract } from "../extract.ts";
import { fitChapters } from "../manuscript.ts";
import { GapQuestions, MergeAnswer, ReadChapter, ReviseAnswer } from "../schema.ts";
import type { Names } from "../story.ts";
import type { Chapter } from "../text.ts";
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
const wrap = (c: Chapter) => `<chapter id="${c.id}" title="${attribute(c.title)}">\n${c.text}\n</chapter>`;

/** 最后一章是当前章 */
export function buildGapRequest(chapters: Chapter[], asked: string[] = []): AiRequest & { skipped: Chapter[] } {
  const { sent, skipped } = fitChapters(chapters);

  return {
    task: "gaps",
    system: load("系统"),
    user: fill(load("找问题"), {
      askedQuestions: asked.length > 0 ? asked.map((q) => `- ${q}`).join("\n") : "（还没有）",
      composedStory: "", // 故事资料从 M2 开始才有
      currentChapterText: wrap(sent.at(-1)!),
      relatedChaptersText: sent.slice(0, -1).map(wrap).join("\n"),
    }),
    schema: GapQuestions,
    example: { items: [{ type: "dropped", question: "……，还是……？", quotes: [{ chapterId: "c1", text: "照抄的原文" }] }] },
    skipped,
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
    user: fill(load("归并"), { items: items.join("\n"), known: known.length > 0 ? known.map((n) => `- ${n}`).join("\n") : "（还没有）" }),
    schema: MergeAnswer,
    example: { characters: [{ name: "名字", refs: ["c1#c0", "c2#c1"] }], threads: [{ desc: "……", refs: ["c1#t0"] }] },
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
