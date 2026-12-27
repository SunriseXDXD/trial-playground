import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { countChars, decodeText, fingerprint, isChapterTitle, joinChapters, lastSentence, nextTitle, splitChapters } from "../src/text.ts";

const fixture = readFileSync(new URL("../fixtures/潮汐钟.txt", import.meta.url));

describe("解码", () => {
  test("UTF-8 原样读出", () => {
    expect(decodeText(new TextEncoder().encode("林岚的信"))).toBe("林岚的信");
  });

  test("UTF-8 失败时按 GB18030 读，旧稿不乱码", () => {
    // “第一章 信”的 GBK 编码
    const gbk = Uint8Array.from([0xb5, 0xda, 0xd2, 0xbb, 0xd5, 0xc2, 0x20, 0xd0, 0xc5]);
    expect(decodeText(gbk)).toBe("第一章 信");
  });

  test("记事本存成的 Unicode（UTF-16）也能读", () => {
    const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("第一章 信", "utf16le")]);
    expect(decodeText(utf16)).toBe("第一章 信");
  });

  test("开头的 BOM 不留在正文里", () => {
    expect(decodeText(Uint8Array.from([0xef, 0xbb, 0xbf, 0x61]))).toBe("a");
  });
});

describe("章节标题", () => {
  test.each(["第一章 信", "第12章", "第三回　风雪", "　　第二章台风", "序章", "番外 弟弟", "第二节：码头", "Chapter 3"])(
    "认得「%s」",
    (line) => expect(isChapterTitle(line)).toBe(true),
  );

  test.each(["第二节课她睡着了", "第一章写完了，她合上本子。", "她翻到第三章", "", "第一天"])(
    "不误认「%s」",
    (line) => expect(isChapterTitle(line)).toBe(false),
  );
});

describe("分章", () => {
  test("测试稿分成三章，编号按顺序", () => {
    const chapters = splitChapters(decodeText(fixture), "潮汐钟");
    expect(chapters.map((c) => [c.id, c.title])).toEqual([
      ["c1", "第一章 信"],
      ["c2", "第二章 台风"],
      ["c3", "第三章 考试"],
    ]);
    expect(chapters[0]!.text).toContain("他是左撇子");
    expect(chapters[0]!.text).not.toContain("台风来的前一夜");
  });

  test("一个标题都没有时，整篇算一章，用文件名作标题", () => {
    expect(splitChapters("她推开门。\n没有人。", "稿子")).toEqual([
      { id: "c1", title: "稿子", text: "她推开门。\n没有人。" },
    ]);
  });

  test("第一个标题之前的文字不丢", () => {
    const chapters = splitChapters("写在前面的话\n第一章 信\n正文", "稿子");
    expect(chapters.map((c) => [c.title, c.text])).toEqual([["开头", "写在前面的话"], ["第一章 信", "正文"]]);
  });

  test("目录里只有标题、没有正文的行不算一章", () => {
    const chapters = splitChapters("第一章 信\n第二章 台风\n\n第一章 信\n正文一\n第二章 台风\n正文二", "稿子");
    expect(chapters.map((c) => c.text)).toEqual(["正文一", "正文二"]);
  });

  test("Windows 换行也能分章", () => {
    expect(splitChapters("第一章 信\r\n正文\r\n第二章 台风\r\n正文二", "稿子")).toHaveLength(2);
  });

  test("空稿子得到空列表", () => {
    expect(splitChapters(" \n　\n", "稿子")).toEqual([]);
  });
});

test("字数不算空白", () => {
  expect(countChars("　　她 走了。\n")).toBe(4);
});

describe("上次写到的那一句", () => {
  test.each([
    ["　　海面很平。他数着灯，数到第七盏时风停了。\n", "他数着灯，数到第七盏时风停了。"],
    ["　　“谁的信？”他问。\n　　“广告。”", "“广告。”"],
    ["　　她站在门口没有动。走。", "她站在门口没有动。走。"],
    ["　　写到一半，还没有句号", "写到一半，还没有句号"],
    ["　　她说：“你先走。我随后就来。”\n\n　　", "她说：“你先走。我随后就来。”"],
    [" \n　　\n", ""],
  ])("%j", (text, expected) => expect(lastSentence(text)).toBe(expected));

  test("太长的只留结尾", () => {
    const sentence = lastSentence(`　　${"走，".repeat(60)}停了。`);
    expect(sentence).toMatch(/^……/);
    expect(sentence).toMatch(/停了。$/);
    expect(sentence.length).toBeLessThanOrEqual(50);
  });
});

describe("并到上一章", () => {
  const [a, b] = [{ id: "c1", title: "一", text: "甲。\n" }, { id: "c2", title: "二", text: "　　乙。" }];
  test("章名留作一行正文", () => expect(joinChapters(a, b)).toEqual({ id: "c1", title: "一", text: "甲。\n\n二\n　　乙。" }));
  test("「新的一章」是工具先填上的，作者没起名，就不写进正文", () =>
    expect(joinChapters(a, { ...b, title: "新的一章" }).text).toBe("甲。\n\n　　乙。"));
  test("空的一章不留空行", () => {
    expect(joinChapters({ ...a, text: "" }, b).text).toBe("二\n　　乙。");
    expect(joinChapters(a, { ...b, title: "", text: "" }).text).toBe("甲。");
  });
});

describe("下一章叫什么", () => {
  test.each([
    ["第一章 信", "第二章"],
    ["第九章", "第十章"],
    ["第十九回 夜宴", "第二十回"],
    ["第九十九章", "第一百章"],
    ["第一百零九章", "第一百一十章"],
    ["第一千零九十九章", "第一千一百章"],
    ["第二〇章", "第二一章"],
    ["第12章 雾", "第13章"],
    ["第 3 章", "新的一章"],
    ["Chapter 9", "Chapter 10"],
    ["尾声", "新的一章"],
    ["", "新的一章"],
  ])("%s 之后是 %s", (last, next) => expect(nextTitle(last)).toBe(next));
});

test("内容的指纹：一样的才一样", () => {
  const chapter = { title: "一", text: "甲。" };
  expect(fingerprint(chapter)).toBe(fingerprint({ ...chapter }));
  expect(fingerprint({ title: "一甲", text: "。" })).not.toBe(fingerprint(chapter));
  expect(fingerprint({ title: "一", text: "乙。" })).not.toBe(fingerprint(chapter));
});
