import { describe, expect, test } from "vitest";
import { AiError, type Provider } from "../src/ai/complete.ts";
import { mockProvider } from "../src/ai/mock.ts";
import { runAcceptance } from "../src/probe/accept.ts";

const letter = { type: "dropped", question: "她是忘了，还是不敢看那封信？", quotes: [{ chapterId: "c1", text: "那封没有寄信人的信塞进钢琴底板的缝里，合上了琴盖" }] };
const hand = { type: "mismatch", question: "阿照怎么换了右手？", quotes: [{ chapterId: "c2", text: "阿照右手握着铅笔" }] };
const replying = (items: unknown[]): Provider => ({
  destination: "测试",
  send: async () => ({ text: JSON.stringify({ items }), model: "m", inputTokens: 1, outputTokens: 1 }),
});

describe("M0 验收：连跑几次，数找到几个埋好的空白", () => {
  test("演示数据三个空白都能找到", async () => {
    const { passed, runs } = await runAcceptance(mockProvider(), 2);
    expect(passed).toBe(true);
    expect(runs.map((r) => r.found)).toEqual([["信", "右手", "钟"], ["信", "右手", "钟"]]);
  });

  test("找到两个算通过，引用不必和答案一字不差，有重合就行", async () => {
    const { passed, runs } = await runAcceptance(replying([letter, hand]), 1);
    expect(runs[0]!.found).toEqual(["信", "右手"]);
    expect(passed).toBe(true);
  });

  test("只找到一个不通过", async () => {
    expect((await runAcceptance(replying([letter]), 1)).passed).toBe(false);
  });

  test("引用了同一处，但问的是别的事，不算找到", async () => {
    const { runs } = await runAcceptance(replying([{ ...hand, type: "motive", question: "阿照在抄什么？" }]), 1);
    expect(runs[0]!.found).toEqual([]);
  });

  test("有一次报错就不通过，其余几次照常记录", async () => {
    let n = 0;
    const flaky: Provider = {
      destination: "测试",
      send: async (r) => {
        if (n++ === 0) throw new AiError("连不上");
        return mockProvider().send(r);
      },
    };
    const { passed, runs } = await runAcceptance(flaky, 3);
    expect(passed).toBe(false);
    expect(runs.filter((r) => r.error)).toHaveLength(1);
    expect(runs.filter((r) => r.found.length === 3)).toHaveLength(2);
  });
});
