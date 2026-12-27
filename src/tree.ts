import { z } from "zod";
import { ALIVE_CHARS, MAIN, MAX_BRANCH_NAME, MAX_OWN_QUESTION, MAX_PUSHES, MAX_READER_CHARS, MAX_READING_CHARS, MAX_SEEDS, PUSH_NAMES } from "./config.ts";
import { NotYetError, UsageError } from "./errors.ts";
import { Edit } from "./revise.ts";
import { GapType } from "./schema.ts";

/** 每条枝在存档里各有一条线 */
export const refOf = (branch: string) => `refs/heads/${branch === MAIN ? MAIN : `node/${branch}`}`;

export const PushKind = z.enum(Object.keys(PUSH_NAMES) as (keyof typeof PUSH_NAMES)[]);
export type PushKind = z.infer<typeof PushKind>;

/** 一处原文，和它在那一章里的位置 */
export const Located = z.object({ chapterId: z.string(), text: z.string(), start: z.number().int(), end: z.number().int() });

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
  quotes: z.array(Located),
  status: z.enum(["open", "answered", "skipped"]),
  answer: z.string().nullable(),
  pushes: z.array(z.object({ kind: PushKind, text: z.string(), at: z.string() })).max(MAX_PUSHES),
  createdAt: z.string(),
});
export type Question = z.infer<typeof Question>;

/** 一条灵感：接下来可能发生什么。只挂在树上，不进稿子 */
export const Idea = z.object({
  id: z.string().min(1),
  /** 在哪条枝上要的；主稿是 "main" */
  parentId: z.string().min(1),
  /** 读到哪一章为止 */
  chapterId: z.string(),
  text: z.string().min(1),
  /** 从稿子的哪一句长出来的 */
  quote: Located,
  /** used：已经从它开了枝 */
  status: z.enum(["open", "used", "skipped"]),
  createdAt: z.string(),
});
export type Idea = z.infer<typeof Idea>;

/** 依据：读者看过以后的反应，或者作者自己的判断 */
export const Basis = z.enum(["reader", "self"]);
export type Basis = z.infer<typeof Basis>;
/** 决定一条枝的去留时，作者写的理由 */
export type Why = { basis: Basis; reason: string; /** 依据是读者反应时，是哪几条试读记录 */ readingIds?: string[] };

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
  /** 种子写满 300 字变成活枝，之后删掉也还是活枝。后三种是作者的决定：已采用、枯枝、搁置 */
  status: z.enum(["seed", "alive", "adopted", "dead", "parked"]).default("seed"),
  /** 开枝时，作者对那个问题的答案，和选中的那句提示。答案以后可以改，这里不跟着变。从灵感开的枝没有答案，hint 是那条灵感 */
  answer: z.string().nullable().default(null),
  hint: z.string().nullable().default(null),
  /** 为什么采用、搁置或留作枯枝。was 是决定之前的样子，恢复时用 */
  decision: z
    .object({
      basis: Basis.default("self"),
      reason: z.string().min(1),
      readingIds: z.array(z.string()).default([]), // 依据哪几条试读记录。M5 之前做的决定没有
      at: z.string(),
      was: z.enum(["seed", "alive"]).optional(),
    })
    .nullable()
    .default(null),
  /** 新写了多少字，和最后写它的时间。离开这条枝时记下 */
  written: z.number().int().min(0),
  savedAt: z.string(),
  createdAt: z.string(),
});
export type Branch = z.infer<typeof Branch>;

/** 种子写满了字数，就是活枝 */
export const grow = (branch: Branch): Branch =>
  branch.status === "seed" && branch.written >= ALIVE_CHARS ? { ...branch, status: "alive" } : branch;

/** 做过的一张试读卡：发给朋友的是哪条枝、哪次存档、哪几章 */
export const Card = z.object({ id: z.string().min(1), branchId: z.string().min(1), commit: z.string(), titles: z.array(z.string()), at: z.string() });
export type Card = z.infer<typeof Card>;

/** 朋友读完说了什么。只存代号，不存真名和联系方式 */
export const Reading = z.object({
  id: z.string().min(1),
  /** 读的是哪条枝；主稿是 "main" */
  branchId: z.string().min(1),
  /** 读的是哪一次存档 */
  commit: z.string(),
  reader: z.string().min(1).max(MAX_READER_CHARS),
  stoppedAt: z.string(),
  heroWants: z.string(),
  wantsMore: z.enum(["yes", "no", "unsure"]),
  words: z.string(),
  at: z.string(),
});
export type Reading = z.infer<typeof Reading>;

const Node = z.discriminatedUnion("kind", [Question, Branch.transform(grow)]);
export const Tree = z.object({
  version: z.literal(1),
  current: z.string(),
  nodes: z.array(Node),
  readings: z.array(Reading).default([]),
  cards: z.array(Card).default([]),
  ideas: z.array(Idea).default([]),
});
export type Tree = z.infer<typeof Tree>;
export const EMPTY_TREE: Tree = { version: 1, current: MAIN, nodes: [], readings: [], cards: [], ideas: [] };

export const branchesOf = ({ nodes }: Tree) => nodes.filter((node) => node.kind === "branch");
export const questionsOf = ({ nodes }: Tree) => nodes.filter((node) => node.kind === "question");
/** 改其中一条枝或一个问题 */
export const amend = <K extends "branch" | "question">(tree: Tree, kind: K, id: string, change: Partial<Extract<Tree["nodes"][number], { kind: K }>>): Tree => ({
  ...tree,
  nodes: tree.nodes.map((node) => (node.kind === kind && node.id === id ? { ...node, ...change } : node)),
});

/** 一条灵感用过了，或者跳过了 */
export const settleIdea = (tree: Tree, id: string, status: Idea["status"]): Tree => ({
  ...tree,
  ideas: tree.ideas.map((idea) => (idea.id === id ? { ...idea, status } : idea)),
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

/** 采用这条枝时并到哪里：上一级。上一级自己已经采用了，就再往上，不然字会并进一条没人再看的枝 */
export function targetOf(tree: Tree, branch: string): string {
  const gone = new Set(branchesOf(tree).filter((b) => b.status === "adopted").map((b) => b.id));
  return lineage(tree, branch).slice(1).find((id) => !gone.has(id)) ?? MAIN;
}

/** 在这条枝上问过的问题：它自己的、上面几级的，还有并进来的枝条上的 */
export function heardOn(tree: Tree, branch: string): string[] {
  const line = lineage(tree, branch);
  const joined = branchesOf(tree).filter((b) => b.status === "adopted" && line.includes(targetOf(tree, b.id)));
  const from = new Set([...line, ...joined.map((b) => b.id)]);
  return questionsOf(tree).filter((q) => from.has(q.parentId)).map((q) => q.question);
}

/** 种子满了，先写一写已有的 */
export function needSeedRoom(tree: Tree): void {
  const seeds = branchesOf(tree).filter((b) => b.status === "seed");
  if (seeds.length < MAX_SEEDS) return;
  const names = seeds.map((b) => `「${b.title}」`).join("");
  throw new NotYetError(`已经有 ${seeds.length} 颗种子了：${names}。把其中一条写满 ${ALIVE_CHARS} 字，或者搁置一条，就能开新的。`);
}

/** 作者填好的一条试读记录。只认代号，不收联系方式 */
export function checkReading({ reader, stoppedAt, heroWants, wantsMore, words }: Reply): Reply {
  const [name, ...said] = [reader, stoppedAt, heroWants, words].map((text) => text.trim()) as [string, string, string, string];
  if (name === "" || name.length > MAX_READER_CHARS) throw new UsageError(`请填写代号，最多 ${MAX_READER_CHARS} 个字。`);
  if (/\d{5,}|@|https?:/i.test(name)) throw new UsageError("只写代号，不要写电话、邮箱或微信号。");
  if (said.every((text) => text === "")) throw new UsageError("至少写下朋友的一句话。");
  if (said.some((text) => text.length > MAX_READING_CHARS)) throw new UsageError(`每一栏最多 ${MAX_READING_CHARS} 个字。`);
  return { reader: name, stoppedAt: said[0]!, heroWants: said[1]!, wantsMore, words: said[2]! };
}
export type Reply = Pick<Reading, "reader" | "stoppedAt" | "heroWants" | "wantsMore" | "words">;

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
  /** 采用、搁置或留作枯枝的理由和依据 */
  reason: string | null;
  basis: Basis | null;
  readingIds: string[];
};
