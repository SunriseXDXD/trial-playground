import { sameEnds } from "../src/diff.ts";
import type { Span } from "../src/quotes.ts";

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

/** 从主稿走到这条枝，经过哪几条。不包括主稿 */
export function pathTo<T extends { id: string; parentId: string }>(branches: T[], id: string): T[] {
  const branch = branches.find((b) => b.id === id);
  return branch ? [...pathTo(branches, branch.parentId), branch] : [];
}
