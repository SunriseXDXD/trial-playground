import { readFileSync } from "node:fs";
import { fitChapters } from "../manuscript.ts";
import { GapQuestions } from "../schema.ts";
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

const wrap = (c: Chapter) => `<chapter id="${c.id}" title="${c.title.replaceAll('"', "'")}">\n${c.text}\n</chapter>`;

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
