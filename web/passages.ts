import { type Passage, sameEnds } from "../src/diff.ts";
import { type LocatedQuote, locateQuote, type Span } from "../src/quotes.ts";
import type { Chapter } from "../src/text.ts";
import type { BranchView, Idea, Question } from "../src/tree.ts";

/** marble：第几颗弹珠，也就是第几个问题。同一个问题的弹珠和出处用同一种颜色；-1 是没有颜色的标记 */
export type Mark = Span & { marble: number };
export type Piece = { start: number; text: string; marble: number | null };

/** 把一章正文按标记切开 */
export function toPieces(text: string, marks: Mark[]): Piece[] {
  const cuts = marks.flatMap((m) => [m.start, m.end]).filter((at) => at > 0 && at < text.length);
  const edges = [...new Set([0, ...cuts, text.length])].sort((a, b) => a - b);
  const pieces: Piece[] = [];
  for (const [i, start] of edges.slice(0, -1).entries()) {
    const marble = marks.find((m) => m.start <= start && start < m.end)?.marble ?? null;
    const piece = text.slice(start, edges[i + 1]);
    const previous = pieces.at(-1);
    if (previous?.marble === marble) previous.text += piece;
    else pieces.push({ start, text: piece, marble });
  }
  return pieces;
}

export type Line = { start: number; text: string; marks: Mark[] };

/** 把正文切成一段一段，标记分到各段里。写字时只重画写到的那一段，很长的一章也不卡 */
export function toLines(text: string, marks: Mark[]): Line[] {
  let at = 0;
  const lines = text.split("\n").map((line): Line => {
    const start = at;
    at += line.length + 1;
    return { start, text: line, marks: [] };
  });
  for (const { start, end, marble } of marks) {
    let [from, to] = [0, lines.length - 1]; // 标记从哪一段开始
    while (from < to) {
      const middle = (from + to + 1) >> 1;
      if (lines[middle]!.start <= start) from = middle;
      else to = middle - 1;
    }
    for (let i = from; i < lines.length && lines[i]!.start < end; i++) {
      const line = lines[i]!;
      const part = { start: Math.max(start - line.start, 0), end: Math.min(end - line.start, line.text.length), marble };
      if (part.start < part.end) line.marks.push(part);
    }
  }
  return lines;
}

/** 作者写了几个字，标记跟着挪。写在标记里面的，那个标记就不要了 */
export function shiftMarks<T extends Span>(marks: T[], before: string, after: string): T[] {
  if (before === after) return marks;
  const { head, tail } = sameEnds(before, after);
  const longer = after.length - before.length;
  return marks.flatMap((m) => {
    if (m.end <= head) return m;
    return m.start >= before.length - tail ? { ...m, start: m.start + longer, end: m.end + longer } : [];
  });
}

/** 从主稿走到这条枝，经过哪几条枝、哪几个问题。不包括主稿 */
export function pathTo<T extends { id: string; parentId: string }>(nodes: T[], id: string): T[] {
  const node = nodes.find((n) => n.id === id);
  return node ? [...pathTo(nodes, node.parentId), node] : [];
}

/** 引用现在在哪里。这一段可能分到或并到了别的章节；这句话已经改掉时为空 */
export function place(chapters: Chapter[], quote: LocatedQuote): LocatedQuote | null {
  const home = chapters.find((c) => c.id === quote.chapterId);
  if (home?.text.startsWith(quote.text, quote.start)) return quote;
  const span = home && locateQuote(home.text, quote.text);
  if (span) return { ...quote, ...span };
  const moved = chapters.find((c) => c.text.includes(quote.text));
  if (!moved) return null;
  const start = moved.text.indexOf(quote.text);
  return { ...quote, chapterId: moved.id, start, end: start + quote.text.length };
}

/** marble：最近一次找到的几个，各有一颗弹珠。earlier：以前没答的和跳过的，收起来 */
export type AskedQuestion = Question & { marble: number | null; earlier: boolean };

/** 这条枝上提过的问题，新的在前 */
export function toAsked(all: Question[], branch: string): AskedQuestion[] {
  const here = all.filter((q) => q.parentId === branch);
  const latest = here.findLast((q) => q.type !== "own")?.createdAt;
  const batch = here.filter((q) => q.type !== "own" && q.createdAt === latest);
  return here
    .map((q): AskedQuestion => {
      const marble = q.status !== "skipped" && batch.includes(q) ? batch.indexOf(q) : null;
      return { ...q, marble, earlier: q.status === "skipped" || (q.status === "open" && q.type !== "own" && marble === null) };
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** 这条枝上的灵感。fresh：最近一次给的，用虚线挂着；earlier：以前的和跳过的，收起来，新的在前。开过枝的不列 */
export function openIdeas(all: Idea[], branch: string): { fresh: Idea[]; earlier: Idea[] } {
  const here = all.filter((i) => i.parentId === branch);
  const latest = here.at(-1)?.createdAt;
  const isFresh = (i: Idea) => i.status === "open" && i.createdAt === latest;
  return { fresh: here.filter(isFresh), earlier: here.filter((i) => i.status !== "used" && !isFresh(i)).reverse() };
}

/** 折起来的几段，和改动无关 */
export type Fold = { kind: "fold"; texts: string[] };

/** 没变的段落，只在改动前后各留一段，其余折起来。只剩一段的不折 */
export function foldSame(passages: Passage[]): (Passage | Fold)[] {
  const near = passages.map((p, i) => p.kind !== "same" || [passages[i - 1], passages[i + 1]].some((other) => other && other.kind !== "same"));
  const shown: (Passage | Fold)[] = [];
  for (let i = 0; i < passages.length; i++) {
    const end = near.indexOf(true, i);
    const hidden = passages.slice(i, end < 0 ? undefined : end);
    if (hidden.length < 2) {
      shown.push(passages[i]!);
      continue;
    }
    shown.push({ kind: "fold", texts: hidden.flatMap((p) => (p.kind === "same" ? p.text : [])) });
    i += hidden.length - 1;
  }
  return shown;
}

/** 两条枝改过的章节合成一列，同一章对齐。order 是稿子现在的顺序，里面没有的是枝条上新加的，跟在它前面那一章后面 */
export function alignRows(a: string[], b: string[], order: string[]): string[] {
  const rows = order.filter((id) => a.includes(id) || b.includes(id));
  for (const [i, id, from] of [a, b].flatMap((from) => from.map((id, i) => [i, id, from] as const))) {
    if (rows.includes(id)) continue;
    const before = from[i - 1];
    rows.splice(before === undefined ? rows.length : rows.indexOf(before) + 1, 0, id);
  }
  return rows;
}

const RANK: Record<BranchView["status"], number> = { alive: 0, seed: 1, adopted: 2, parked: 3, dead: 4 };
/** 放在一起比较的枝条：长在同一个地方的。还在写的在前 */
export const besides = (branches: BranchView[], parentId: string): BranchView[] =>
  branches.filter((b) => b.parentId === parentId).sort((a, b) => RANK[a.status] - RANK[b.status]);

type Node = { id: string; parentId: string; status?: string };
/** 树上要不要折起来：枯枝，而且上面没有还没决定的枝条，也不是正写在上面 */
export function isWithered(nodes: Node[], id: string, current: string): boolean {
  const growing = (at: string): boolean =>
    at === current || nodes.some((n) => (n.id === at && ["seed", "alive", "parked"].includes(n.status ?? "")) || (n.parentId === at && growing(n.id)));
  return nodes.some((n) => n.id === id && n.status === "dead") && !growing(id);
}
