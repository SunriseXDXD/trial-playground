import { readFileSync } from "node:fs";
import { AiError, type Provider } from "../ai/complete.ts";
import { locateQuote } from "../quotes.ts";
import type { CheckedQuestion, DropReason } from "../questions.ts";
import type { GapType } from "../schema.ts";
import { type Chapter, decodeText, splitChapters } from "../text.ts";
import { runProbe } from "./probe.ts";

/** 测试稿里埋好的三个空白，见 DESIGN.md 附录 A */
const PLANTED: { name: string; types: GapType[]; evidence: { chapterId: string; text: string }[] }[] = [
  { name: "信", types: ["dropped"], evidence: [{ chapterId: "c1", text: "林岚把那封没有寄信人的信塞进钢琴底板的缝里" }] },
  {
    name: "右手",
    types: ["mismatch"],
    evidence: [
      { chapterId: "c1", text: "他是左撇子" },
      { chapterId: "c2", text: "阿照右手握着铅笔" },
    ],
  },
  { name: "钟", types: ["mismatch", "motive"], evidence: [{ chapterId: "c2", text: "这钟，走得挺准" }] },
];
export const PLANTED_COUNT = PLANTED.length;
export const REQUIRED_COUNT = 2;

export type AcceptRun = { found: string[]; questions: CheckedQuestion[]; dropped: DropReason[]; error?: string };

export function loadFixture(): Chapter[] {
  return splitChapters(decodeText(readFileSync(new URL("../../fixtures/潮汐钟.txt", import.meta.url))), "潮汐钟");
}

/** 类型对得上，并且引用和答案里的原文有重合，才算找到 */
function foundGaps(questions: CheckedQuestion[], chapters: Chapter[]): string[] {
  return PLANTED.filter(({ types, evidence }) =>
    questions.some(
      ({ type, quotes }) =>
        types.includes(type) &&
        evidence.some(({ chapterId, text }) => {
          const span = locateQuote(chapters.find((c) => c.id === chapterId)!.text, text)!;
          return quotes.some((q) => q.chapterId === chapterId && q.start < span.end && span.start < q.end);
        }),
    ),
  ).map((gap) => gap.name);
}

/** 用测试稿跑几次（互不依赖，同时进行）。每次都至少找到两个空白才算通过。 */
export async function runAcceptance(provider: Provider, times: number): Promise<{ passed: boolean; runs: AcceptRun[] }> {
  const chapters = loadFixture();
  const runs = await Promise.all(
    Array.from({ length: times }, async (): Promise<AcceptRun> => {
      try {
        const { questions, dropped } = await runProbe(chapters, provider);
        return { questions, dropped, found: foundGaps(questions, chapters) };
      } catch (error) {
        if (!(error instanceof AiError)) throw error;
        return { questions: [], dropped: [], found: [], error: error.message };
      }
    }),
  );
  return { passed: runs.every((run) => run.found.length >= REQUIRED_COUNT), runs };
}
