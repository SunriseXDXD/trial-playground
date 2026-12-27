import { z } from "zod";
import { MAX_BRANCH_NAME } from "./config.ts";
import { Edit } from "./revise.ts";

/** 主稿 */
export const MAIN = "main";
/** 每条枝在存档里各有一条线 */
export const refOf = (branch: string) => `refs/heads/${branch === MAIN ? MAIN : `node/${branch}`}`;

/** 一条枝。现在直接长在主稿或另一条枝上；以后有了问题，会长在问题下面 */
export const Branch = z.object({
  kind: z.literal("branch"),
  id: z.string().min(1),
  parentId: z.string().min(1),
  /** 作者起的名字 */
  title: z.string().min(1).max(MAX_BRANCH_NAME),
  ref: z.string(),
  /** 从哪次存档分出来的 */
  baseCommit: z.string(),
  /** 开枝时正在看哪一章 */
  startChapterId: z.string(),
  /** 新写了多少字，和最后写它的时间。离开这条枝时记下 */
  written: z.number().int().min(0),
  savedAt: z.string(),
  createdAt: z.string(),
});
export type Branch = z.infer<typeof Branch>;

export const Tree = z.object({ version: z.literal(1), current: z.string(), nodes: z.array(Branch) });
export type Tree = z.infer<typeof Tree>;
export const EMPTY_TREE: Tree = { version: 1, current: MAIN, nodes: [] };

/**
 * 稿子跟着资料改到哪一步了。这些都和正文有关，所以每条枝各记一份。
 * at 是那处修改记下的时间，对不上说明后来又改过，进度作废
 */
export const Progress = z.object({
  edits: z.array(Edit),
  read: z.record(z.string(), z.string()),
  reviews: z.record(z.string(), z.object({ at: z.string(), review: z.enum(["none", "pending", "done"]), checked: z.array(z.string()) })),
});
export type Progress = z.infer<typeof Progress>;
export const NO_PROGRESS: Progress = { edits: [], read: {}, reviews: {} };

/** 页面上看到的一条枝 */
export type BranchView = Pick<Branch, "id" | "parentId" | "title" | "startChapterId" | "written" | "savedAt">;
