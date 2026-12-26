import type { GapCandidate } from "../schema.ts";
import type { Provider } from "./complete.ts";

// 固定数据，内容对应 fixtures/潮汐钟.txt。最后两条是故意放的坏回答，用来确认它们会被拦下。
const GAPS: GapCandidate[] = [
  {
    type: "dropped",
    question: "她把信藏进钢琴后再没提过。她是忘了，还是不敢看？",
    quotes: [{ chapterId: "c1", text: "林岚把那封没有寄信人的信塞进钢琴底板的缝里" }],
  },
  {
    type: "mismatch",
    question: "阿照是左撇子，停电那晚却用右手写字。他在瞒谁？",
    quotes: [
      { chapterId: "c1", text: "他是左撇子" },
      { chapterId: "c2", text: "阿照右手握着铅笔" },
    ],
  },
  {
    type: "motive",
    question: "停了三年的钟，沈姨说走得准。林岚听见了，为什么不接话？",
    quotes: [{ chapterId: "c2", text: "“这钟，走得挺准。”她说。" }],
  },
  {
    type: "dropped",
    question: "那封信到底是谁寄来的？",
    quotes: [{ chapterId: "c1", text: "林岚后来把信烧掉了" }],
  },
  {
    type: "motive",
    question: "是不是应该让她在考试前打开信？",
    quotes: [{ chapterId: "c3", text: "她弹完一首曲子，手心全是汗" }],
  },
];

/** 返回固定数据，不联网、不花钱，用来开发、测试和演示 */
export function mockProvider(): Provider {
  return {
    destination: "本机（演示数据）",
    send: async () => ({ text: JSON.stringify({ items: GAPS }), model: "mock", inputTokens: 0, outputTokens: 0 }),
  };
}
