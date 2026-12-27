import { describe, expect, test } from "vitest";
import { takeTurns } from "../web/turns.ts";

const later = () => new Promise((done) => setTimeout(done, 1));

describe("几章同时交给 AI 读", () => {
  test("章数比同时读的少，也不会多发一次空的", async () => {
    const seen: string[] = [];
    await takeTurns(["一", "二"], 3, async (id) => {
      await later();
      seen.push(id);
    });
    expect(seen).toEqual(["一", "二"]);
  });

  test("同时读的不超过说好的数目", async () => {
    let [now, most] = [0, 0];
    await takeTurns(["一", "二", "三", "四", "五"], 2, async () => {
      most = Math.max(most, ++now);
      await later();
      now--;
    });
    expect(most).toBe(2);
  });

  test("一章出错，后面的不再开始，把原因交出来", async () => {
    const seen: string[] = [];
    const reading = takeTurns(["一", "二", "三"], 1, async (id) => {
      seen.push(id);
      if (id === "二") throw new Error("余额不足");
    });
    await expect(reading).rejects.toThrow("余额不足");
    expect(seen).toEqual(["一", "二"]);
  });

  test("作者点了停下，后面的不再开始", async () => {
    const seen: string[] = [];
    await takeTurns(["一", "二", "三"], 1, async (id) => void seen.push(id), () => seen.length === 2);
    expect(seen).toEqual(["一", "二"]);
  });
});
