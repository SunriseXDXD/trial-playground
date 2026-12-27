import { z } from "zod";
import { ALIVE_CHARS, MAIN, MAX_BRANCH_NAME, MAX_OWN_QUESTION, MAX_PUSHES, MAX_SEEDS, PUSH_NAMES } from "./config.ts";
import { NotYetError } from "./errors.ts";
import { Edit } from "./revise.ts";
import { GapType } from "./schema.ts";

/** 每条枝在存档里各有一条线 */
export const refOf = (branch: string) => `refs/heads/${branch === MAIN ? MAIN : `node/${branch}`}`;

export const PushKind = z.enum(Object.keys(PUSH_NAMES) as (keyof typeof PUSH_NAMES)[]);
export type PushKind = z.infer<typeof PushKind>;

/** 一个问题，长在提它的那条枝上 */
export const Question = z.object({
  kind: z.literal("question"),
  id: z.string().min(1),
  /** 在哪条枝上提的；主稿是 "main" */
  parentId: z.string().min(1),
  /** 提的时候正在看哪一章 */
  chapterId: z.string(),
  /** own 是作者自己的问题，可以没有出处 */
  type: z.union([GapType, z.literal("own")]),
  question: z.string().min(1).max(MAX_OWN_QUESTION),
  quotes: z.array(z.object({ chapterId: z.string(), text: z.string(), start: z.number().int(), end: z.number().int() })),
  status: z.enum(["open", "answered", "skipped"]),
  answer: z.string().nullable(),
  pushes: z.array(z.object({ kind: PushKind, text: z.string(), at: z.string() })).max(MAX_PUSHES),
  createdAt: z.string(),
});
export type Question = z.infer<typeof Question>;

/** 一条枝。长在问题下面，或者直接长在主稿、另一条枝上 */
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
  /** 种子写满 300 字变成活枝，之后删掉也还是活枝。搁置是作者说以后再写 */
  status: z.enum(["seed", "alive", "parked"]).default("seed"),
  /** 开枝时，作者对那个问题的答案，和选中的那句提示。答案以后可以改，这里不跟着变 */
  answer: z.string().nullable().default(null),
  hint: z.string().nullable().default(null),
  /** 搁置的理由 */
  decision: z.object({ reason: z.string().min(1), at: z.string() }).nullable().default(null),
  /** 新写了多少字，和最后写它的时间。离开这条枝时记下 */
  written: z.number().int().min(0),
  savedAt: z.string(),
  createdAt: z.string(),
});
export type Branch = z.infer<typeof Branch>;

/** 种子写满了字数，就是活枝 */
export const grow = (branch: Branch): Branch =>
  branch.status === "seed" && branch.written >= ALIVE_CHARS ? { ...branch, status: "alive" } : branch;

const Node = z.discriminatedUnion("kind", [Question, Branch.transform(grow)]);
export const Tree = z.object({ version: z.literal(1), current: z.string(), nodes: z.array(Node) });
export type Tree = z.infer<typeof Tree>;
export const EMPTY_TREE: Tree = { version: 1, current: MAIN, nodes: [] };

export const branchesOf = ({ nodes }: Tree) => nodes.filter((node) => node.kind === "branch");
export const questionsOf = ({ nodes }: Tree) => nodes.filter((node) => node.kind === "question");
/** 改其中一条枝或一个问题 */
export const amend = <K extends "branch" | "question">(tree: Tree, kind: K, id: string, change: Partial<Extract<Tree["nodes"][number], { kind: K }>>): Tree => ({
  ...tree,
  nodes: tree.nodes.map((node) => (node.kind === kind && node.id === id ? { ...node, ...change } : node)),
});

/** 从这条枝往上，经过哪几条枝，一直到主稿 */
export function lineage({ nodes }: Tree, branch: string): string[] {
  const line = [branch];
  for (let id = branch; id !== MAIN; ) {
    const node = nodes.find((n) => n.id === id);
    if (!node) break;
    id = node.parentId;
    if (id === MAIN || nodes.some((n) => n.id === id && n.kind === "branch")) line.push(id);
  }
  return line;
}

/** 种子满了，先写一写已有的 */
export function needSeedRoom(tree: Tree): void {
  const seeds = branchesOf(tree).filter((b) => b.status === "seed");
  if (seeds.length < MAX_SEEDS) return;
  const names = seeds.map((b) => `「${b.title}」`).join("");
  throw new NotYetError(`已经有 ${seeds.length} 颗种子了：${names}。先把其中一条写满 ${ALIVE_CHARS} 字，或者搁置一条，再开新的。`);
}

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
export type BranchView = Pick<Branch, "id" | "parentId" | "title" | "startChapterId" | "status" | "answer" | "hint" | "written" | "savedAt"> & {
  /** 搁置的理由 */
  reason: string | null;
};
