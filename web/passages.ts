/** marble：第几颗弹珠，也就是第几个问题。同一个问题的弹珠和出处用同一种颜色 */
export type Mark = { start: number; end: number; marble: number };
export type Piece = { text: string; marble: number | null };
export type Paragraph = { start: number; pieces: Piece[] };

/** 把一章正文切成段落，再按出处切成小段。空行只是分隔，不单独成段。 */
export function toParagraphs(text: string, marks: Mark[]): Paragraph[] {
  const paragraphs: Paragraph[] = [];
  let start = 0;
  for (const line of text.split("\n")) {
    const end = start + line.length;
    if (line.trim() !== "") {
      const cuts = marks.flatMap((m) => [m.start, m.end]).filter((at) => at > start && at < end);
      const edges = [...new Set([start, ...cuts, end])].sort((a, b) => a - b);
      const pieces: Piece[] = [];
      for (const [i, from] of edges.slice(0, -1).entries()) {
        const piece = text.slice(from, edges[i + 1]);
        const marble = marks.find((m) => m.start <= from && from < m.end)?.marble ?? null;
        const previous = pieces.at(-1);
        if (previous?.marble === marble) previous.text += piece;
        else pieces.push({ text: piece, marble });
      }
      paragraphs.push({ start, pieces });
    }
    start = end + 1;
  }
  return paragraphs;
}
