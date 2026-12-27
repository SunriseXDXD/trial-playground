import fs from "node:fs";
import { join } from "node:path";
import { START_WITHIN } from "./config.ts";

/*
 * 本地使用记录，每本书一份，只存在这台电脑上。只记类型、时间、字数和编号，
 * 不记正文、问题和答案的内容。用来看问题有没有让作者动笔。
 */
export type UsageEvent =
  | { type: "asked"; branch: string; questionIds: string[] }
  | { type: "own" | "skipped"; questionId: string }
  | { type: "answered"; questionId: string; chars: number }
  | { type: "pushed"; questionId: string; kind: string }
  /** ideaId：从哪条灵感开的，不是就不写 */
  | { type: "forked"; branch: string; questionId: string | null; ideaId?: string }
  /** 要了一次灵感，和跳过了一条 */
  | { type: "inspired"; branch: string; ideaIds: string[] }
  | { type: "passed"; ideaId: string }
  /** 请 AI 写一段、写好一份草稿、放进一条枝 */
  | { type: "commissioned"; branch: string; commissionId: string }
  | { type: "drafted"; commissionId: string; chars: number }
  | { type: "placed"; branch: string; commissionId: string; chars: number }
  /** chars 是全文字数，added 是这条枝新增的字数，写在主稿上时是 0 */
  | { type: "wrote"; branch: string; chars: number; added: number };
export type Usage = UsageEvent & { at: string };

const fileOf = (book: string) => join(book, "data/log.jsonl");

/** 记一件事。记不下来也不要紧，不能影响写作 */
export function record(book: string, event: UsageEvent, at = new Date().toISOString()): void {
  try {
    fs.mkdirSync(join(book, "data"), { recursive: true });
    fs.appendFileSync(fileOf(book), `${JSON.stringify({ at, ...event })}\n`);
  } catch {
    // 只是少一条记录
  }
}

/** 读出一本书的记录。写到一半断电的那一行跳过 */
export function readUsage(book: string): Usage[] {
  if (!fs.existsSync(fileOf(book))) return [];
  return fs
    .readFileSync(fileOf(book), "utf8")
    .split("\n")
    .flatMap((line) => {
      try {
        return line === "" ? [] : [JSON.parse(line) as Usage];
      } catch {
        return [];
      }
    });
}

const round = (n: number) => Math.round(n * 100) / 100;

/** 设计文档第 11 节要看的三个数。books 是每本书的记录，还没有数据的写 null */
export function summarize(books: Usage[][]) {
  const all = books.flat();
  const asked = books.flatMap((events) =>
    events.flatMap((e, i) => {
      if (e.type !== "asked" || e.questionIds.length === 0) return [];
      const next = events.slice(i).find((later) => later.type === "wrote");
      return [next !== undefined && Date.parse(next.at) - Date.parse(e.at) <= START_WITHIN];
    }),
  );
  const found = all.flatMap((e) => (e.type === "asked" ? e.questionIds : []));
  const questions = found.length + all.filter((e) => e.type === "own").length;
  const skipped = new Set(all.flatMap((e) => (e.type === "skipped" ? [e.questionId] : [])));

  const written = new Map(all.flatMap((e) => (e.type === "wrote" ? [[e.branch, e.added] as const] : []))); // 只留每条枝最后一次的
  for (const e of all) if (e.type === "placed" && written.has(e.branch)) written.set(e.branch, Math.max(written.get(e.branch)! - e.chars, 0)); // AI 写的不算
  const addedPerQuestion: Record<string, number> = {};
  for (const e of all)
    if (e.type === "forked" && e.questionId) addedPerQuestion[e.questionId] = (addedPerQuestion[e.questionId] ?? 0) + (written.get(e.branch) ?? 0);
  const added = Object.values(addedPerQuestion).reduce((sum, n) => sum + n, 0);
  return {
    asked: asked.length,
    startedWithin10Minutes: asked.length === 0 ? null : round(asked.filter(Boolean).length / asked.length),
    questions,
    addedPerQuestion,
    averageAdded: questions === 0 ? null : round(added / questions),
    skipped: found.length === 0 ? null : round(found.filter((id) => skipped.has(id)).length / found.length),
  };
}
