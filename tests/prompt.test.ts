import { describe, expect, test } from "vitest";
import { buildGapRequest } from "../src/ai/prompts.ts";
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

  test("占位符全部填上，故事资料留空", () => {
    const { user } = buildGapRequest([chapter(1, "正文")]);
    expect(user).not.toContain("{{");
    expect(user).toContain("<story></story>");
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
