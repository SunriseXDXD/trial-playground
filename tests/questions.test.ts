import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { pickQuestions } from "../src/questions.ts";
import type { GapCandidate } from "../src/schema.ts";
import type { Character } from "../src/story.ts";
import { decodeText, splitChapters } from "../src/text.ts";

const chapters = splitChapters(decodeText(readFileSync(new URL("../fixtures/潮汐钟.txt", import.meta.url))), "潮汐钟");

const letter: GapCandidate = {
  type: "dropped",
  question: "她把信藏进钢琴后再没提过。她是忘了，还是不敢看？",
  quotes: [{ chapterId: "c1", text: "林岚把那封没有寄信人的信塞进钢琴底板的缝里" }],
};
const hand: GapCandidate = {
  type: "mismatch",
  question: "阿照明明是左撇子，那晚为什么换了右手？",
  quotes: [
    { chapterId: "c1", text: "他是左撇子" },
    { chapterId: "c2", text: "阿照右手握着铅笔" },
  ],
};
const clock: GapCandidate = {
  type: "motive",
  question: "钟停了三年，沈姨说走得准，林岚为什么不纠正？",
  quotes: [{ chapterId: "c2", text: "“这钟，走得挺准。”她说。" }],
};
const ticket: GapCandidate = {
  type: "mismatch",
  question: "阿照抄在船票背面的数字，是想让谁找到，还是怕谁找到？",
  quotes: [{ chapterId: "c2", text: "在船票背面抄下一串数字" }],
};

const reasonsFor = (candidate: GapCandidate, asked: string[] = []) => pickQuestions([candidate], chapters, asked).dropped;

describe("问题筛选", () => {
  test("好问题全部留下，并带上引用在原文里的位置", () => {
    const { questions, dropped } = pickQuestions([letter, hand, clock], chapters);
    expect(questions.map((q) => q.question)).toEqual([letter.question, hand.question, clock.question]);
    expect(dropped).toEqual([]);
    for (const quote of questions.flatMap((q) => q.quotes)) {
      const chapter = chapters.find((c) => c.id === quote.chapterId)!;
      expect(chapter.text.slice(quote.start, quote.end)).toBe(quote.text);
    }
  });

  test("编造的引用：整个问题丢弃", () => {
    expect(reasonsFor({ ...letter, quotes: [{ chapterId: "c1", text: "林岚把信烧掉了" }] })).toEqual(["quote"]);
  });

  test("两处引用只要有一处对不上，也丢弃", () => {
    expect(reasonsFor({ ...hand, quotes: [hand.quotes[0]!, { chapterId: "c2", text: "阿照左手握着铅笔" }] })).toEqual(["quote"]);
  });

  test("原文在别的章节里，章节编号写错也丢弃", () => {
    expect(reasonsFor({ ...letter, quotes: [{ ...letter.quotes[0]!, chapterId: "c3" }] })).toEqual(["quote"]);
    expect(reasonsFor({ ...letter, quotes: [{ ...letter.quotes[0]!, chapterId: "c99" }] })).toEqual(["quote"]);
  });

  test("没有引用、引用太短或太长都丢弃", () => {
    expect(reasonsFor({ ...letter, quotes: [] })).toEqual(["quote"]);
    expect(reasonsFor({ ...letter, quotes: [{ chapterId: "c1", text: "林岚" }] })).toEqual(["quote"]);
    expect(reasonsFor({ ...letter, quotes: [{ chapterId: "c1", text: chapters[0]!.text.slice(0, 120) }] })).toEqual(["quote"]);
  });

  test("不是问句，或者超过 60 字，丢弃", () => {
    expect(reasonsFor({ ...letter, question: "她把信藏进了钢琴。" })).toEqual(["form"]);
    expect(reasonsFor({ ...letter, question: `${"她".repeat(60)}？` })).toEqual(["form"]);
    expect(reasonsFor({ ...letter, question: `${"她".repeat(59)}？` })).toEqual([]);
  });

  test.each(["是不是应该让她打开信？", "建议让弟弟先发现，好吗？", "不如让沈姨说出来？", "可以让她打开信吗？"])(
    "带指导语气的丢弃：%s",
    (question) => expect(reasonsFor({ ...letter, question })).toEqual(["advice"]),
  );

  test("问过的不再问，换几个字也算问过", () => {
    expect(reasonsFor(letter, [letter.question])).toEqual(["repeat"]);
    expect(reasonsFor(letter, ["林岚把信藏进钢琴后没再提过。她是忘了，还是不敢看？"])).toEqual(["repeat"]);
    expect(reasonsFor(hand, [letter.question])).toEqual([]);
  });

  test("同一批里重复的只留一个", () => {
    const { questions, dropped } = pickQuestions([letter, { ...letter, question: "林岚把信藏进钢琴后再没提过。她是忘了还是不敢看？" }], chapters);
    expect(questions).toHaveLength(1);
    expect(dropped).toEqual(["repeat"]);
  });

  test("最多三个，优先类型不同的", () => {
    const { questions, dropped } = pickQuestions([hand, ticket, letter, clock], chapters);
    expect(questions.map((q) => q.type)).toEqual(["mismatch", "dropped", "motive"]);
    expect(questions[0]!.question).toBe(hand.question);
    expect(dropped).toEqual([]);
  });

  test("类型都一样时，优先问不同的人。有了故事资料才知道问的是谁", () => {
    const person = (name: string, ...aliases: string[]): Character => ({ key: name, name, aliases, former: [], facts: [], last: null, mine: false });
    const brother: GapCandidate = { ...ticket, question: "弟弟抄下的数字，是想让谁看见？" };
    const brotherAgain: GapCandidate = { type: "mismatch", question: "弟弟那天为什么没有去送她？", quotes: [{ chapterId: "c3", text: "走出考场时雨停了" }] };
    const sister: GapCandidate = { type: "mismatch", question: "林岚把信塞进去的时候，在怕谁看见？", quotes: letter.quotes };
    const all = [hand, brother, brotherAgain, sister];
    const chosen = (people?: Character[]) => pickQuestions(all, chapters, [], people).questions.map((q) => q.question);
    expect(chosen([person("阿照", "弟弟"), person("林岚")])).toEqual([hand.question, sister.question, brother.question]);
    expect(chosen()).toEqual([hand.question, brother.question, brotherAgain.question]);
  });

  test("类型都一样时，优先出处不同的", () => {
    const samePlace = { ...hand, question: "那天夜里写字的，真的是阿照本人吗？" };
    const elsewhere: GapCandidate = {
      type: "mismatch",
      question: "雨停了她还不回家，是在躲谁？",
      quotes: [{ chapterId: "c3", text: "走出考场时雨停了" }],
    };
    const { questions } = pickQuestions([hand, samePlace, ticket, elsewhere], chapters);
    expect(questions.map((q) => q.question)).toEqual([hand.question, ticket.question, elsewhere.question]);
  });
});
