import { SAME_PARAGRAPH } from "./config.ts";
import type { Chapter } from "./text.ts";

export type DiffPart = { kind: "same" | "added" | "removed"; text: string };

/** 逐字比较两句话。只用来比较一句或一段，长文会很慢 */
export function diffChars(before: string, after: string): DiffPart[] {
  const [a, b] = [[...before], [...after]];
  // common[i][j]：a 从 i 起、b 从 j 起，最多有几个字能对上
  const common = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      common[i]![j] = a[i] === b[j] ? common[i + 1]![j + 1]! + 1 : Math.max(common[i + 1]![j]!, common[i]![j + 1]!);

  const parts: DiffPart[] = [];
  const push = (kind: DiffPart["kind"], char: string) => {
    const last = parts.at(-1);
    if (last?.kind === kind) last.text += char;
    else parts.push({ kind, text: char });
  };
  let [i, j] = [0, 0];
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      push("same", a[i]!);
      i++;
      j++;
    } else if (j === b.length || (i < a.length && common[i + 1]![j]! >= common[i]![j + 1]!)) push("removed", a[i++]!);
    else push("added", b[j++]!);
  }
  return parts;
}

/** 开头和结尾各有几个字没变 */
export function sameEnds(before: string, after: string): { head: number; tail: number } {
  let [head, tail] = [0, 0];
  const limit = Math.min(before.length, after.length);
  while (head < limit && before[head] === after[head]) head++;
  while (tail < limit - head && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++;
  return { head, tail };
}

/** 有几个字，不算空白和标点 */
export const countWords = (text: string) => [...text.replace(/[\p{P}\p{S}\s]/gu, "")].length;

/** 新加了多少字，不算空白和标点 */
export function addedChars(before: string, after: string): number {
  // 头尾一样的不用比，长段落里只改几个字时才算得快
  const { head, tail } = sameEnds(before, after);
  const [was, now] = [before.slice(head, before.length - tail), after.slice(head, after.length - tail)];
  if (was === "" || was.length * now.length > TOO_LONG) return countWords(now);
  const added = diffChars(was, now).filter((part) => part.kind === "added");
  return countWords(added.map((part) => part.text).join(""));
}
/** 两段都很长又几乎全改过，逐字比较太慢，当作全是新写的 */
const TOO_LONG = 9_000_000;

const pairs = (text: string) => new Set(Array.from({ length: Math.max(text.length - 1, 0) }, (_, i) => text.slice(i, i + 2)));

/**
 * 现在的稿子比原来新写了多少字。先按段落比较：原来就有的段落不算，挪了位置、分章不同也不算；
 * 剩下的每一段，找原来最像的一段逐字比较，只算新增的。
 */
export function writtenChars(before: Chapter[], after: Chapter[]): number {
  const paragraphs = (all: Chapter[]) => all.flatMap((c) => c.text.split("\n")).map((line) => line.trim()).filter(Boolean);
  const left = new Map<string, number>();
  for (const line of paragraphs(before)) left.set(line, (left.get(line) ?? 0) + 1);
  const fresh = paragraphs(after).filter((line) => {
    const count = left.get(line) ?? 0;
    if (count > 0) left.set(line, count - 1);
    return count === 0;
  });
  if (fresh.length === 0) return 0;

  // 按相连的两个字查找，不用每两段都比一遍
  const gone = [...left].filter(([, count]) => count > 0).map(([line]) => line);
  const having = new Map<string, number[]>();
  gone.forEach((line, i) => {
    for (const pair of pairs(line)) having.has(pair) ? having.get(pair)!.push(i) : having.set(pair, [i]);
  });
  return fresh.reduce((total, line) => {
    const shared = new Map<number, number>();
    const own = pairs(line);
    for (const pair of own) for (const i of having.get(pair) ?? []) shared.set(i, (shared.get(i) ?? 0) + 1);
    const [best, count] = [...shared].reduce((a, b) => (b[1] > a[1] ? b : a), [-1, 0]);
    return total + (count >= own.size * SAME_PARAGRAPH ? addedChars(gone[best] ?? "", line) : countWords(line));
  }, 0);
}

/** 一段的变化。changed 是同一段里改了几个字 */
export type Passage = { kind: DiffPart["kind"]; text: string } | { kind: "changed"; parts: DiffPart[] };

const MAX_CELLS = 16_000_000; // 两边都有四千段又全不一样时，不再逐段对齐
const NEARBY = 20; // 改写过的一段，只在附近几段里找它原来的样子

/** 是不是同一段改写的：短的那一段，有一半以上的字还连在一起 */
function isRewrite(before: string, after: string): boolean {
  const [a, b] = [pairs(before), pairs(after)];
  const least = Math.min(a.size, b.size);
  return least >= 4 && before.length * after.length < TOO_LONG && a.intersection(b).size >= least / 2;
}

/** 按段落比较两份正文，空行和段首的缩进不算 */
export function diffParagraphs(before: string, after: string): Passage[] {
  const lines = (text: string) => text.split("\n").map((line) => line.trim()).filter(Boolean);
  const [a, b] = [lines(before), lines(after)];
  let [head, tail] = [0, 0];
  const limit = Math.min(a.length, b.length);
  while (head < limit && a[head] === b[head]) head++;
  while (tail < limit - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const kept = (from: number, to: number) => b.slice(from, to).map((text): Passage => ({ kind: "same", text }));
  const middle = align(a.slice(head, a.length - tail), b.slice(head, b.length - tail));
  return [...kept(0, head), ...middle, ...kept(b.length - tail, b.length)];
}

function align(a: string[], b: string[]): Passage[] {
  if (a.length * b.length > MAX_CELLS) return rewritten(a, b);
  const common = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      common[i]![j] = a[i] === b[j] ? common[i + 1]![j + 1]! + 1 : Math.max(common[i + 1]![j]!, common[i]![j + 1]!);

  const passages: Passage[] = [];
  let [i, j, fromA, fromB] = [0, 0, 0, 0];
  const flush = () => passages.push(...rewritten(a.slice(fromA, i), b.slice(fromB, j)));
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      flush();
      passages.push({ kind: "same", text: b[j]! });
      [fromA, fromB] = [++i, ++j];
    } else if (common[i + 1]![j]! >= common[i]![j + 1]!) i++;
    else j++;
  }
  [i, j] = [a.length, b.length];
  flush();
  return passages;
}

/** 一段对不上的地方：能认出是改写的配成一对，其余的先列删掉的，再列新加的 */
function rewritten(gone: string[], fresh: string[]): Passage[] {
  const passages: Passage[] = [];
  let next = 0;
  let waiting: Passage[] = [];
  for (const text of fresh) {
    const near = gone.slice(next, next + NEARBY).findIndex((old) => isRewrite(old, text));
    if (near < 0) {
      waiting.push({ kind: "added", text });
      continue;
    }
    passages.push(...gone.slice(next, next + near).map((old): Passage => ({ kind: "removed", text: old })), ...waiting);
    passages.push({ kind: "changed", parts: diffChars(gone[next + near]!, text) });
    waiting = [];
    next += near + 1;
  }
  return [...passages, ...gone.slice(next).map((old): Passage => ({ kind: "removed", text: old })), ...waiting];
}
