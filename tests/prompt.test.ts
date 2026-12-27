import { describe, expect, test } from "vitest";
import { buildDraftRequest, buildGapRequest, buildInterviewRequest, buildPushRequest } from "../src/ai/prompts.ts";
import type { Chapter } from "../src/text.ts";

const chapter = (n: number, text: string): Chapter => ({ id: `c${n}`, title: `第${n}章`, text });

describe("找问题的提示词", () => {
  test("最后一章是当前章，前面的是相关章节，都带编号", () => {
    const { user } = buildGapRequest([chapter(1, "正文甲"), chapter(2, "正文乙"), chapter(3, "正文丙")]);
    const [, current, related] = user.match(/<current>([\s\S]*)<\/current>\s*<related>([\s\S]*)<\/related>/)!;
    expect(current).toBe('<chapter id="c3" title="第3章">\n正文丙\n</chapter>');
    expect(related!.indexOf("正文甲")).toBeLessThan(related!.indexOf("正文乙"));
    expect(related).not.toContain("正文丙");
  });

  test("占位符全部填上，没有故事资料时留空", () => {
    const { user } = buildGapRequest([chapter(1, "正文")]);
    expect(user).not.toContain("{{");
    expect(user).toContain("<story></story>");
    expect(buildGapRequest([chapter(1, "正文")], [], undefined, "人物：阿照").user).toContain("<story>人物：阿照</story>");
  });

  test("稿子里出现 $& 或 {{…}} 时原样保留", () => {
    const odd = "她写下 $& 和 {{composedStory}} 与 {{relatedChaptersText}}。";
    expect(buildGapRequest([chapter(1, odd)]).user).toContain(odd);
  });

  test("问过的问题列进去", () => {
    expect(buildGapRequest([chapter(1, "正文")], ["她在等谁？"]).user).toContain("她在等谁？");
  });

  test("合计超过 3 万字时，先去掉离当前章最远的章节，并说明去掉了哪些", () => {
    const long = (n: number) => chapter(n, "字".repeat(14_000));
    const { user, skipped } = buildGapRequest([long(1), long(2), long(3)]);
    expect(skipped.map((c) => c.id)).toEqual(["c1"]);
    expect(user).not.toContain('id="c1"');
    expect(user).toContain('id="c2"');
  });

  test("当前章自己就超过 3 万字时报错，不偷偷截断", () => {
    expect(() => buildGapRequest([chapter(1, "字".repeat(30_001))])).toThrow(/30001 字/);
  });
});

describe("请 AI 写的提示词", () => {
  const quote = { chapterId: "c1", text: "正文甲", start: 0, end: 3 };
  const said = (answer: string | null) => ({ id: "q1", text: "她先告诉谁？", quote, answer, left: answer === null });
  const order = { wish: "写她回家", length: 1500, rounds: [[said("弟弟"), said(null)]] };
  const two = [chapter(1, "正文甲"), chapter(2, "正文乙")];

  test("提问时写明接在哪里、多长、要求和答过的；第一轮只能问", () => {
    const { task, user } = buildInterviewRequest(two, order, false);
    expect(task).toBe("interview");
    for (const part of ["接在「第2章」现在的结尾后面", "1500 字", "写她回家", "她先告诉谁？", "作者答：弟弟", "作者答：你来定", "看看还有没有拿不准的"]) expect(user).toContain(part);
    expect(user).not.toContain("{{");
    expect(buildInterviewRequest(two, { ...order, rounds: [] }, false).user).toContain("这是第一轮");
    expect(buildInterviewRequest(two, order, true).user).toContain("不用再问了");
  });

  test("写稿时照要点，并带上答过的；空的一章说明是开头", () => {
    const { task, user } = buildDraftRequest([chapter(1, "正文甲"), chapter(2, "　　")], { ...order, wish: "", points: [{ text: "她先告诉弟弟", by: "author" }, { text: "停在门口", by: "ai" }] });
    expect(task).toBe("draft");
    for (const part of ["1. 她先告诉弟弟\n2. 停在门口", "作者答：弟弟", "写「第2章」的开头", "（没有写）", "正文甲"]) expect(user).toContain(part);
    expect(user).not.toContain("{{");
  });

  test("写作风格接在系统提示词的规则后面，原样保留；没填就和原来一样", () => {
    const style = "短句。对白不加引号，$& 和 {{style}} 照抄。";
    const points = [{ text: "停在门口", by: "ai" as const }];
    const builds = [
      (style?: string) => buildInterviewRequest(two, order, false, undefined, "", style),
      (style?: string) => buildDraftRequest(two, { ...order, points }, undefined, "", style),
    ];
    for (const build of builds) {
      const plain = build();
      expect(plain.system).toContain("必须遵守");
      expect(build(" \n").system).toBe(plain.system);
      const { system, user } = build(style);
      expect(system.startsWith(plain.system)).toBe(true);
      expect(system).toContain(`<style>\n${style}\n</style>`);
      expect(user).toBe(plain.user);
    }
  });
});

describe("推一把的提示词", () => {
  const question = {
    question: "她是忘了，还是不敢看？",
    answer: "她怕弟弟先看到。",
    quotes: [{ chapterId: "c1", text: "林岚把那封信塞进钢琴", start: 0, end: 10 }],
    pushes: [{ kind: "ask" as const, text: "弟弟要是问起呢？", at: "" }],
  };
  test("写明推的方式、作者的答案、原文和给过的提示", () => {
    const { task, user } = buildPushRequest(question, "limit");
    expect(task).toBe("push");
    for (const part of ["「加限制」", question.question, question.answer, "林岚把那封信塞进钢琴", "弟弟要是问起呢？"]) expect(user).toContain(part);
    expect(user).not.toContain("{{");
  });
  test("作者自己的问题没有出处，也没给过提示", () => {
    expect(buildPushRequest({ ...question, quotes: [], pushes: [] }, "whatif").user).toMatch(/（还没有）[\s\S]*（没有）/);
  });
});
