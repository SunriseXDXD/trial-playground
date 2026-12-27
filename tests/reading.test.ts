import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { MAIN, READING_QUESTIONS } from "../src/config.ts";
import { chaptersAt } from "../src/store.ts";
import { composeCard } from "../src/text.ts";
import { chapters, useShelf } from "./helpers.ts";

const { shelf, write } = useShelf();
const book = async () => (await shelf.library.create("书", chapters)).id;
const fork = async (id: string, title = "她拆了信") => (await shelf.library.fork(id, { branch: MAIN, title, chapterId: "c3" })).branch;
const reply = { reader: "阿青", stoppedAt: "买蛏子那里", heroWants: "想有人问问她", wantsMore: "yes", words: "那封信是谁写的？" } as const;
const why = { basis: "reader", reason: "两个人都问起那封信" } as const;

describe("试读卡", () => {
  test("有试读说明、选中的正文和三个问题，没有别的章节", () => {
    const card = composeCard("潮汐钟", [chapters[1]!]);
    expect(card).toContain("《潮汐钟》");
    expect(card).toContain(`${chapters[1]!.title}\n\n${chapters[1]!.text}`);
    expect(card).not.toContain(chapters[0]!.title);
    for (const question of READING_QUESTIONS) expect(card).toContain(question);
    expect(card.indexOf(READING_QUESTIONS[0])).toBeGreaterThan(card.indexOf(chapters[1]!.text));
  });

  test("枝条的试读卡给出那条枝上的正文，先选好它改过的章节，不用先切换过去", async () => {
    const id = await book();
    const node = await fork(id);
    await write(id, { c2: "枝条改过的第二章" });
    await shelf.library.open(id, MAIN);
    const card = await shelf.library.cardFor(id, node);
    expect(card.chapters.map((c) => c.text)).toEqual([chapters[0]!.text, "枝条改过的第二章", chapters[2]!.text]);
    expect(card.suggested).toEqual(["c2"]);
    expect((await shelf.library.cardFor(id, MAIN)).suggested).toEqual([]);
  });

  test("做好的那一刻存档，以后知道朋友读的是哪一份", async () => {
    const id = await book();
    await write(id, { c1: "发给朋友的这一版" });
    const { cards } = await shelf.library.makeCard(id, { branch: MAIN, chapterIds: ["c1", "c2"] });
    expect(cards).toMatchObject([{ branchId: MAIN, titles: [chapters[0]!.title, chapters[1]!.title] }]);
    expect((await shelf.library.makeCard(id, { branch: MAIN, chapterIds: ["c1", "c2"] })).cards).toEqual(cards); // 再复制一次，还是同一张
    await write(id, { c1: "后来又改了" });
    const read = await chaptersAt(join(shelf.root, id), cards[0]!.commit);
    expect(read[0]!.text).toBe("发给朋友的这一版");
    await expect(shelf.library.makeCard(id, { branch: MAIN, chapterIds: [] })).rejects.toThrow("选");
    await expect(shelf.library.makeCard(id, { branch: MAIN, chapterIds: ["c9"] })).rejects.toThrow("刷新");
  });
});

describe("试读记录", () => {
  test("记在朋友读的那条枝上，写明读的是哪一份", async () => {
    const id = await book();
    const node = await fork(id);
    await write(id, { c3: "她拆了信。" });
    const [card] = (await shelf.library.makeCard(id, { branch: node, chapterIds: ["c3"] })).cards;
    await write(id, { c3: "她拆了信，又放回去。" });
    await shelf.library.open(id, MAIN);
    const { readings } = await shelf.library.recordReading(id, { branch: node, cardId: card!.id, ...reply });
    expect(readings).toMatchObject([{ branchId: node, commit: card!.commit, ...reply }]);
    expect((await shelf.library.view(id)).readings).toEqual(readings);
  });

  test("没做过试读卡，就记现在的样子", async () => {
    const id = await book();
    await write(id, { c1: "直接拿给朋友看的" });
    const { readings } = await shelf.library.recordReading(id, { branch: MAIN, ...reply });
    expect((await chaptersAt(join(shelf.root, id), readings[0]!.commit))[0]!.text).toBe("直接拿给朋友看的");
  });

  test("记错了可以改，不会多出一条", async () => {
    const id = await book();
    const [first] = (await shelf.library.recordReading(id, { branch: MAIN, ...reply })).readings;
    const { readings } = await shelf.library.recordReading(id, { branch: MAIN, readingId: first!.id, ...reply, reader: "小周" });
    expect(readings).toEqual([{ ...first, reader: "小周" }]);
  });

  test.each([
    ["没有代号", { reader: " " }, "代号"],
    ["代号太长", { reader: "字".repeat(21) }, "20"],
    ["代号里有电话", { reader: "阿青13800138000" }, "电话"],
    ["代号里有邮箱", { reader: "a@example.com" }, "邮箱"],
    ["什么都没说", { stoppedAt: "", heroWants: " ", words: "" }, "至少"],
    ["说得太长", { words: "字".repeat(2001) }, "2000"],
  ])("%s：不记", async (_, wrong, message) => {
    const id = await book();
    await expect(shelf.library.recordReading(id, { branch: MAIN, ...reply, ...wrong })).rejects.toThrow(message);
    expect((await shelf.library.view(id)).readings).toEqual([]);
  });

  test("以前的书没有试读记录，照样打得开", async () => {
    const id = await book();
    await fork(id);
    const path = join(shelf.root, id, "data/tree.json");
    const { readings, cards, ...old } = JSON.parse(readFileSync(path, "utf8"));
    expect([readings, cards]).toEqual([[], []]);
    writeFileSync(path, JSON.stringify(old));
    expect(await shelf.library.view(id)).toMatchObject({ readings: [], cards: [] });
  });
});

describe("选「读者反应」", () => {
  test("至少关联一条试读记录，不然不能采用、搁置或留作枯枝", async () => {
    const id = await book();
    const node = await fork(id);
    await write(id, { c3: "她拆了信。" });
    const { stamp } = await shelf.library.compare(id, node);
    for (const readingIds of [undefined, [], ["没有这一条"]]) {
      const reader = { ...why, readingIds };
      await expect(shelf.library.adopt(id, { branch: node, stamp, choices: {}, ...reader })).rejects.toThrow("试读记录");
      await expect(shelf.library.park(id, node, reader)).rejects.toThrow("试读记录");
      await expect(shelf.library.wither(id, node, reader)).rejects.toThrow("试读记录");
    }
    expect((await shelf.library.view(id)).branches[0]!.status).toBe("seed");

    const [reading] = (await shelf.library.recordReading(id, { branch: node, ...reply })).readings;
    const readingIds = [reading!.id, reading!.id];
    const view = await shelf.library.adopt(id, { branch: node, stamp, choices: {}, ...why, readingIds });
    expect(view.branches[0]).toMatchObject({ status: "adopted", basis: "reader", readingIds: [reading!.id] });
  });

  test("依据是自己的判断，就不关联试读记录", async () => {
    const id = await book();
    const node = await fork(id);
    const [reading] = (await shelf.library.recordReading(id, { branch: node, ...reply })).readings;
    const view = await shelf.library.park(id, node, { basis: "self", reason: "先放一放", readingIds: [reading!.id] });
    expect(view.branches[0]).toMatchObject({ basis: "self", readingIds: [] });
  });
});
