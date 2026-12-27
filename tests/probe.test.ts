import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import type { Provider } from "../src/ai/complete.ts";
import { mockProvider } from "../src/ai/mock.ts";
import { formatProbe } from "../src/probe/probe.ts";
import { findQuestions } from "../src/questions.ts";
import { decodeText, splitChapters } from "../src/text.ts";

const chapters = splitChapters(decodeText(readFileSync(new URL("../fixtures/潮汐钟.txt", import.meta.url))), "潮汐钟");
const replying = (items: unknown[]): Provider => ({
  destination: "测试",
  send: async () => ({ text: JSON.stringify({ items }), model: "m", inputTokens: 1, outputTokens: 1 }),
});

describe("探针", () => {
  test("用演示数据跑测试稿：三个好问题留下，坏的被拦下", async () => {
    const result = await findQuestions(chapters, mockProvider());
    expect(result.questions).toHaveLength(3);
    expect(result.dropped.toSorted()).toEqual(["advice", "quote"]);
  });

  test("打印问题、出处和丢弃的原因，但不打印被丢弃的内容", async () => {
    const output = formatProbe(chapters, await findQuestions(chapters, mockProvider()));
    expect(output).toContain("她把信藏进钢琴后再没提过。她是忘了，还是不敢看？");
    expect(output).toContain("出处：第一章 信「林岚把那封没有寄信人的信塞进钢琴底板的缝里");
    expect(output).toContain("引用在稿子里找不到 1 个");
    expect(output).toContain("带指导语气 1 个");
    expect(output).not.toContain("烧掉");
    expect(output).not.toContain("是不是应该");
  });

  test("一个合格的都没有时不硬凑", async () => {
    const output = formatProbe(chapters, await findQuestions(chapters, replying([])));
    expect(output).toContain("这一章暂时没找到好问题。换一章试试，或者写下你自己的问题。");
  });

  test("一个问题超长，不连累同一批里的好问题", async () => {
    const quotes = [{ chapterId: "c1", text: "他是左撇子" }];
    const { questions, dropped } = await findQuestions(
      chapters,
      replying([
        { type: "motive", question: `${"长".repeat(80)}？`, quotes },
        { type: "mismatch", question: "他那晚为什么换了右手？", quotes },
      ]),
    );
    expect(questions).toHaveLength(1);
    expect(dropped).toEqual(["form"]);
  });

  test("输出里不留控制字符，跨段的引用显示成一行", async () => {
    const odd = [{ id: "c1", title: "一\u001b[31m", text: "她走了。\n　　\u001b[2J他没有追。" }];
    const item = { type: "motive", question: "他为什么\u0007不追？", quotes: [{ chapterId: "c1", text: odd[0]!.text }] };
    const output = formatProbe(odd, await findQuestions(odd, replying([item])));
    expect(output).toContain("她走了。");
    expect(output).not.toMatch(/[\u0000-\u0009\u000b-\u001f\u007f]/);
    expect(output.split("\n").filter((l) => l.includes("出处"))).toHaveLength(1);
  });
});
