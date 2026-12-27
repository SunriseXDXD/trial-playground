import { UsageError } from "./errors.ts";

/*
 * Word 的 .docx 是一个 zip 压缩包，正文在 word/document.xml 里。只取文字，不管字体、图片和批注。
 * 浏览器和命令行都能用，所以只用两边都有的功能。
 */
const BODY = "word/document.xml";
const unreadable = () => new UsageError("无法读取这个 Word 文件。请在 Word 里“另存为”纯文本（.txt），再试一次。");

/** 从压缩包里取出一个文件 */
async function unzip(zip: Uint8Array, name: string): Promise<Uint8Array> {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  let end = zip.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw unreadable();
  let at = view.getUint32(end + 16, true);
  for (let left = view.getUint16(end + 10, true); left > 0; left--) {
    const lengths = view.getUint16(at + 28, true) + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
    const path = new TextDecoder().decode(zip.subarray(at + 46, at + 46 + view.getUint16(at + 28, true)));
    if (path === name) {
      const local = view.getUint32(at + 42, true);
      const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
      const data = zip.slice(start, start + view.getUint32(at + 20, true));
      if (view.getUint16(at + 10, true) === 0) return data;
      const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
      return new Uint8Array(await new Response(stream).arrayBuffer());
    }
    at += 46 + lengths;
  }
  throw unreadable();
}

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const decode = (text: string) =>
  text.replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (whole, hex, decimal, name) =>
    hex || decimal ? String.fromCodePoint(Number.parseInt(hex ?? decimal, hex ? 16 : 10)) : (NAMED[name] ?? whole),
  );

/** 读出 Word 文件里的文字，一段一行 */
export async function readDocx(content: Uint8Array): Promise<string> {
  let xml: string;
  try {
    xml = new TextDecoder().decode(await unzip(content, BODY));
  } catch {
    throw unreadable();
  }
  // Fallback 是给旧版 Word 看的，和前面的内容重复
  const body = xml.replace(/<mc:Fallback>.*?<\/mc:Fallback>/gs, "");
  const parts = body.matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>|(<w:tab ?\/>)|(<w:(?:br|cr)(?: [^>]*)?\/>|<\/w:p>|<w:p(?: [^>]*)?\/>)|<w:ind [^>]*w:firstLine(?:Chars)?="[1-9]/g);
  return [...parts].map(([, text, tab, line]) => (text !== undefined ? decode(text) : tab ? "\t" : line ? "\n" : "　　")).join("");
}
