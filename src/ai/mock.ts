import type { AskCandidate, GapCandidate, IdeaCandidate, ImpactItem, MergeAnswer, ReadAnswer, Revision } from "../schema.ts";
import type { AiRequest, Provider } from "./complete.ts";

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

// 后两条是故意放的坏回答：一条原文是编的，一条夹带对白
const IDEAS: IdeaCandidate[] = [
  { text: "阿照先从琴底找到了信，装作没看见。林岚发现缝里空了，开始猜是谁拿的。", quote: { chapterId: "c1", text: "林岚把那封没有寄信人的信塞进钢琴底板的缝里" } },
  { text: "沈姨来还蜡烛，趁没人把停着的钟拨了一格。阿照看见了，没有说。", quote: { chapterId: "c2", text: "“这钟，走得挺准。”她说。" } },
  { text: "阿照照着船票背面的数字去了码头，等到一艘不该来的船。", quote: { chapterId: "c2", text: "在船票背面抄下一串数字" } },
  { text: "信烧剩的一角被风吹到了邻居院里。", quote: { chapterId: "c1", text: "林岚后来把信烧掉了" } },
  { text: "考官说“我认得你父亲”，留下林岚单独谈话。", quote: { chapterId: "c3", text: "她弹完一首曲子，手心全是汗" } },
];

// 最后一个是故意放的坏问题：原文是编的
const ASKS: AskCandidate[] = [
  { text: "林岚到家时，那封信还在琴底吗？", quote: { chapterId: "c1", text: "林岚把那封没有寄信人的信塞进钢琴底板的缝里" } },
  { text: "这一段停在她发现信的事之前，还是之后？", quote: { chapterId: "c1", text: "墙上的潮汐钟停在四点十分" } },
  { text: "信烧掉以后，灰倒在了哪里？", quote: { chapterId: "c1", text: "林岚后来把信烧掉了" } },
];
/** 第一轮提问，之后列要点。作者说由 AI 定的，标明是 AI 定的 */
const interview = (prompt: string) =>
  prompt.includes("这是第一轮")
    ? { questions: ASKS, points: [] }
    : {
        questions: [],
        points: [
          { text: "林岚回到家，先去摸钢琴底板的缝。", by: "author" },
          { text: "停在她发现缝里是空的那一刻。", by: /作者答：你来定|不用再问了/.test(prompt) ? "ai" : "author" },
        ],
      };
const DRAFT = { paragraphs: ["门没有锁。林岚把蛏子放进水盆，没有开灯。", "她蹲下去，手伸到钢琴底下，沿着那条缝摸过去。", "缝里是空的。"] };

const person = (name: string, aliases: string[], stateAtEnd: string, ...facts: [string, string, string][]) => ({
  name,
  aliases,
  facts: facts.map(([attr, value, quote]) => ({ attr, value, quote })),
  stateAtEnd,
});
// 按章名找。第二章最后一条伏笔的原文是编的，用来确认它会被拦下
const CHAPTERS: Record<string, ReadAnswer> = {
  "第一章 信": {
    summary: { happened: "林岚收到一封没有寄信人的信，把它藏进钢琴，对弟弟说是广告。", changed: "姐弟之间有了一件没说开的事。" },
    characters: [
      person("林岚", [], "瞒下了信", ["对阿照", "说信是广告", "“广告。”林岚说。"]),
      person("阿照", ["弟弟"], "在门槛上写作业", ["惯用手", "左撇子", "他是左撇子"], ["亲属", "林岚的弟弟", "弟弟阿照坐在门槛上"]),
      person("父亲", [], "三年前出海", ["下落", "出海三年", "父亲出海那天它就停了，三年了"]),
    ],
    threads: [
      { desc: "没有寄信人的信", action: "planted", quote: "林岚把那封没有寄信人的信塞进钢琴底板的缝里" },
      { desc: "停在四点十分的潮汐钟", action: "planted", quote: "墙上的潮汐钟停在四点十分" },
    ],
  },
  "第二章 台风": {
    summary: { happened: "停电的夜里，阿照在船票背面抄下一串数字藏进袜子；沈姨来借蜡烛，说钟走得准。", changed: "阿照也有了自己的秘密，林岚没有接沈姨的话。" },
    characters: [
      person("阿照", [], "把船票藏进了袜子", ["惯用手", "右手握笔", "阿照右手握着铅笔"]),
      person("沈姨", [], "借走了蜡烛", ["对钟", "说它走得准", "“这钟，走得挺准。”她说。"]),
      person("林岚", [], "没有接沈姨的话"),
    ],
    threads: [
      { desc: "船票背面的数字", action: "planted", quote: "在船票背面抄下一串数字" },
      { desc: "沈姨说停着的钟走得准", action: "mentioned", quote: "“这钟，走得挺准。”她说。" },
      { desc: "蜡烛下的影子", action: "planted", quote: "蜡烛照出了第三个人的影子" },
    ],
  },
  "第三章 考试": {
    summary: { happened: "林岚去县城考钢琴，说家里的琴很久没调了，考完买了阿照爱吃的蛏子。", changed: "考试结束，结果还不知道。" },
    characters: [
      person("林岚", [], "考完试，在码头", ["练琴", "十一年", "考官问她练了几年琴，她说十一年。"]),
      person("阿照", [], "在家", ["爱吃", "蛏子", "想着阿照爱吃"]),
    ],
    threads: [{ desc: "很久没调的琴", action: "planted", quote: "“家里的琴多久没调了？”" }],
  },
};

const titleIn = (prompt: string) => prompt.match(/<chapter id="[^"]*" title="([^"]*)">/)?.[1] ?? "";

/** 影响检查。每章最后一条的原文是编的，用来确认它会被拦下 */
const IMPACTS: Record<string, ImpactItem[]> = {
  "第二章 台风": [
    { type: "conflict", quote: "阿照右手握着铅笔", note: "前面改过以后，他用哪只手可能对不上" },
    { type: "broken_thread", quote: "他把信翻出来又看了一遍", note: "信已经不在那里了" },
  ],
  "第三章 考试": [
    { type: "broken_thread", quote: "“家里的琴多久没调了？”", note: "问到了琴，而琴里的东西已经改了" },
    { type: "needs_setup", quote: "她从琴箱里取出那封信", note: "前面没有交代信在琴箱里" },
  ],
};

function read(prompt: string): ReadAnswer {
  const title = titleIn(prompt);
  return CHAPTERS[title] ?? { summary: { happened: "", changed: "" }, characters: [], threads: [] };
}

/** 同名的人归到一起；说到钟的伏笔是同一条 */
function merge(prompt: string): MergeAnswer {
  const items = [...prompt.matchAll(/^(c\d+#[ct]\d+) (?:人物|伏笔)：([^\s（]+)/gm)].map(([, ref, name]) => ({ ref: ref!, name: name! }));
  const group = (kind: string, keyOf: (name: string) => string) =>
    [...Map.groupBy(items.filter(({ ref }) => ref.includes(`#${kind}`)), ({ name }) => keyOf(name)).values()].map((all) => ({
      name: all[0]!.name,
      refs: all.map(({ ref }) => ref),
    }));
  return {
    characters: group("c", (name) => name),
    threads: group("t", (desc) => (desc.includes("钟") ? "钟" : desc)).map(({ name, refs }) => ({ desc: name, refs })),
  };
}

/** 演示用的改法：句子里有原来的说法，就换成新的说法 */
function revise(prompt: string): Revision[] {
  const sentences = prompt.split(/<chapter[^>]*>/).at(-1)!.match(/[^。！？\n]+[。！？]?/g) ?? [];
  return [...prompt.matchAll(/^(\d+)\. .*从「(.+?)」改成「(.+?)」/gm)].flatMap(([, number, was, to]) =>
    sentences
      .filter((sentence) => sentence.includes(was!))
      .map((sentence) => ({
        change: Number(number),
        original: sentence.trim(),
        revised: sentence.trim().replaceAll(was!, () => to!),
        reason: `这里还写着“${was}”`,
      })),
  );
}

/** 演示用的提示，每种推法一句 */
const PUSHES = { 追问: "她最怕谁先看到这封信？", 加限制: "这一场里，谁都不许说真话。", 换条件: "如果先知道真相的是弟弟呢？" };
const push = (prompt: string) => ({ text: PUSHES[prompt.match(/推的方式是「(.+?)」/)![1] as keyof typeof PUSHES] });

function answer({ task, user }: AiRequest): object {
  if (task === "read") return read(user);
  if (task === "merge") return merge(user);
  if (task === "push") return push(user);
  if (task === "ideas") return { items: IDEAS };
  if (task === "interview") return interview(user);
  if (task === "draft") return DRAFT;
  if (task === "impact") return { items: IMPACTS[titleIn(user)] ?? [] };
  return { items: task === "revise" ? revise(user) : GAPS };
}

/** 返回固定数据，不联网、不花钱，用来开发、测试和演示 */
export function mockProvider(): Provider {
  return {
    destination: "本机（演示数据）",
    send: async (request) => ({ text: JSON.stringify(answer(request)), model: "mock", inputTokens: 0, outputTokens: 0 }),
  };
}
