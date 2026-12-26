import { type AiReply, complete, type Provider } from "../ai/complete.ts";
import { buildGapRequest } from "../ai/prompts.ts";
import { type CheckedQuestion, type DropReason, pickQuestions } from "../questions.ts";
import { GapAnswer } from "../schema.ts";
import type { Chapter } from "../text.ts";

export type ProbeResult = { questions: CheckedQuestion[]; dropped: DropReason[]; replies: AiReply[] };

/** 找一次问题：问 AI、核对出处、筛选 */
export async function runProbe(chapters: Chapter[], provider: Provider, asked: string[] = []): Promise<ProbeResult> {
  const { value, replies } = await complete(provider, buildGapRequest(chapters, asked), GapAnswer);
  return { ...pickQuestions(value.items, chapters, asked), replies };
}

const REASONS: Record<DropReason, string> = {
  quote: "引用在稿子里找不到",
  form: "不是合格的问句",
  advice: "带指导语气",
  repeat: "重复",
};

/** 稿子和 AI 的回答都当普通文字显示：去掉会影响终端的控制字符，跨段的引用接成一行 */
export const oneLine = (text: string) => text.replace(/[\p{Cc}\s]+/gu, " ").trim();

export function formatDropped(dropped: DropReason[]): string {
  const counts = Map.groupBy(dropped, (reason) => reason);
  return [...counts].map(([reason, all]) => `${REASONS[reason]} ${all.length} 个`).join("，");
}

export function formatProbe(chapters: Chapter[], { questions, dropped, replies }: ProbeResult): string {
  const titles = new Map(chapters.map((c) => [c.id, oneLine(c.title)]));
  const lines: string[] = [];

  if (questions.length === 0) lines.push("这一章暂时没找到好问题。换一章试试，或者写下你自己的问题。", "");
  questions.forEach(({ question, quotes }, i) => {
    lines.push(`问题 ${i + 1}：${oneLine(question)}`);
    for (const quote of quotes) lines.push(`  出处：${titles.get(quote.chapterId)}「${oneLine(quote.text)}」`);
    lines.push("");
  });

  if (dropped.length > 0) lines.push(`另有 ${dropped.length} 个候选没通过检查，已丢弃：${formatDropped(dropped)}。`);
  const sum = (key: "inputTokens" | "outputTokens") => replies.reduce((total, reply) => total + reply[key], 0);
  lines.push(`模型 ${replies.at(-1)!.model}，调用 ${replies.length} 次，输入 ${sum("inputTokens")} / 输出 ${sum("outputTokens")} token。`);
  return lines.join("\n");
}
