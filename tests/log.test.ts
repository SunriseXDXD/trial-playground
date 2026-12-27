import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { mockProvider } from "../src/ai/mock.ts";
import { MAIN } from "../src/config.ts";
import { summarize, type Usage } from "../src/log.ts";
import { chapters, useShelf } from "./helpers.ts";

const { shelf, write } = useShelf();
const book = async () => (await shelf.library.create("潮汐钟", chapters)).id;
const lines = (id: string) => readFileSync(join(shelf.root, id, "data/log.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
beforeEach(() => vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-27T08:00:00Z") }));
afterEach(() => vi.useRealTimers());
const later = (minutes: number) => vi.setSystemTime(Date.now() + minutes * 60_000);

describe("本地使用记录", () => {
  test("记下问题、回答、开枝和写了多少，不记任何内容", async () => {
    const id = await book();
    const { view } = await shelf.library.ask(id, { branch: MAIN, chapterId: "c3" }, mockProvider());
    const [first, second] = view.questions;
    later(1);
    await shelf.library.answer(id, first!.id, "她不敢看，怕父亲不回来");
    await shelf.library.push(id, first!.id, "ask", mockProvider);
    await shelf.library.skip(id, second!.id);
    const own = "母亲去哪儿了";
    await shelf.library.ownQuestion(id, { branch: MAIN, chapterId: "c3", question: own });
    const { branch } = await shelf.library.fork(id, { branch: MAIN, title: "她拆开了信", chapterId: "c3", questionId: first!.id });
    await write(id, { c3: "她终于把信拿出来了。" });

    const events = lines(id);
    expect(events.map((e) => e.type)).toEqual(["asked", "answered", "pushed", "skipped", "own", "forked", "wrote"]);
    expect(events[0]).toEqual({ type: "asked", at: "2026-12-27T08:00:00.000Z", branch: MAIN, questionIds: view.questions.map((q) => q.id) });
    expect(events[1]).toMatchObject({ questionId: first!.id, chars: 11 });
    expect(events[5]).toMatchObject({ branch, questionId: first!.id });
    expect(events[6]).toMatchObject({ branch, added: 9 });
    const text = JSON.stringify(events);
    for (const content of [first!.question, own, "她", "潮汐钟", chapters[0]!.title]) expect(text).not.toContain(content);
  });

  test("一直写的时候一分钟记一次，最后写到多少也不漏", async () => {
    const id = await book();
    for (const n of [1, 2, 3]) await write(id, { c1: "字".repeat(n) });
    expect(lines(id)).toHaveLength(1);
    later(2);
    await write(id, { c1: "字".repeat(4) });
    await write(id, { c1: "字".repeat(5) });
    expect(lines(id)).toHaveLength(2);
    await write(id, {}, "auto"); // 关页面
    const events = lines(id);
    expect(events).toHaveLength(3);
    expect(events[2].chars - events[0].chars).toBe(4);
  });

  test("没改字的保存不算动笔", async () => {
    const id = await book();
    await write(id, { c1: chapters[0]!.text }, "manual");
    expect(existsSync(join(shelf.root, id, "data/log.jsonl"))).toBe(false);
  });

  test("记不下来的时候，照样能写", async () => {
    const id = await book();
    rmSync(join(shelf.root, id, "data"), { recursive: true, force: true });
    mkdirSync(join(shelf.root, id, "data/log.jsonl"), { recursive: true }); // 占住这个名字
    expect((await write(id, { c1: "照样写" })).chapters[0]!.text).toBe("照样写");
  });

  test("导出时几本书合在一起，书名换成编号，坏掉的行跳过", async () => {
    const id = await book();
    await write(id, { c1: "字" });
    appendFileSync(join(shelf.root, id, "data/log.jsonl"), '{"type":"wro');
    await shelf.library.create("另一本", chapters);
    const exported = (await shelf.library.usage()).trim().split("\n").map((line) => JSON.parse(line));
    expect(exported[0]).toMatchObject({ type: "summary", asked: 0 });
    expect(exported.slice(1)).toMatchObject([{ type: "wrote", book: expect.any(Number) }]);
    expect(JSON.stringify(exported)).not.toContain("潮汐钟");
  });
});

test("能算出三个数：10 分钟内动笔的比例、每个问题带来的字数、跳过的比例", () => {
  const at = (minutes: number) => new Date(Date.UTC(2026, 0, 1) + minutes * 60_000).toISOString();
  const events: Usage[] = [
    { type: "asked", at: at(0), branch: MAIN, questionIds: ["a", "b", "c"] },
    { type: "forked", at: at(5), branch: "x", questionId: "a" },
    { type: "wrote", at: at(9), branch: "x", chars: 900, added: 40 },
    { type: "skipped", at: at(12), questionId: "b" },
    { type: "asked", at: at(60), branch: MAIN, questionIds: ["d"] },
    { type: "wrote", at: at(71), branch: "x", chars: 1200, added: 340 },
    { type: "own", at: at(80), questionId: "e" },
    { type: "forked", at: at(81), branch: "y", questionId: "e" },
    { type: "wrote", at: at(82), branch: "y", chars: 1000, added: 60 },
  ];
  expect(summarize([events])).toEqual({ asked: 2, startedWithin10Minutes: 0.5, questions: 5, addedPerQuestion: { a: 340, e: 60 }, averageAdded: 80, skipped: 0.25 });
  expect(summarize([[]])).toEqual({ asked: 0, startedWithin10Minutes: null, questions: 0, addedPerQuestion: {}, averageAdded: null, skipped: null });
});
