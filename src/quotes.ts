export type Span = { start: number; end: number };

/** 去掉空白、统一引号，同时记住每个字在原文里的位置 */
function normalize(text: string): { chars: string; positions: number[] } {
  let chars = "";
  const positions: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (/\s/.test(c)) continue;
    chars += /[“”＂]/.test(c) ? '"' : /[‘’＇]/.test(c) ? "'" : c;
    positions.push(i);
  }
  return { chars, positions };
}

/** 在一章正文里找一处引用。除了空白和引号的写法，必须一字不差；找不到返回 null。 */
export function locateQuote(chapterText: string, quote: string): Span | null {
  const needle = normalize(quote).chars;
  if (needle === "") return null;
  const { chars, positions } = normalize(chapterText);
  const at = chars.indexOf(needle);
  if (at < 0) return null;
  return { start: positions[at]!, end: positions[at + needle.length - 1]! + 1 };
}
