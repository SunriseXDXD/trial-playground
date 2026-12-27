import type { BranchView, Question } from "../src/tree.ts";

/** 第一次用时照着走的四步：找问题、答一句、开枝试写、收拢。返回该做第几步，4 是都走过了 */
export function stepOf({ questions, branches }: { questions: Pick<Question, "status">[]; branches: Pick<BranchView, "status">[] }): number {
  if (branches.some((b) => b.status === "adopted" || b.status === "parked" || b.status === "dead")) return 4;
  if (branches.length > 0) return 3;
  if (questions.some((q) => q.status === "answered")) return 2;
  return questions.length > 0 ? 1 : 0;
}
