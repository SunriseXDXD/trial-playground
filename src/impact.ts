import { z } from "zod";
import { arrange, type Step, type Versions } from "./adopt.ts";
import { ADVICE_WORDS, MAX_CHANGE_CHARS, MAX_IMPACTS, MAX_NOTE_CHARS } from "./config.ts";
import { diffParagraphs } from "./diff.ts";
import { namesOf } from "./names.ts";
import { hasDialogue } from "./push.ts";
import { checkQuote } from "./quotes.ts";
import { type ImpactItem, ImpactType } from "./schema.ts";
import type { Story } from "./story.ts";
import type { Chapter } from "./text.ts";

/** 后文可能对不上的一处 */
export const ImpactNote = z.object({
  chapterId: z.string(),
  type: ImpactType,
  quote: z.object({ text: z.string(), start: z.number().int(), end: z.number().int() }),
  note: z.string(),
});
export type ImpactNote = z.infer<typeof ImpactNote>;

/** 查过哪几章，找到了什么。stamp 对不上，说明枝条或上一级又改过，要重新查 */
export const Impact = z.object({ stamp: z.string(), checked: z.array(z.string()), notes: z.array(ImpactNote) });
export type Impact = z.infer<typeof Impact>;

/** 改动之后，哪几章可能受影响，近的在前。有故事资料时，只留有共同人物或线索的；还没有资料，就都算 */
export function chaptersAfter(versions: Versions, steps: Step[], { characters, threads }: Story): string[] {
  const { up, mine } = versions;
  const changing = new Set(steps.map((s) => s.id));
  const line = arrange(versions, new Set([...up, ...mine].map((c) => c.id)));
  const first = line.findIndex((id) => changing.has(id));
  if (first < 0) return [];
  const later = line.slice(first + 1).flatMap((id) => up.find((c) => c.id === id && !changing.has(id) && c.text.trim() !== "") ?? []);
  if (characters.length + threads.length === 0) return later.map((c) => c.id);

  const passages = steps.flatMap(passagesOf).flatMap(({ lines }) => lines).join("\n");
  const people = characters.map(namesOf).filter((names) => names.some((name) => passages.includes(name)));
  const touched = threads.filter((t) => t.steps.some(({ quote }) => changing.has(quote.chapterId) && passages.includes(quote.text)));
  const related = ({ id, text }: Chapter) =>
    people.some((names) => names.some((name) => text.includes(name))) || touched.some((t) => t.steps.some((s) => s.quote.chapterId === id));
  return later.filter(related).map((c) => c.id);
}

/** 一章里改动的段落 */
function passagesOf({ now, mine }: Step): { title: string; lines: string[] }[] {
  const linesOf = (text: string) => text.split("\n").map((line) => line.trim()).filter(Boolean);
  if (!now) return [{ title: `新加「${mine!.title}」这一章：`, lines: linesOf(mine!.text) }];
  if (!mine) return [{ title: `删掉「${now.title}」这一章，原来写的是：`, lines: linesOf(now.text) }];
  const passages = diffParagraphs(now.text, mine.text);
  const side = (kind: "removed" | "added") =>
    passages.flatMap((p) => (p.kind === "changed" ? p.parts.filter((x) => x.kind === "same" || x.kind === kind).map((x) => x.text).join("") : p.kind === kind ? p.text : []));
  const parts = [{ title: "原来：", lines: side("removed") }, { title: "改成：", lines: side("added") }].filter(({ lines }) => lines.length > 0);
  return parts.map((part, i) => (i === 0 ? { ...part, title: `「${mine.title}」\n${part.title}` } : part));
}

/** 把改动写成文字给 AI 看。cut：太长，只带了前面的 */
export function describeSteps(steps: Step[]): { text: string; cut: boolean } {
  const all = steps.flatMap(passagesOf).flatMap(({ title, lines }) => [title, ...lines]);
  const kept: string[] = [];
  let count = 0;
  for (const line of all) {
    if (count + line.length > MAX_CHANGE_CHARS && kept.length > 0) return { text: kept.join("\n"), cut: true };
    kept.push(line.slice(0, MAX_CHANGE_CHARS));
    count += line.length + 1;
  }
  return { text: kept.join("\n"), cut: count > MAX_CHANGE_CHARS + kept.length };
}

/** AI 的说明不合格时，换成固定的说法。位置有用，不能跟着丢 */
const PLAIN: Record<ImpactType, string> = {
  conflict: "这里和新的写法可能有矛盾",
  needs_setup: "这里要成立，前面得先交代",
  broken_thread: "这里用到的线索已经改掉了",
};

/** 核对 AI 找到的几处：原文找不到的丢掉，同一句只列一次 */
export function checkImpact(items: ImpactItem[], { id, text }: Chapter): ImpactNote[] {
  const notes: ImpactNote[] = [];
  for (const { type, quote, note } of items) {
    const found = checkQuote(text, quote);
    if (!found || notes.some((n) => n.quote.start < found.end && found.start < n.quote.end)) continue;
    const why = note.trim();
    const good = why !== "" && !why.includes("\n") && [...why].length <= MAX_NOTE_CHARS && !ADVICE_WORDS.some((word) => why.includes(word)) && !hasDialogue(why, [text]);
    notes.push({ chapterId: id, type, quote: { text: found.text, start: found.start, end: found.end }, note: good ? why : PLAIN[type] });
  }
  return notes.slice(0, MAX_IMPACTS);
}
