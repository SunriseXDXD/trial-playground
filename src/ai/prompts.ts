import { readFileSync } from "node:fs";
import { MAX_MANUSCRIPT_CHARS } from "../config.ts";
import { GapQuestions } from "../schema.ts";
import { type Chapter, countChars } from "../text.ts";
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

/** 最后一章是当前章。总字数超限时，先去掉离当前章最远的章节。 */
export function buildGapRequest(chapters: Chapter[], asked: string[] = []): AiRequest & { skipped: Chapter[] } {
  const current = chapters.at(-1);
  if (!current) throw new Error("没有章节");
  let total = countChars(current.text);
  if (total > MAX_MANUSCRIPT_CHARS) {
    throw new RangeError(`「${current.title}」有 ${total} 字，一次最多 ${MAX_MANUSCRIPT_CHARS} 字。请先截取其中一段再试。`);
  }

  let from = chapters.length - 1;
  while (from > 0) {
    total += countChars(chapters[from - 1]!.text);
    if (total > MAX_MANUSCRIPT_CHARS) break;
    from--;
  }

  return {
    task: "gaps",
    system: load("系统"),
    user: fill(load("找问题"), {
      askedQuestions: asked.length > 0 ? asked.map((q) => `- ${q}`).join("\n") : "（还没有）",
      composedStory: "", // 故事资料从 M2 开始才有
      currentChapterText: wrap(current),
      relatedChaptersText: chapters.slice(from, -1).map(wrap).join("\n"),
    }),
    schema: GapQuestions,
    example: { items: [{ type: "dropped", question: "……，还是……？", quotes: [{ chapterId: "c1", text: "照抄的原文" }] }] },
    skipped: chapters.slice(0, from),
  };
}
