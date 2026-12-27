import { describe, expect, test } from "vitest";
import { type Choice, changedSince, planAdoption, settle, type Versions } from "../src/adopt.ts";
import type { Chapter } from "../src/text.ts";

const c = (id: string, text: string, title = id): Chapter => ({ id, title, text });
const base = [c("c1", "一"), c("c2", "二"), c("c3", "三")];
const with3 = (text: string, title?: string) => [...base.slice(0, 2), c("c3", text, title)];
const versions = (up: Chapter[], mine: Chapter[], ...later: Chapter[][]): Versions => ({ bases: [base, ...later], up, mine });
const plan = (v: Versions) => planAdoption(v).map(({ id, how }) => [id, how]);
const ids = (v: Versions, choices: Record<string, Choice> = {}) => settle(v, choices).chapters.map((x) => x.id);

describe("采用时逐章比较三个版本", () => {
  test("枝条没改过这一章：保留上一级的", () => {
    const v = versions(with3("主稿改的"), base);
    expect(plan(v)).toEqual([]);
    expect(settle(v, {})).toEqual({ chapters: with3("主稿改的"), taken: [] });
  });

  test("只有枝条改过：用枝条的", () => {
    const v = versions(base, with3("枝条改的"));
    expect(plan(v)).toEqual([["c3", "change"]]);
    expect(settle(v, {})).toEqual({ chapters: with3("枝条改的"), taken: ["c3"] });
  });

  test("两边改成一样：不处理", () => {
    const v = versions(with3("一样的"), with3("一样的"));
    expect(plan(v)).toEqual([]);
    expect(settle(v, {}).chapters).toEqual(with3("一样的"));
  });

  test("两边都改过，且不一样：由作者选，没选之前不能采用", () => {
    const v = versions(with3("主稿改的"), with3("枝条改的"));
    expect(planAdoption(v)).toEqual([{ id: "c3", how: "ask", now: c("c3", "主稿改的"), mine: c("c3", "枝条改的") }]);
    expect(() => settle(v, {})).toThrow("「c3」两边都改过，先选用哪一份");
    expect(settle(v, { c3: { use: "parent" } })).toEqual({ chapters: with3("主稿改的"), taken: [] });
    expect(settle(v, { c3: { use: "branch" } })).toEqual({ chapters: with3("枝条改的"), taken: ["c3"] });
    expect(settle(v, { c3: { use: "own", text: "作者另写的" } })).toEqual({ chapters: with3("作者另写的"), taken: [] });
  });

  test("主稿改了章名、枝条改了正文：用枝条的正文，章名不丢", () => {
    const v = versions(with3("三", "新章名"), with3("枝条改的"));
    expect(settle(v, { c3: { use: "branch" } }).chapters[2]).toEqual(c("c3", "枝条改的", "新章名"));
    expect(settle(v, { c3: { use: "own", text: "另写" } }).chapters[2]).toEqual(c("c3", "另写", "新章名"));
  });
});

describe("新增、删除和顺序", () => {
  const added = c("n1", "枝条新写的一章");
  test("枝条新加的章节，插到它原来的前一章后面", () => {
    const v = versions(base, [base[0]!, added, ...base.slice(1)]);
    expect(plan(v)).toEqual([["n1", "add"]]);
    expect(ids(v)).toEqual(["c1", "n1", "c2", "c3"]);
  });

  test("枝条删掉的章节，上一级没动过就跟着删", () => {
    const v = versions(base, [base[0]!, base[2]!]);
    expect(plan(v)).toEqual([["c2", "remove"]]);
    expect(ids(v)).toEqual(["c1", "c3"]);
  });

  test("枝条删掉、主稿却改过的章节，由作者选", () => {
    const up = [base[0]!, c("c2", "主稿改的"), base[2]!];
    const v = versions(up, [base[0]!, base[2]!]);
    expect(planAdoption(v)).toEqual([{ id: "c2", how: "ask", now: up[1], mine: null }]);
    expect(ids(v, { c2: { use: "branch" } })).toEqual(["c1", "c3"]);
    expect(settle(v, { c2: { use: "parent" } }).chapters).toEqual(up);
  });

  test("主稿删掉、枝条却改过的章节，由作者选；要留下就放回原来的位置", () => {
    const v = versions([base[0]!, base[2]!], [base[0]!, c("c2", "枝条改的"), base[2]!]);
    expect(planAdoption(v)).toEqual([{ id: "c2", how: "ask", now: null, mine: c("c2", "枝条改的") }]);
    expect(ids(v, { c2: { use: "parent" } })).toEqual(["c1", "c3"]);
    expect(ids(v, { c2: { use: "branch" } })).toEqual(["c1", "c2", "c3"]);
  });

  test("主稿删掉、枝条没动过的章节，不会又冒出来", () => {
    expect(ids(versions([base[0]!, base[2]!], with3("枝条改的")))).toEqual(["c1", "c3"]);
  });

  test("只有枝条调过顺序：用枝条的顺序", () => {
    const v = versions(base, [base[2]!, base[0]!, base[1]!]);
    expect(plan(v)).toEqual([]);
    expect(ids(v)).toEqual(["c3", "c1", "c2"]);
  });

  test("两边都调过：以上一级的顺序为准，新加的章节跟着它的前一章", () => {
    const up = [base[1]!, base[0]!, base[2]!, c("m1", "主稿新写的")];
    expect(ids(versions(up, [base[2]!, base[0]!, added, base[1]!]))).toEqual(["c2", "c1", "n1", "c3", "m1"]);
    expect(ids(versions(up, [added, ...base]))[0]).toBe("n1");
  });

  test("不会采用到一章都不剩", () => {
    const [first, second] = [c("c1", "一"), c("c2", "二")];
    expect(() => settle({ bases: [[first, second]], up: [first], mine: [second] }, {})).toThrow("一章都不剩");
  });
});

describe("采用过之后又接着写", () => {
  const once = with3("第一次采用的");
  test("主稿没再动过：直接用枝条新写的", () => {
    expect(plan(versions(once, with3("又写了一些"), once))).toEqual([["c3", "change"]]);
  });
  test("主稿恢复到采用之前：可以再采用一次", () => {
    expect(plan(versions(base, once, once))).toEqual([["c3", "change"]]);
    expect(plan(versions(with3("主稿自己的"), once, once))).toEqual([["c3", "ask"]]);
  });
});

describe("和开枝时比较", () => {
  test("只列有改动的章节，删掉的排在原来的位置", () => {
    const mine = [base[0]!, c("c3", "改了"), c("n1", "新的")];
    expect(changedSince(base, mine)).toEqual({
      chapters: [
        { before: c("c2", "二"), after: null },
        { before: c("c3", "三"), after: c("c3", "改了") },
        { before: null, after: c("n1", "新的") },
      ],
      moved: false,
    });
  });
  test("只调了顺序也说得出来", () => {
    expect(changedSince(base, base.toReversed())).toEqual({ chapters: [], moved: true });
    expect(changedSince(base, base)).toEqual({ chapters: [], moved: false });
  });
});
