import { expect, test } from "vitest";
import type { BranchView, Question } from "../src/tree.ts";
import { stepOf } from "../web/steps.ts";

const question = (status: Question["status"]) => ({ status }) as Question;
const branch = (status: BranchView["status"]) => ({ status }) as BranchView;

test("第一次用时走到哪一步，看书里已经有什么", () => {
  expect(stepOf({ questions: [], branches: [] })).toBe(0);
  expect(stepOf({ questions: [question("open"), question("skipped")], branches: [] })).toBe(1);
  expect(stepOf({ questions: [question("answered")], branches: [] })).toBe(2);
  expect(stepOf({ questions: [question("answered")], branches: [branch("seed")] })).toBe(3);
  expect(stepOf({ questions: [question("answered")], branches: [branch("alive"), branch("dead")] })).toBe(4);
});

test("没答过问题、直接开了枝的，也算走到了那一步", () => {
  expect(stepOf({ questions: [], branches: [branch("alive")] })).toBe(3);
});
