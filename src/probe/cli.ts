import { readFileSync } from "node:fs";
import { basename, extname } from "node:path";
import { mockProvider } from "../ai/mock.ts";
import { buildGapRequest } from "../ai/prompts.ts";
import { chooseService } from "../ai/services.ts";
import { MAX_MANUSCRIPT_CHARS } from "../config.ts";
import { UsageError } from "../errors.ts";
import { type Chapter, countChars, decodeText, splitChapters } from "../text.ts";
import { formatProbe, oneLine, runProbe } from "./probe.ts";
import { confirmSend, readOptions, runCommand } from "./terminal.ts";

function readChapters(file: string): Chapter[] {
  if (/^\.(docx?|wps|pdf|rtf|odt)$/i.test(extname(file)))
    throw new UsageError("现在只能读 txt。请在 Word 里把稿子“另存为”纯文本（.txt）再试。");
  let content: Buffer;
  try {
    content = readFileSync(file);
  } catch {
    throw new UsageError(`找不到或打不开这个文件：${file}`);
  }
  const chapters = splitChapters(decodeText(content), basename(file, extname(file)));
  if (chapters.length === 0) throw new UsageError("这个文件里没有文字。");
  return chapters;
}

const total = (chapters: Chapter[]) => chapters.reduce((sum, c) => sum + countChars(c.text), 0);
const titles = (chapters: Chapter[]) => chapters.map((c) => oneLine(c.title)).join("、");

await runCommand(async () => {
  const { files, mock, yes, chosen } = readOptions("npm run probe -- 稿子.txt", 1);
  const chapters = readChapters(files[0]!);
  console.log(`读到 ${chapters.length} 章，共 ${total(chapters)} 字：${titles(chapters)}`);

  const { skipped } = buildGapRequest(chapters);
  if (skipped.length > 0) console.log(`一次最多发 ${MAX_MANUSCRIPT_CHARS} 字，这次不包括：${titles(skipped)}`);

  const { provider, model } = mock ? { provider: mockProvider(), model: "mock" } : chooseService(chosen);
  if (mock) {
    console.log("下面是演示数据，不是 AI 读完稿子后的回答；只有测试稿 fixtures/潮汐钟.txt 能对上。");
  } else {
    const count = total(chapters.slice(skipped.length));
    await confirmSend(
      `这 ${count} 字正文会发给 ${provider.destination}，由模型 ${model} 阅读。调用 1 次，回答格式不对时再加 1 次，如果收费，由密钥的主人支付。`,
      yes,
    );
    console.log("正在读稿子，通常要等一会儿……");
  }
  console.log(`\n${formatProbe(chapters, await runProbe(chapters, provider))}`);
});
