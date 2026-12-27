import { describe, expect, test } from "vitest";
import { checkPush } from "../src/push.ts";

const given = ["她是忘了，还是不敢看？", "她怕弟弟说出“回来”两个字。", "林岚把那封信塞进钢琴"];
const reason = (text: string, before: string[] = []) => checkPush(text, given, before);

describe("提示筛选", () => {
  test.each(["她最怕谁先看到这封信？", "这一场里，谁都不许说真话。", "如果先知道真相的是弟弟呢？", "字".repeat(40)])("合格：%s", (text) =>
    expect(reason(text)).toBeNull(),
  );
  test("空的、超过 40 字、分成几行的不要", () => {
    expect(reason("  ")).toContain("空");
    expect(reason("字".repeat(41))).toContain("40");
    expect(reason("她怕谁？\n她等谁？")).toContain("一句");
  });
  test.each(["让她说“我早就看过了。”", "弟弟问：「信呢？」", '她只说 "没有"。', "他喊『别走』"])("夹带对白的不要：%s", (text) =>
    expect(reason(text)).toContain("对白"),
  );
  test("引号里是作者自己写过的字，不算对白", () => {
    expect(reason("弟弟说“回来”的时候，是在对谁说？")).toBeNull();
    expect(reason("“不敢看”和“忘了”，哪个她更不愿承认？")).toBeNull();
  });
  test("和给过的提示差不多的不要", () => {
    expect(reason("她最怕谁先看到那封信？", ["她最怕谁先看到这封信？"])).toContain("给过");
  });
});
