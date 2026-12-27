import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { fingerprint } from "../src/text.ts";
import { createSaver, SAVE_AFTER } from "../web/saver.ts";

const chapter = (text: string, id = "c1") => ({ id, title: "一", text });
type Sent = { text: string; was: string }[];

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

/** 记下存了什么；hold 时先不返回，像正在写硬盘 */
function setUp() {
  const sent: Sent[] = [];
  const kinds: (string | undefined)[] = [];
  const problems: (string | null)[] = [];
  let answer: () => Promise<void> = async () => {};
  const saver = createSaver(
    (written, archive) => {
      sent.push(written.map(({ text, was }) => ({ text, was })));
      kinds.push(archive);
      return answer();
    },
    (problem) => problems.push(problem),
  );
  return { saver, sent, kinds, problems, answerWith: (next: typeof answer) => (answer = next) };
}

describe("自动保存", () => {
  test("一直不停地写，每隔不到 2 秒也会存一次", async () => {
    const { saver, sent } = setUp();
    expect(SAVE_AFTER).toBeLessThan(2000);
    for (let i = 1; i <= 50; i++) {
      saver.write(chapter("字".repeat(i)), chapter(""));
      await vi.advanceTimersByTimeAsync(100); // 从不停笔
    }
    expect(sent.length).toBeGreaterThanOrEqual(3);
    await vi.advanceTimersByTimeAsync(SAVE_AFTER);
    expect(sent.at(-1)![0]!.text).toBe("字".repeat(50));
    expect(saver.pending()).toEqual([]);
  });

  test("正在存的时候接着写的字，下一次存；指纹对着刚存下的那一份", async () => {
    const { saver, sent, answerWith } = setUp();
    let done = () => {};
    answerWith(() => new Promise((resolve) => (done = resolve)));
    saver.write(chapter("甲"), chapter(""));
    await vi.advanceTimersByTimeAsync(SAVE_AFTER);
    saver.write(chapter("甲乙"), chapter(""));
    done();
    await vi.advanceTimersByTimeAsync(SAVE_AFTER);
    expect(sent).toEqual([
      [{ text: "甲", was: fingerprint(chapter("")) }],
      [{ text: "甲乙", was: fingerprint(chapter("甲")) }],
    ]);
  });

  test("没存上时留着，说明原因，过一会儿再试", async () => {
    const { saver, sent, problems, answerWith } = setUp();
    answerWith(async () => {
      throw new Error("工具没有在运行");
    });
    saver.write(chapter("甲"), chapter(""));
    await vi.advanceTimersByTimeAsync(SAVE_AFTER);
    expect(problems).toEqual(["工具没有在运行"]);
    expect(saver.draft("c1")).toEqual(expect.objectContaining({ text: "甲" }));
    answerWith(async () => {});
    await vi.advanceTimersByTimeAsync(5000);
    expect(problems.at(-1)).toBe(null);
    expect(sent.at(-1)).toEqual([{ text: "甲", was: fingerprint(chapter("")) }]);
    expect(saver.draft("c1")).toBeUndefined();
  });

  test("做别的事之前先存完；存不上就不往下做", async () => {
    const { saver, sent, answerWith } = setUp();
    saver.write(chapter("甲"), chapter(""));
    saver.write(chapter("乙", "c2"), chapter("", "c2"));
    await saver.flush();
    expect(sent).toEqual([[expect.objectContaining({ text: "甲" }), expect.objectContaining({ text: "乙" })]]);
    await saver.flush(); // 没有新写的，不用再存
    expect(sent).toHaveLength(1);
    answerWith(async () => {
      throw new Error("硬盘满了");
    });
    saver.write(chapter("丙"), chapter("甲"));
    await expect(saver.flush()).rejects.toThrow("硬盘满了");
  });

  test("没有新写的字，也能按下存档", async () => {
    const { saver, sent, kinds } = setUp();
    await saver.flush("manual");
    expect(sent).toEqual([[]]);
    expect(kinds).toEqual(["manual"]);
  });

  test("写了又改回原样，就不用存", async () => {
    const { saver, sent } = setUp();
    saver.write(chapter("甲"), chapter(""));
    saver.write(chapter(""), chapter(""));
    await vi.advanceTimersByTimeAsync(SAVE_AFTER);
    expect(sent).toEqual([]);
  });
});
