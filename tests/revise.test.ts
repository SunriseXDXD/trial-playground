import { describe, expect, test } from "vitest";
import { addedChars, diffChars } from "../src/diff.ts";
import { checkRevisions, type Edit, replaceIn } from "../src/revise.ts";
import { findNames } from "../src/story.ts";

const chapter = { id: "c1", title: "第一章", text: "　　阿照坐着。他是左撇子，字往一边倒。\n　　“谁的信？”阿照问。" };
const pending = [{ id: "r1", added: 3 }];
const check = (item: { original: string; revised: string | null; change?: number; reason?: string }) =>
  checkRevisions([{ change: 1, reason: "还写着左撇子", ...item }], chapter, 0, pending);

describe("比较两句话", () => {
  test("标出换掉的字", () => {
    expect(diffChars("他是左撇子。", "他是右撇子。")).toEqual([
      { kind: "same", text: "他是" },
      { kind: "removed", text: "左" },
      { kind: "added", text: "右" },
      { kind: "same", text: "撇子。" },
    ]);
  });
  test("加了多少字，不算标点", () => {
    expect(addedChars("她弹琴。", "她弹琴，手抖。")).toBe(2);
    expect(addedChars("她弹琴。", "她。")).toBe(0);
  });
});

describe("核对 AI 给的改法", () => {
  test("只换几个字的改法可以给作者看", () => {
    expect(check({ original: "他是左撇子，字往一边倒。", revised: "他是右撇子，字往一边倒。" })).toMatchObject([
      { correctionId: "r1", chapterId: "c1", start: 7, original: "他是左撇子，字往一边倒。", suggestion: "他是右撇子，字往一边倒。", status: "open" },
    ]);
  });

  test("加了太多字，就不显示改法，只指出位置", () => {
    const long = "他是右撇子，小时候被父亲打过手心，从那以后写字就再也没有直过，总是往一边倒。";
    expect(check({ original: "他是左撇子，字往一边倒。", revised: long })).toMatchObject([{ suggestion: null, reason: "还写着左撇子" }]);
  });

  test("原句对不上、没有改动、编号不对的，都丢掉", () => {
    expect(check({ original: "他是个左撇子。", revised: "他是个右撇子。" })).toEqual([]);
    expect(check({ original: "他是左撇子，字往一边倒。", revised: "他是左撇子，字往一边倒。" })).toEqual([]);
    expect(check({ original: "他是左撇子，字往一边倒。", revised: null, change: 2 })).toEqual([]);
  });

  test("AI 把引号写成别的样子时，换回作者的写法", () => {
    const [edit] = check({ original: '"谁的信？"阿照问。', revised: '"谁的信？"阿昭问。' });
    expect(edit!.suggestion).toBe("“谁的信？”阿昭问。");
  });
});

test("改名：找出每一处旧名字，不碰别人的名字", () => {
  const text = "林站着。林岚说：“林，走吧。”阿林没动。";
  expect(findNames(text, ["林"], ["林岚", "阿林", "林木"])).toEqual([0, 9]);
  expect(findNames("林木走了，林来了。", ["林"], ["林木"])).toEqual([5]);
});

describe("采用一处之后，同一章其他几处跟着挪", () => {
  const at = (id: string, start: number, current: string, suggestion: string | null = null, correctionId = id): Edit => ({
    id, correctionId, chapterId: "c1", start, original: current, current, suggestion, reason: "", status: "open",
  });
  const text = "阿照坐着。他是左撇子。";

  test("后面的往后挪，前面的不动", () => {
    const { text: after, edits, lost } = replaceIn(text, [at("a", 0, "阿照坐着。"), at("b", 5, "他是左撇子。")], "a", "阿照安静地坐着。");
    expect(after).toBe("阿照安静地坐着。他是左撇子。");
    expect(edits.map((e) => after.slice(e.start, e.start + e.current.length))).toEqual(["阿照安静地坐着。", "他是左撇子。"]);
    expect(lost).toEqual([]);
  });

  test("句子里先改了名字，这一句的改法也用新名字", () => {
    const name = at("n", 0, "阿照", "阿昭");
    const line = at("s", 0, "阿照坐着。", "阿照站着。");
    const { edits } = replaceIn(text, [name, line], "n", "阿昭");
    expect(edits[1]).toMatchObject({ original: "阿昭坐着。", current: "阿昭坐着。", suggestion: "阿昭站着。" });
  });

  test("整句已经改掉时，句子里没处理的那几处作废，并说明要重新查", () => {
    const { edits, lost } = replaceIn(text, [at("s", 0, "阿照坐着。", "她站着。"), at("n", 0, "阿照", "阿昭", "r9")], "s", "她站着。");
    expect(edits.map((e) => e.id)).toEqual(["s"]);
    expect(lost).toEqual(["r9"]);
  });
});
