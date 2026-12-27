import { randomUUID } from "node:crypto";
import fs from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";
import { z } from "zod";
import { type Changed, changedSince, type Choice, planAdoption, settle, type Step, type Versions } from "./adopt.ts";
import { type AiReply, complete, type Provider } from "./ai/complete.ts";
import { buildDraftRequest, buildIdeaRequest, buildImpactRequest, buildInterviewRequest, buildMergeRequest, buildPushRequest, buildReadRequest, buildReviseRequest } from "./ai/prompts.ts";
import { appendDraft, type Ask, asksOf, Commission, draftAnswer, editPoints, interviewAnswer, needClear, pickAsks, pickPoints, settleRound, tidyDraft } from "./commission.ts";
import {
  ARCHIVE_EVERY,
  DRAFT_LENGTHS,
  LOG_EVERY,
  MAIN,
  MAX_ANSWER_CHARS,
  MAX_BRANCH_NAME,
  MAX_IMPACT_CHAPTERS,
  MAX_OWN_QUESTION,
  MAX_PUSHES,
  MAX_REVISE_CHAPTERS,
  MAX_WISH_CHARS,
  MIN_ANSWER_CHARS,
} from "./config.ts";
import { countWords, writtenChars } from "./diff.ts";
import { NotYetError, UsageError } from "./errors.ts";
import { carryExtract, checkExtract, type Extract, joinExtracts, renameExtract, splitLong } from "./extract.ts";
import { pickIdeas } from "./ideas.ts";
import { chaptersAfter, checkImpact, describeSteps, Impact, type ImpactNote } from "./impact.ts";
import { readUsage, record, summarize, type UsageEvent } from "./log.ts";
import type { Known } from "./manuscript.ts";
import { pushAnswer } from "./push.ts";
import { checkQuote } from "./quotes.ts";
import { type DropReason, findQuestions } from "./questions.ts";
import { candidateChapters, checkRevisions, Edit, reanchor, replaceIn } from "./revise.ts";
import { findNames, namesOf } from "./names.ts";
import { IdeaAnswer, ImpactAnswer, type ImpactItem, MergeAnswer, ReadAnswer, ReviseAnswer } from "./schema.ts";
import {
  addCorrection,
  type Change,
  type Character,
  composeStory,
  Correction,
  describeChange,
  Names,
  reviewOf,
  type Story,
  storyText,
  toNames,
} from "./story.ts";
import {
  archive,
  type Archive,
  chaptersAt,
  checkout,
  dropData,
  fork,
  hashOf,
  headOf,
  isBook,
  lastShared,
  listArchives,
  readChapters,
  readData,
  savedAt,
  writeChapters,
  writeData,
} from "./store.ts";
import { type Chapter, countChars, fingerprint, isChapterTitle, joinChapters, lastSentence, NEW_TITLE, nextTitle } from "./text.ts";
import {
  amend,
  branchesOf,
  type Branch,
  type BranchView,
  type Card,
  checkReading,
  EMPTY_TREE,
  grow,
  heardOn,
  type Idea,
  lineage,
  needSeedRoom,
  NO_PROGRESS,
  Progress,
  type PushKind,
  type Question,
  questionsOf,
  type Reading,
  refOf,
  type Reply,
  settleIdea,
  targetOf,
  Tree,
  type Why,
} from "./tree.ts";
import { writeDocx } from "./word.ts";

/** 页面看到的一本书 */
export type BookView = {
  id: string;
  /** 越新的越大。几件事同时进行时，页面靠它丢掉过时的那份 */
  version: number;
  /** 在这台电脑上的位置 */
  folder: string;
  savedAt: string;
  /** 正在写的是哪条枝；主稿是 "main" */
  branch: string;
  branches: BranchView[];
  /** 整本书的问题。parentId 是在哪条枝上提的 */
  questions: Question[];
  /** 整本书的灵感。parentId 是在哪条枝上要的 */
  ideas: Idea[];
  /** 请 AI 写过的每一段，从问问题到草稿。branchId 是在哪条枝上请的 */
  commissions: Commission[];
  /** 整本书的试读记录，和做过的试读卡 */
  readings: Reading[];
  cards: Card[];
  chapters: Chapter[];
  story: Story;
  /** 整理过之后又改过的章节。资料还是以前的 */
  stale: string[];
  edits: Edit[];
  /** 作者改了资料、稿子还没跟着看的。started：已经查过几章；chapterIds 是下一次要查的几章，more 是之后还剩几章 */
  pending: { changes: { id: string; text: string }[]; started: boolean; chapterIds: string[]; more: number };
  /** 有几章整理好了，但还没认出各章里的同一个人、同一条伏笔 */
  unmerged: boolean;
  /** 这一次操作调用了几次 AI */
  calls: number;
};
/** tail：写到的最后一句 */
export type BookSummary = { id: string; chapters: number; savedAt: string; tail: string };
/** was：动笔之前，这一章内容的指纹 */
export type Written = Chapter & { was: string };
export type Writing = { branch: string; chapters: Written[]; /** 写完要不要存档 */ archive?: "auto" | "manual" };
/** 增删和调整章节。at 是从第几个字分开 */
export type Arrangement =
  | { action: "add"; after: string }
  | { action: "up" | "down" | "join" | "remove"; chapterId: string }
  | { action: "split"; chapterId: string; at: number };
export type EditAction = { action: "adopt"; text: string } | { action: "keep" } | { action: "undo" };
/** 从现在的样子开一条枝。从问题开枝时，写明是哪个问题、选中了哪句提示；从灵感开枝时，写明是哪条灵感 */
export type Forking = { branch: string; title: string; chapterId: string; questionId?: string; hint?: string; ideaId?: string };
/** 请 AI 接着 chapterId 这一章写一段。wish 可以是空的 */
export type Ordering = { branch: string; chapterId: string; wish: string; length: number };
/** 回答这一轮问题。null 是「你来定」；enough：没答的都由 AI 定，不用再问 */
export type Replying = { commissionId: string; answers: Record<string, string | null>; enough: boolean };
/** 一条枝和开枝时、和上一级现在的比较 */
export type Comparison = {
  branch: string;
  /** 采用的话并到哪里；主稿是 "main" */
  into: string;
  /** 比较的是哪一份内容。采用时要带上，免得采用了作者没看过的 */
  stamp: string;
  /** 和开枝时相比改过的章节 */
  changed: Changed[];
  /** 调整过原有章节的顺序 */
  moved: boolean;
  /** 采用的话，上一级哪几章会变 */
  steps: Step[];
  /** 影响检查。chapterIds 是下一次要查的几章，more 是之后还剩几章；cut：改动太长，只带前面的去查 */
  impact: { chapterIds: string[]; more: number; checked: string[]; notes: (ImpactNote & { title: string })[]; cut: boolean };
};
/** 要记下的一条试读。cardId：读的是哪张试读卡，没有就是现在的样子；readingId：改以前记的那一条 */
export type Recording = Reply & { branch: string; cardId?: string; readingId?: string };
export type Adopting = Why & { branch: string; stamp: string; choices: Record<string, Choice> };
/** look：只看看是不是新书，不写入。ask：内容不一样时先问作者 */
export type OpenMode = "look" | "ask" | "update" | "copy";

const ExtractFile: z.ZodType<Extract> = z.object({
  happened: z.string(),
  changed: z.string(),
  characters: z.array(
    z.object({
      name: z.string(),
      aliases: z.array(z.string()),
      facts: z.array(z.object({ attr: z.string(), value: z.string(), quote: z.string() })),
      stateAtEnd: z.string(),
    }),
  ),
  threads: z.array(z.object({ desc: z.string(), action: z.enum(["planted", "mentioned", "resolved"]), quote: z.string() })),
});

type State = {
  book: string;
  tree: Tree;
  chapters: Chapter[];
  extracts: Map<string, Extract>;
  /** 每一章的资料是从哪一份正文整理出来的。写作时正文一直在变，资料先用旧的 */
  read: Record<string, string>;
  names: Names | null;
  corrections: Correction[];
  edits: Edit[];
  story: Story;
};

const extractName = (hash: string) => `extracts/${hash}.json`;
const isStale = ({ read, extracts }: Pick<State, "read" | "extracts">, { id, text }: Chapter) => extracts.has(id) && read[id] !== hashOf(text);

let lastId = 0;
/** 新章节的编号。不能和任何一条枝上的重复，所以用时间，不接着排 */
const newId = () => `c${(lastId = Math.max(lastId + 1, Date.now()))}`;
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i;

/** 书名变成文件夹名 */
function folderName(name: string): string {
  const safe = name.replace(/[\\/:*?"<>|\p{Cc}]/gu, "_").replace(/^[.\s]+|[.\s]+$/g, "").slice(0, 60);
  return safe === "" ? "未命名" : RESERVED.test(safe) ? `${safe}_` : safe;
}

/** 改名涉及的每一处。已经列出来的沿用，作者说过保留的不再列 */
function renameEdits(correction: Correction, { chapters, story, edits }: State): Edit[] {
  if (correction.op !== "name") return [];
  const own = edits.filter((e) => e.correctionId === correction.id);
  const settled = own.filter((e) => e.status !== "open");
  const old = [correction.who, ...(correction.former ?? [])].filter((name) => name !== correction.to);
  const others = story.characters.filter((c) => c.key !== correction.who).flatMap(namesOf);
  return [
    ...settled,
    ...chapters.flatMap(({ id, text }) =>
      findNames(text, old, [correction.to, ...others]).flatMap((start): Edit[] => {
        const inside = settled.some((e) => e.chapterId === id && start >= e.start && start < e.start + e.current.length);
        if (inside) return [];
        const current = [...old].sort((a, b) => b.length - a.length).find((name) => text.startsWith(name, start))!;
        const known = own.find((e) => e.status === "open" && e.chapterId === id && e.start === start && e.current === current);
        if (known) return [{ ...known, suggestion: correction.to }];
        return [
          {
            id: randomUUID(),
            correctionId: correction.id,
            chapterId: id,
            start,
            original: current,
            current,
            suggestion: correction.to,
            reason: "名字改了",
            status: "open",
          },
        ];
      }),
    ),
  ];
}

/** 这几处修改被别的改动盖掉了：改名的重新找，其余的要重新查那一章 */
function requeue(state: State, chapterId: string, lost: string[]): void {
  state.corrections = state.corrections.map((c) =>
    lost.includes(c.id) && c.op !== "name" && c.review !== "none"
      ? { ...c, review: "pending", checked: c.checked.filter((id) => id !== chapterId) }
      : c,
  );
}
function refreshRenames(state: State): void {
  for (const correction of state.corrections)
    if (correction.op === "name")
      state.edits = [...state.edits.filter((e) => e.correctionId !== correction.id), ...renameEdits(correction, state)];
}

/**
 * 稿子变了，记着位置的几处改法跟着挪。找不到的作废，那一章要重新查。
 * byHand：是作者自己写的。采用过或决定保留的句子被他改写，说明他已经看过，不用再查
 */
function follow(state: State, { byHand = false } = {}): void {
  const byChapter = Map.groupBy(state.edits, (e) => e.chapterId);
  let moved = byHand;
  state.edits = [...byChapter].flatMap(([chapterId, edits]) => {
    const result = reanchor(state.chapters.find((c) => c.id === chapterId)?.text, edits);
    const kept = new Set(result.edits.map((e) => e.id));
    const gone = edits.filter((e) => !kept.has(e.id) && !(byHand && e.status !== "open"));
    requeue(state, chapterId, gone.map((e) => e.correctionId));
    moved ||= result.edits.some((e, i) => e !== edits[i]) || result.lost.length > 0;
    return result.edits;
  });
  if (moved) refreshRenames(state);
}

/** 出现了归并时没见过的名字或伏笔。只有一章时没有可归并的 */
function needsMerge({ extracts, names }: Pick<State, "extracts" | "names">): boolean {
  const known = new Set([...(names?.characters ?? []), ...(names?.threads ?? [])].flatMap((group) => group.also));
  return (
    extracts.size > 1 &&
    [...extracts.values()].some(({ characters, threads }) => characters.some((c) => !known.has(c.name)) || threads.some((t) => !known.has(t.desc)))
  );
}

/** 还有哪几章没查 */
const remaining = (correction: Correction, { story, chapters }: State) =>
  correction.review === "pending" ? candidateChapters(correction, story, chapters).filter((id) => !correction.checked.includes(id)) : [];

/** 作者填的文件夹位置。从别处复制来的，前后可能带着引号 */
function parseFolder(input: string): string {
  const text = input.trim().replace(/^(["'])(.*)\1$/, "$2").replace(/^~(?=$|[\\/])/, homedir());
  if (!isAbsolute(text)) throw new UsageError(`请写完整的位置，例如 ${process.platform === "win32" ? "D:\\小说" : "/Users/你的名字/小说"}。`);
  return resolve(text);
}

/**
 * 存在本机的书。同一时间只做一件会改动文件的事。
 * settled：作者选定过这个位置。这时文件夹不见了，多半是硬盘没插好，不能当成一本书都没有
 */
export function openLibrary(root: string, { settled = false } = {}) {
  const needRoot = () => {
    if (settled && !fs.existsSync(root))
      throw new UsageError(`找不到放书的文件夹：${root}。如果在 U 盘或移动硬盘上，请插好后刷新页面。也可以在「设置」里换一个位置。`);
  };
  // 点开头的是复制到一半的
  const bookIds = () => (fs.existsSync(root) ? fs.readdirSync(root).filter((id) => !id.startsWith(".") && isBook(join(root, id))) : []);

  /** 刚写的、还没记进使用记录的一条。一直写的时候每分钟才记一次，最后写到多少要补上 */
  let waiting: { book: string; event: UsageEvent; at: string } | null = null;
  let wrote: { book: string; branch: string; at: number } | null = null;
  function catchUp(): void {
    if (waiting) record(waiting.book, waiting.event, waiting.at);
    waiting = null;
  }
  function note(book: string, event: UsageEvent): void {
    catchUp();
    wrote = null;
    record(book, event);
  }
  function noteWriting(book: string, event: UsageEvent & { type: "wrote" }): void {
    if (waiting && (waiting.book !== book || wrote?.branch !== event.branch)) catchUp();
    if (wrote?.book === book && wrote.branch === event.branch && Date.now() - wrote.at < LOG_EVERY) {
      waiting = { book, event, at: new Date().toISOString() };
      return;
    }
    waiting = null;
    wrote = { book, branch: event.branch, at: Date.now() };
    record(book, event);
  }

  let last: Promise<unknown> = Promise.resolve();
  let version = 0;
  function exclusive<T>(work: () => Promise<T>): Promise<T> {
    const result = last.then(work);
    last = result.catch(() => {});
    return result;
  }

  async function locate(id: string): Promise<string> {
    // 只认书架上真有的名字，不能用编号去读别的文件夹
    const known = fs.existsSync(root) && fs.readdirSync(root).includes(id);
    if (!known || !isBook(join(root, id))) throw new UsageError("找不到这本书。它可能被移走或改名了。");
    const book = join(root, id);
    // 上次切换到一半断了，接着换完
    const unfinished = readData(book, "switching.json", z.object({ to: z.string() }).nullable(), null);
    if (unfinished) await arrive(book, unfinished.to);
    return book;
  }

  const readTree = (book: string) => readData(book, "tree.json", Tree, EMPTY_TREE);
  const writeTree = (book: string, tree: Tree, options?: { backup: boolean }) => writeData(book, "tree.json", tree, options);
  const readCommissions = (book: string) => readData(book, "commissions.json", z.array(Commission), []);
  const readCorrections = (book: string) => readData(book, "corrections.json", z.array(Correction), []);

  /** 开枝时的正文不会变，记住最近用到的一份，不用每次都从存档里读 */
  let base: { commit: string; chapters: Chapter[] } | null = null;
  /** 正在写的这条枝新写了多少字 */
  async function writtenOn(book: string, tree: Tree, chapters: Chapter[]): Promise<number> {
    const branch = branchesOf(tree).find((b) => b.id === tree.current);
    if (!branch) return 0;
    if (base?.commit !== branch.baseCommit) base = { commit: branch.baseCommit, chapters: await chaptersAt(book, branch.baseCommit) };
    return writtenChars(base.chapters, chapters);
  }

  /** 离开现在这条枝之前：存档，记下它的进度 */
  async function leave({ book, tree, chapters, corrections, edits, read }: State): Promise<{ tree: Tree; progress: Progress }> {
    await archive(book, "自动存档");
    const reviews = Object.fromEntries(corrections.map(({ id, at, review, checked }) => [id, { at, review, checked }]));
    const progress = { edits, read, reviews };
    writeData(book, `branches/${tree.current}.json`, progress);
    const now = { written: await writtenOn(book, tree, chapters), savedAt: savedAt(book) };
    return { tree: amend(tree, "branch", tree.current, now), progress };
  }

  /** 换到另一条枝上。每一步都能重做，断在哪里，下次打开都从头再做一遍 */
  async function arrive(book: string, to: string): Promise<void> {
    writeData(book, "switching.json", { to });
    await checkout(book, refOf(to));
    const progress = readData(book, `branches/${to}.json`, Progress, NO_PROGRESS);
    const corrections = readCorrections(book).map((c): Correction => {
      const old = progress.reviews[c.id];
      if (old?.at === c.at) return { ...c, review: old.review, checked: old.checked };
      return { ...c, review: c.dismissed ? "done" : reviewOf(c), checked: [] }; // 在别的枝条上时改的，这边还没查过
    });
    const times = new Map(corrections.map((c) => [c.id, c.at]));
    const edits = progress.edits.filter((e) => e.status !== "open" || times.get(e.correctionId) === progress.reviews[e.correctionId]?.at);
    writeData(book, "corrections.json", corrections);
    writeData(book, "edits.json", edits);
    writeData(book, "read.json", progress.read);
    writeTree(book, { ...readTree(book), current: to });
    dropData(book, "switching.json");
    const state = await load(book);
    refreshRenames(state); // 改名要改的地方，按这条枝的正文重新找
    save(state);
  }

  function compose(state: Omit<State, "story">): Story {
    return composeStory(state.chapters, state.extracts, state.names, state.corrections);
  }

  /** 找出每一章的资料：先找和正文完全对得上的，没有再用以前的 */
  function findExtracts(book: string, chapters: Chapter[], { extracts, read }: Pick<State, "extracts" | "read">): void {
    for (const { id, text } of chapters) {
      extracts.delete(id);
      for (const hash of [hashOf(text), read[id]]) {
        const extract = hash && !extracts.has(id) && readData<Extract | null>(book, extractName(hash), ExtractFile, null);
        if (!extract) continue;
        extracts.set(id, extract);
        read[id] = hash;
      }
    }
  }

  const open = async (id: string) => load(await locate(id));
  function load(book: string): State {
    const chapters = readChapters(book);
    const found = {
      extracts: new Map<string, Extract>(),
      read: readData<Record<string, string>>(book, "read.json", z.record(z.string(), z.string()), {}),
    };
    findExtracts(book, chapters, found);
    const base = {
      book,
      tree: readTree(book),
      chapters,
      ...found,
      names: readData<Names | null>(book, "names.json", Names, null),
      corrections: readCorrections(book),
      edits: readData(book, "edits.json", z.array(Edit), []),
    };
    const state: State = { ...base, story: compose(base) };

    // 稿子可能从别处变过：恢复了存档，或者作者直接改了文件
    follow(state);
    return state;
  }

  function save({ book, corrections, edits, read }: State): void {
    writeData(book, "corrections.json", corrections, { backup: true });
    writeData(book, "edits.json", edits);
    writeData(book, "read.json", read);
  }

  const show = async (id: string, calls = 0) => present(id, await open(id), calls);
  async function present(id: string, state: State, calls = 0): Promise<BookView> {
    const { book, chapters, story, edits, corrections } = state;
    const now = { written: await writtenOn(book, state.tree, chapters), savedAt: savedAt(book) };
    const tree = amend(state.tree, "branch", state.tree.current, now);
    // 刚写满 300 字：马上记下来，之后再删掉也还是活枝
    const sprouted = branchesOf(tree).find((b) => b.id === tree.current && grow(b) !== b);
    if (sprouted) writeTree(book, amend(tree, "branch", sprouted.id, { status: "alive" }));
    const waiting = corrections.map((c) => ({ correction: c, left: remaining(c, state) })).filter(({ left }) => left.length > 0);
    const left = [...new Set(waiting.flatMap((o) => o.left))];
    version = Math.max(version + 1, Date.now());
    return {
      id,
      version,
      folder: book,
      savedAt: now.savedAt,
      branch: tree.current,
      branches: branchesOf(tree).map(grow).map(({ id, parentId, title, startChapterId, status, answer, hint, decision, written, savedAt }) => ({
        ...{ id, parentId, title, startChapterId, status, answer, hint, written, savedAt },
        reason: decision?.reason ?? null,
        basis: decision?.basis ?? null,
        readingIds: decision?.readingIds ?? [],
      })),
      questions: questionsOf(tree),
      ideas: tree.ideas,
      commissions: readCommissions(book),
      readings: tree.readings,
      cards: tree.cards,
      chapters,
      story,
      stale: chapters.filter((c) => c.text.trim() !== "" && isStale(state, c)).map((c) => c.id),
      edits,
      pending: {
        changes: waiting.map(({ correction }) => ({ id: correction.id, text: describeChange(correction, story) })),
        started: waiting.some(({ correction }) => correction.checked.length > 0),
        chapterIds: left.slice(0, MAX_REVISE_CHAPTERS),
        more: Math.max(left.length - MAX_REVISE_CHAPTERS, 0),
      },
      unmerged: needsMerge(state),
      calls,
    };
  }

  /** 记下一章的资料 */
  function keep(state: State, { id, text }: Chapter, extract: Extract): void {
    const hash = hashOf(text);
    state.extracts.set(id, extract);
    state.read[id] = hash;
    writeData(state.book, extractName(hash), extract);
  }

  /**
   * 改同一章里的几处，同时让这一章的其他几处和整理结果跟上。
   * carry：正文变了以后，这一章的整理结果怎么跟着变
   */
  function rewrite(
    state: State,
    chapterId: string,
    targets: { id: string; text: string }[],
    status: Edit["status"],
    carry: (extract: Extract, before: string, after: string) => Extract,
  ): void {
    const index = state.chapters.findIndex((c) => c.id === chapterId);
    const chapter = state.chapters[index]!;
    let after = chapter.text;
    let here = state.edits.filter((e) => e.chapterId === chapterId);
    for (const { id, text } of targets) {
      const result = replaceIn(after, here, id, text);
      after = result.text;
      here = result.edits.map((e) => (e.id === id ? { ...e, status } : e));
      requeue(state, chapterId, result.lost);
    }
    const extract = state.extracts.get(chapterId);
    if (extract && !isStale(state, chapter)) keep(state, { ...chapter, text: after }, carry(extract, chapter.text, after));
    state.chapters = state.chapters.with(index, { ...chapter, text: after });
    state.edits = [...state.edits.filter((e) => e.chapterId !== chapterId), ...here];
  }
  /** 改一处 */
  function rewriteOne(state: State, edit: Edit, text: string, status: Edit["status"]): void {
    const span = { start: edit.start, end: edit.start + edit.current.length };
    rewrite(state, edit.chapterId, [{ id: edit.id, text }], status, (extract, before, after) =>
      carryExtract(extract, before, after, span, text.length),
    );
    refreshRenames(state);
  }

  /** 先把现在的样子存档，再改稿子，改完再存一次 */
  async function change(state: State, message: string, work: () => void, from?: string): Promise<void> {
    await archive(state.book, "改动之前");
    work();
    writeChapters(state.book, state.chapters);
    save(state);
    await archive(state.book, message, from);
  }

  /** 页面以为自己在写哪条枝。别的窗口切换过，就不能往现在这条上写 */
  function stay({ tree }: State, branch: string): void {
    if (branch !== tree.current) throw new UsageError("这本书在另一个窗口里换到了另一条枝，刚写的几句还没保存。请先复制下来，再刷新页面。");
  }

  function known({ tree }: State, branch: string): void {
    if (branch !== MAIN && !branchesOf(tree).some((b) => b.id === branch)) throw new UsageError("找不到这条枝。请刷新页面再试。");
  }
  async function move(state: State, to: string): Promise<void> {
    const { tree } = await leave(state);
    writeTree(state.book, tree);
    await arrive(state.book, to);
  }

  /** 改树上的一条枝，或一个问题。里面有作者写的字，所以留备份 */
  const plant = (state: State, tree: Tree) => writeTree(state.book, (state.tree = tree), { backup: true });
  const asked = ({ tree }: State, questionId: string): Question => {
    const question = questionsOf(tree).find((q) => q.id === questionId);
    if (!question) throw new UsageError("找不到这个问题。请刷新页面再试。");
    return question;
  };
  const ideaOf = ({ tree }: State, ideaId: string): Idea => {
    const idea = tree.ideas.find((i) => i.id === ideaId);
    if (!idea) throw new UsageError("找不到这条灵感。请刷新页面再试。");
    return idea;
  };
  const branchOf = (state: State, id: string): Branch => {
    const branch = branchesOf(state.tree).find((b) => b.id === id);
    if (!branch) throw new UsageError("找不到这条枝。请刷新页面再试。");
    return branch;
  };
  /** 作者对一条枝的决定，理由不能空着 */
  function decide(state: State, id: string, status: "adopted" | "dead" | "parked", { basis, reason, readingIds = [] }: Why): Tree {
    const branch = branchOf(state, id);
    const text = reason.trim().replace(/\s+/g, " ");
    if (text === "" || text.length > MAX_ANSWER_CHARS) throw new UsageError(`写一句理由，最多 ${MAX_ANSWER_CHARS} 个字。`);
    const heard = basis === "reader" ? state.tree.readings.filter((r) => readingIds.includes(r.id)).map((r) => r.id) : [];
    if (basis === "reader" && heard.length === 0) throw new UsageError("选「读者反应」，要至少选一条试读记录。还没有，就先记一条。");
    const was = branch.status === "seed" || branch.status === "alive" ? grow(branch).status : branch.decision?.was;
    const decision = { basis, reason: text, readingIds: heard, at: new Date().toISOString(), was: was as "seed" | "alive" | undefined };
    return amend(state.tree, "branch", id, { status, decision });
  }

  /** 一条枝和它的上一级，现在各是什么样子 */
  async function versionsOf({ book, tree, chapters }: State, branch: Branch): Promise<Versions & { into: string; stamp: string }> {
    const into = targetOf(tree, branch.id);
    const now = (id: string) => (id === tree.current ? chapters : chaptersAt(book, refOf(id)));
    const shared = await lastShared(book, refOf(into), refOf(branch.id));
    const commits = [...new Set([branch.baseCommit, shared])];
    const [up, mine, ...bases] = await Promise.all([now(into), now(branch.id), ...commits.map((commit) => chaptersAt(book, commit))]);
    return { bases, up: up!, mine: mine!, into, stamp: hashOf(JSON.stringify([into, up, mine])) };
  }
  const impactName = (branch: string) => `impact/${branch}.json`;
  /** 采用之后，查到的几处还要留着给作者看，不再跟着内容作废 */
  const KEPT = "adopted";
  const readImpact = (book: string, branch: string, stamp: string): Impact => {
    const saved = readData<Impact | null>(book, impactName(branch), Impact, null);
    return saved?.stamp === stamp ? saved : { stamp, checked: [], notes: [] };
  };
  /** 主稿或某条枝的故事资料 */
  function storyOn(state: State, id: string, chapters: Chapter[]): Story {
    if (id === state.tree.current) return state.story;
    const found = { extracts: new Map<string, Extract>(), read: { ...readData(state.book, `branches/${id}.json`, Progress, NO_PROGRESS).read } };
    findExtracts(state.book, chapters, found);
    return compose({ ...state, chapters, ...found });
  }
  async function compare(state: State, id: string): Promise<Comparison> {
    const branch = branchOf(state, id);
    const { into, stamp, ...versions } = await versionsOf(state, branch);
    const { chapters: changed, moved } = changedSince(versions.bases[0]!, versions.mine);
    const steps = planAdoption(versions);
    const done = branch.status === "adopted";
    const { checked, notes } = readImpact(state.book, id, done ? KEPT : stamp);
    const left = done ? [] : chaptersAfter(versions, steps, storyOn(state, into, versions.up)).filter((c) => !checked.includes(c));
    // 作者已经改掉的那几句不再列
    const still = notes.flatMap((note) => {
      const { title, text } = versions.up.find((c) => c.id === note.chapterId) ?? { title: "", text: "" };
      if (text.startsWith(note.quote.text, note.quote.start)) return [{ ...note, title }];
      const quote = checkQuote(text, note.quote.text);
      return quote ? [{ ...note, title, quote }] : [];
    });
    const impact = {
      chapterIds: left.slice(0, MAX_IMPACT_CHAPTERS),
      more: Math.max(left.length - MAX_IMPACT_CHAPTERS, 0),
      ...{ checked, notes: still, cut: describeSteps(steps).cut },
    };
    return { branch: id, into, stamp, changed, moved, steps, impact };
  }
  const sameAsSeen = (now: string, seen: string) => {
    if (now !== seen) throw new NotYetError("稿子又变了。请再看一遍，然后决定要不要采用。");
  };

  /** 这几章整章换成枝条上的：整理结果、改法和查到哪里，也用枝条上的 */
  function takeOver(state: State, chapters: Chapter[], taken: string[], { edits, read, reviews }: Progress): void {
    const took = new Set(taken);
    const times = new Map(state.corrections.map((c) => [c.id, c.at]));
    const theirs = edits.filter((e) => took.has(e.chapterId) && (e.status !== "open" || times.get(e.correctionId) === reviews[e.correctionId]?.at));
    const ids = new Set(theirs.map((e) => e.id));
    state.edits = [...state.edits.filter((e) => !took.has(e.chapterId) && !ids.has(e.id)), ...theirs];
    state.corrections = state.corrections.map((c) => {
      const there = reviews[c.id];
      const seen = there?.at === c.at ? there.checked.filter((i) => took.has(i)) : [];
      return { ...c, checked: [...c.checked.filter((i) => !took.has(i)), ...seen] };
    });
    for (const id of taken) {
      if (read[id]) state.read[id] = read[id];
      else delete state.read[id];
    }
    state.chapters = chapters;
    findExtracts(state.book, chapters, state);
    follow(state);
    state.story = compose(state);
    refreshRenames(state);
  }

  /** 从开头读到 chapterId 这一章。资料也只写到这一章为止，后面的事不能提前说出来 */
  function upTo(state: State, chapterId: string): { chapters: Chapter[]; known: Known; story: string } {
    const chapters = state.chapters.slice(0, state.chapters.findIndex((c) => c.id === chapterId) + 1);
    if (chapters.length === 0) throw new UsageError("找不到这一章。请刷新页面再试。");
    const fresh = new Set(chapters.filter((c) => state.extracts.has(c.id) && !isStale(state, c)).map((c) => c.id));
    return { chapters, known: { fresh, story: state.story }, story: storyText(compose({ ...state, chapters }), fresh) };
  }

  const commissionOf = (book: string, commissionId: string): Commission => {
    const commission = readCommissions(book).find((c) => c.id === commissionId);
    if (!commission) throw new UsageError("找不到这一段。请刷新页面再试。");
    return commission;
  };
  /** 里面有作者写的回答，所以留备份 */
  function amendCommission(book: string, commissionId: string, change: Partial<Commission>): void {
    const all = readCommissions(book).map((c) => (c.id === commissionId ? { ...c, ...change } : c));
    writeData(book, "commissions.json", all, { backup: true });
  }
  /** AI 正在问或正在写的几段。同一段不能同时做两次 */
  const working = new Map<string, AbortController>();
  /** 占住这一段，做完放开。作者点了停下，就不等 AI 了，返回 null */
  async function workOn<T>(commissionId: string, work: (signal: AbortSignal) => Promise<T>): Promise<T | null> {
    needIdle(commissionId);
    const stop = new AbortController();
    working.set(commissionId, stop);
    const { signal } = stop;
    try {
      const halted = new Promise<null>((done) => signal.addEventListener("abort", () => done(null), { once: true }));
      return await Promise.race([work(signal), halted]);
    } catch (error) {
      if (signal.aborted) return null;
      throw error;
    } finally {
      working.delete(commissionId);
    }
  }
  function needIdle(commissionId: string): void {
    if (working.has(commissionId)) throw new NotYetError("AI 还没写完这一段。请等一会儿，再刷新页面。");
  }
  /** 问和写都要读那条枝上的稿子，所以得先在那条枝上 */
  function onSameBranch({ tree }: State, { branchId }: Commission): void {
    if (tree.current !== branchId) throw new UsageError("这一段是在另一条枝上请 AI 写的。请先切换到那条枝。");
  }

  /** 问一轮，或者问清楚了、列出要点 */
  async function interview(state: State, commission: Commission, enough: boolean, provider: Provider, style: string, signal?: AbortSignal): Promise<{ change: Partial<Commission>; calls: number }> {
    const { chapters, known, story } = upTo(state, commission.chapterId);
    const asked = asksOf(commission);
    const progress = { round: commission.rounds.length + 1, enough, left: asked.some((q) => q.left), asked: asked.map((q) => q.text) };
    const { value, replies } = await complete(provider, { ...buildInterviewRequest(chapters, commission, enough, known, story, style), signal }, interviewAnswer(chapters, progress));
    const more = pickAsks(value.questions, chapters, progress.asked).map((ask): Ask => ({ id: randomUUID().slice(0, 8), ...ask, answer: null, left: false }));
    const change: Partial<Commission> = more.length > 0 ? { rounds: [...commission.rounds, more] } : { status: "ready", points: pickPoints(value.points) };
    return { change, calls: callsOf(replies) };
  }

  /** 作者先答，AI 后说 */
  function needAnswer(question: Question): string {
    if (question.answer === null) throw new NotYetError("先写下你自己的答案，再往下走。");
    return question.answer;
  }
  function needPushRoom({ pushes }: Question): void {
    if (pushes.length >= MAX_PUSHES) throw new NotYetError(`同一个问题最多推 ${MAX_PUSHES} 次。可以开枝去写了。`);
  }

  /** 主稿或一条枝现在的样子，是哪一次存档。正在写的先存档 */
  async function commitOf(state: State, branch: string, message: string): Promise<string> {
    known(state, branch);
    if (branch === state.tree.current) await archive(state.book, message);
    return headOf(state.book, refOf(branch));
  }

  /** 主稿或一条枝现在的样子，和导出时用的文件名 */
  const versionOf = (id: string, branch?: string): Promise<{ name: string; chapters: Chapter[] }> =>
    exclusive(async () => {
      const state = await open(id);
      const { current } = state.tree;
      const which = branch ?? current;
      known(state, which);
      const title = branchesOf(state.tree).find((b) => b.id === which)?.title;
      return {
        name: `${id}${title ? `（${folderName(title)}）` : ""}`,
        chapters: which === current ? state.chapters : await chaptersAt(state.book, refOf(which)),
      };
    });

  const about = (state: State, correctionId: string) => {
    const correction = state.corrections.find((c) => c.id === correctionId);
    return correction ? describeChange(correction, state.story) : "改了一句";
  };
  const callsOf = (replies: AiReply[]) => replies.length;

  return {
    get root() {
      return root;
    },

    /**
     * 换一个地方放书。bring：把现在的书复制过去。原来的那份留着不动。返回带过去几本。
     * remember：把新位置记到设置里。没记成就不换，免得下次启动又回到原来的地方
     */
    relocate: (where: string, bring: boolean, remember: (folder: string) => void = () => {}): Promise<number> =>
      exclusive(async () => {
        if (bring) needRoot();
        const folder = parseFolder(where);
        const inside = relative(root, folder);
        if (inside === "") throw new UsageError("书已经放在这里了。");
        if (!inside.startsWith("..") && !isAbsolute(inside)) throw new UsageError("新的位置不能在现在这个文件夹里面。");
        try {
          fs.mkdirSync(folder, { recursive: true });
          const probe = join(folder, `.${randomUUID()}`);
          fs.writeFileSync(probe, "");
          fs.rmSync(probe);
        } catch (cause) {
          throw new UsageError(`这个位置写不进去：${folder}。请换一个。`, { cause });
        }
        const ids = bring ? bookIds() : [];
        const clash = ids.filter((id) => fs.existsSync(join(folder, id)));
        if (clash.length > 0) throw new UsageError(`那个文件夹里已经有${clash.map((id) => `《${id}》`).join("")}了。请换一个空文件夹。`);
        const copied: string[] = [];
        const undo = () => copied.forEach((path) => fs.rmSync(path, { recursive: true, force: true })); // 只清掉刚刚复制过去的
        try {
          for (const id of ids) {
            // 先复制成临时的名字，复制完整了才算一本书
            const temporary = join(folder, `.${id}.${process.pid}.tmp`);
            copied.push(temporary);
            await fs.promises.cp(join(root, id), temporary, { recursive: true, preserveTimestamps: true });
            fs.renameSync(temporary, join(folder, id));
            copied.push(join(folder, id));
          }
        } catch (cause) {
          undo();
          throw new UsageError("复制没有完成，可能是空间不够。书还在原来的位置，没有变化。", { cause });
        }
        try {
          remember(folder);
        } catch (error) {
          undo();
          throw error;
        }
        catchUp();
        [root, settled, base] = [folder, true, null];
        return ids.length;
      }),

    /** 导出使用记录。第一行是算好的三个数，后面一行一件事；书名换成编号 */
    usage: (): Promise<string> =>
      exclusive(async () => {
        catchUp();
        const books = bookIds().map((id) => readUsage(join(root, id)));
        const lines = [{ type: "summary", ...summarize(books) }, ...books.flatMap((events, i) => events.map((e) => ({ book: i + 1, ...e })))];
        return lines.map((line) => `${JSON.stringify(line)}\n`).join("");
      }),

    async list(): Promise<BookSummary[]> {
      needRoot();
      const books = await Promise.all(
        bookIds().map(async (id) => {
          const chapters = readChapters(join(root, id));
          const written = chapters.findLast((c) => c.text.trim() !== "");
          return { id, chapters: chapters.length, savedAt: savedAt(join(root, id)), tail: lastSentence(written?.text ?? "") };
        }),
      );
      return books.sort((a, b) => b.savedAt.localeCompare(a.savedAt));
    },

    view: (id: string) => exclusive(() => show(id)),

    /** 存下作者写的字。写到硬盘上才算完成 */
    write: (id: string, { branch, chapters: written, archive: when }: Writing) =>
      exclusive(async () => {
        const state = await open(id);
        stay(state, branch);
        const old = new Map(state.chapters.map((c) => [c.id, c]));
        const changed = written.some((c) => old.get(c.id) && fingerprint(c) !== fingerprint(old.get(c.id)!));
        if (written.some((c) => !old.has(c.id)))
          throw new UsageError("你正在写的这一章，在另一个窗口里删掉或合并了，刚写的几句还没保存。请先复制下来，再刷新页面。");
        // 别的窗口或记事本里也改过这一章：那一份先存档，两份都找得到
        if (written.some((c) => c.was !== fingerprint(old.get(c.id)!) && fingerprint(c) !== fingerprint(old.get(c.id)!))) await archive(state.book, "改动之前");
        if (written.length > 0) {
          const before = state.chapters;
          state.chapters = before.map((c) => {
            const next = written.find((w) => w.id === c.id);
            return next ? { id: c.id, title: next.title, text: next.text } : c;
          });
          writeChapters(state.book, state.chapters, before);
          findExtracts(state.book, state.chapters.filter((c) => written.some((w) => w.id === c.id)), state);
          follow(state, { byHand: true });
          state.story = compose(state);
          save(state);
        }
        const [latest] = await listArchives(state.book, 1);
        if (when || Date.now() - Date.parse(latest!.at) > ARCHIVE_EVERY) await archive(state.book, when === "manual" ? "手动存档" : "自动存档");
        const view = await present(id, state);
        if (changed) {
          const chars = view.chapters.reduce((sum, c) => sum + countChars(c.text), 0);
          noteWriting(state.book, { type: "wrote", branch, chars, added: view.branches.find((b) => b.id === branch)?.written ?? 0 });
        }
        if (when) catchUp();
        return view;
      }),

    /** 增删和调整章节 */
    arrange: (id: string, branch: string, how: Arrangement) =>
      exclusive(async () => {
        const state = await open(id);
        stay(state, branch);
        const { chapters } = state;
        const at = chapters.findIndex((c) => c.id === (how.action === "add" ? how.after : how.chapterId));
        const chapter = chapters[at];
        if (!chapter) throw new UsageError("找不到这一章。请刷新页面再试。");
        const { title, text } = chapter;

        switch (how.action) {
          case "add": {
            const isLast = at === chapters.length - 1;
            const added = { id: newId(), title: isLast ? nextTitle(title) : NEW_TITLE, text: text.match(/^[ \t\u3000]+/)?.[0] ?? "" };
            await change(state, "加了一章", () => (state.chapters = chapters.toSpliced(at + 1, 0, added)));
            break;
          }
          case "up":
          case "down": {
            const to = how.action === "up" ? at - 1 : at + 1;
            if (chapters[to]) await change(state, "调整章节顺序", () => (state.chapters = chapters.with(at, chapters[to]!).with(to, chapter)));
            break;
          }
          case "remove":
            if (chapters.length === 1) throw new UsageError("只剩这一章，不能删掉。可以清空里面的文字。");
            await change(state, `删掉「${title}」`, () => {
              state.chapters = chapters.toSpliced(at, 1);
              follow(state);
            });
            break;
          case "join": {
            const before = chapters[at - 1];
            if (!before) throw new UsageError("这是第一章，前面没有可以合并的章节。");
            await change(state, `把「${title}」并到上一章`, () => {
              const joined = joinChapters(before, chapter);
              const parts = [before, chapter].flatMap((c) => (isStale(state, c) ? [] : (state.extracts.get(c.id) ?? [])));
              const shift = joined.text.length - text.length;
              state.edits = state.edits.map((e) => (e.chapterId === chapter.id ? { ...e, chapterId: before.id, start: e.start + shift } : e));
              // 两章都查过，合起来才算查过
              state.corrections = state.corrections.map((c) => (c.checked.includes(chapter.id) ? c : { ...c, checked: c.checked.filter((i) => i !== before.id) }));
              state.chapters = chapters.toSpliced(at - 1, 2, joined);
              if (parts.length === 2) keep(state, joined, joinExtracts(parts));
              follow(state);
            });
            break;
          }
          case "split": {
            const [first, rest] = [text.slice(0, how.at), text.slice(how.at)];
            if (first.trim() === "" || rest.trim() === "") throw new UsageError("请先把光标放到下一章开头的位置，再分章。");
            const lead = rest.match(/^(\s*\n)?/)![0].length;
            const [line] = rest.slice(lead).split("\n", 1);
            const named = isChapterTitle(line!) ? line! : null;
            // 分开的地方正好有一行章名，就用它；它从正文里拿出来，不算丢字
            const skip = how.at + lead + (named === null ? 0 : named.length + 1);
            const later = { id: newId(), title: named?.trim() ?? NEW_TITLE, text: text.slice(skip) };
            await change(state, "分成两章", () => {
              state.edits = state.edits.map((e) => (e.chapterId === chapter.id && e.start >= skip ? { ...e, chapterId: later.id, start: e.start - skip } : e));
              state.corrections = state.corrections.map((c) => (c.checked.includes(chapter.id) ? { ...c, checked: [...c.checked, later.id] } : c));
              state.chapters = chapters.toSpliced(at, 1, { ...chapter, text: first.trimEnd() }, later);
              const [extract, source] = [state.extracts.get(chapter.id), state.read[chapter.id]];
              if (extract && source) {
                state.extracts.set(later.id, extract);
                state.read[later.id] = source;
              }
              follow(state);
            });
          }
        }
        return show(id);
      }),

    /** 打开一份稿子。同名的书已经在、内容又不一样时，先问作者，不擅自处理 */
    create: (name: string, chapters: Chapter[], mode: OpenMode = "ask") =>
      exclusive(async (): Promise<{ id: string; state: "new" | "same" | "different" | "updated" }> => {
        needRoot();
        let id = folderName(name);
        if (fs.existsSync(join(root, id))) {
          const book = isBook(join(root, id)) ? await locate(id) : join(root, id);
          const old = isBook(book) ? readChapters(book) : [];
          const onBranch = readTree(book).current !== MAIN;
          // 分章的方式和空行不同不要紧，字都一样就是同一份
          const plain = (all: Chapter[]) => all.map((c) => c.title + c.text).join("").replace(/\s/g, "");
          if (plain(old) === plain(chapters) || (onBranch && plain(await chaptersAt(book, refOf(MAIN))) === plain(chapters))) return { id, state: "same" };
          if ((mode === "ask" || mode === "look") && old.length > 0) return { id, state: "different" };
          if (mode === "update" && old.length > 0) {
            // 文件更新的是主稿，枝条不动
            if (onBranch) await move(load(book), MAIN);
            await archive(book, "改动之前");
            // 标题一样的还是同一章，它的资料和修改才对得上
            const free = readChapters(book);
            const updated = chapters.map((chapter) => {
              const at = free.findIndex((c) => c.title === chapter.title);
              return { ...chapter, id: at < 0 ? newId() : free.splice(at, 1)[0]!.id };
            });
            writeChapters(book, updated);
            await archive(book, "用新的文件更新稿子");
            return { id, state: "updated" };
          }
          const base = id;
          for (let n = 2; fs.existsSync(join(root, id)); n++) id = `${base}（${n}）`;
        }
        if (mode === "look") return { id, state: "new" };
        writeChapters(join(root, id), chapters);
        await archive(join(root, id), "打开稿子");
        return { id, state: "new" };
      }),

    /** 整理一章。没改过的章节用以前的结果，不再问 AI */
    async read(id: string, chapterId: string, provider: Provider): Promise<BookView> {
      const before = await exclusive(() => open(id));
      const chapter = before.chapters.find((c) => c.id === chapterId);
      if (!chapter) throw new UsageError("找不到这一章。");
      if (before.extracts.has(chapterId) && !isStale(before, chapter)) return exclusive(() => show(id));

      const parts = splitLong(chapter.text);
      const read = await Promise.all(
        parts.map(async (text, i) => {
          const part = parts.length > 1 ? `的第 ${i + 1} 部分，共 ${parts.length} 部分` : "";
          const { value, replies } = await complete(provider, buildReadRequest({ ...chapter, text }, part), ReadAnswer);
          return { extract: checkExtract(value, text), calls: callsOf(replies) };
        }),
      );
      return exclusive(async () => {
        // 等 AI 的时候作者可能又写了几句，或者换了枝条。读到的照样留着，对不上现在的正文就算旧的
        const state = await open(id);
        const now = state.chapters.find((c) => c.id === chapterId);
        const exact = !now || (state.extracts.has(chapterId) && !isStale(state, now));
        const found = joinExtracts(read.map((r) => r.extract));
        if (exact) writeData(state.book, extractName(hashOf(chapter.text)), found);
        else keep(state, chapter, found);
        writeData(state.book, "read.json", state.read);
        return show(id, read.reduce((sum, r) => sum + r.calls, 0));
      });
    },

    /** 认出各章里指同一个人、同一条伏笔的不同说法。没有新的说法就不用问 AI */
    async merge(id: string, provider: Provider): Promise<BookView> {
      const state = await exclusive(() => open(id));
      const { book, extracts, names } = state;
      if (!needsMerge(state)) return exclusive(() => show(id));
      const { value, replies } = await complete(provider, buildMergeRequest(extracts, names), MergeAnswer);
      return exclusive(async () => {
        const merged = toNames(value, extracts);
        // AI 漏掉的也记下来，免得下次又当成新的
        const listed = new Set([...merged.characters, ...merged.threads].flatMap((group) => group.also));
        for (const { characters, threads } of extracts.values()) {
          for (const { name } of characters) if (!listed.has(name)) listed.add(name) && merged.characters.push({ name, also: [name] });
          for (const { desc } of threads) if (!listed.has(desc)) listed.add(desc) && merged.threads.push({ desc, also: [desc] });
        }
        writeData(book, "names.json", merged);
        return show(id, callsOf(replies));
      });
    },

    /** 记下作者对故事资料的一处修改。不动稿子，也不调用 AI */
    correct: (id: string, next: Change) =>
      exclusive(async () => {
        const state = await open(id);
        const taken = (name: string, key?: string) => state.story.characters.find((c: Character) => c.key !== key && namesOf(c).includes(name));
        if (next.op === "name" && taken(next.to, next.who)) throw new UsageError(`已经有一个人物叫「${next.to}」了。`);
        const back = state.corrections.some((c) => c.op === "character" && next.op === "character" && c.who === next.who);
        if (next.op === "character" && next.to === "added" && !back && taken(next.who))
          throw new UsageError(`已经有一个人物叫「${next.who}」了。`);

        // 改名看稿子里有没有用上新名字，其余看有没有采用过
        const adopted = (cid: string) => {
          const old = state.corrections.find((c) => c.id === cid)!;
          if (old.op !== "name") return state.edits.some((e) => e.correctionId === cid && e.status === "adopted");
          const used = [old.to, ...(old.former ?? [])].filter((name) => name !== old.who);
          return state.chapters.some(({ text }) => used.some((name) => text.includes(name)));
        };
        const result = addCorrection(state.corrections, next, { id: randomUUID(), at: new Date().toISOString(), adopted });
        state.corrections = result.corrections;
        // 又改了一次名：上一次改过的几处要重新列出来
        const again = next.op === "name";
        state.edits = state.edits.filter((e) => e.correctionId !== result.replaced || (e.status === "adopted" && !again));
        state.story = compose(state);
        refreshRenames(state);
        save(state);
        return show(id);
      }),

    /** 作者说这处修改不影响稿子 */
    dismiss: (id: string, correctionId: string) =>
      exclusive(async () => {
        const state = await open(id);
        state.corrections = state.corrections.map((c) => (c.id === correctionId ? { ...c, review: "done", dismissed: true } : c));
        save(state);
        return show(id);
      }),

    /** 查一章，找出要跟着资料改的句子。只列出来，不改稿子 */
    async revise(id: string, chapterId: string, provider: Provider): Promise<BookView> {
      const before = await exclusive(() => open(id));
      const chapter = before.chapters.find((c) => c.id === chapterId);
      const asked = before.corrections.filter((c) => remaining(c, before).includes(chapterId));
      if (!chapter || asked.length === 0) return exclusive(() => show(id));

      const lines = asked.map((correction) => {
        const line = describeChange(correction, before.story);
        const character = correction.op === "fact" && before.story.characters.find((c) => c.key === correction.who);
        const also = character ? namesOf(character).filter((name) => name !== character.name) : [];
        return also.length > 0 ? `${line}（稿子里也叫：${also.join("、")}）` : line;
      });
      const changes = asked.map((c) => {
        const written = c.op === "fact" ? c.to!.value : c.op === "thread" ? c.to!.desc : c.op === "plot" ? c.to : "";
        return { id: c.id, added: countChars(written) };
      });
      const found: Omit<Edit, "id">[] = [];
      let calls = 0;
      let offset = 0;
      for (const text of splitLong(chapter.text)) {
        offset = chapter.text.indexOf(text, offset);
        const part = { ...chapter, text };
        const { value, replies } = await complete(provider, buildReviseRequest(part, lines), ReviseAnswer);
        found.push(...checkRevisions(value.items, part, offset, changes));
        calls += callsOf(replies);
        offset += text.length;
      }

      return exclusive(async () => {
        const state = await open(id);
        if (state.tree.current !== before.tree.current) return show(id, calls);
        // 等 AI 的时候，作者可能又改了资料或稿子：资料变了的不算数，句子挪了位置的重新找
        const still = asked.filter((a) => state.corrections.some((c) => c.id === a.id && describeChange(c, before.story) === describeChange(a, before.story)));
        const usable = found.filter((e) => still.some((c) => c.id === e.correctionId)).map((e) => ({ ...e, id: randomUUID() }));
        const { edits, lost } = reanchor(state.chapters.find((c) => c.id === chapterId)?.text, usable);
        const checked = still.filter((c) => !lost.includes(c.id)).map((c) => c.id);
        state.corrections = state.corrections.map((c) => (checked.includes(c.id) ? { ...c, checked: [...c.checked, chapterId] } : c));
        state.edits.push(...edits);
        save(state);
        return show(id, calls);
      });
    },

    /** 作者对一处改法的决定 */
    settleEdit: (id: string, editId: string, decision: EditAction) =>
      exclusive(async () => {
        const state = await open(id);
        const edit = state.edits.find((e) => e.id === editId);
        if (!edit) throw new UsageError("这一处已经变了。请看过最新的稿子，再决定要不要改。");
        const what = about(state, edit.correctionId);
        if (decision.action === "adopt") {
          if (edit.status === "adopted") return show(id);
          await change(state, `按故事资料改稿子：${what}`, () => rewriteOne(state, edit, decision.text, "adopted"));
        } else if (decision.action === "undo" && edit.status === "adopted") {
          await change(state, `撤回一处改动：${what}`, () => rewriteOne(state, edit, edit.original, "open"));
        } else {
          const status = decision.action === "keep" ? ("kept" as const) : ("open" as const);
          if (edit.status !== "adopted") state.edits = state.edits.map((e) => (e === edit ? { ...e, status } : e));
          save(state);
        }
        return show(id);
      }),

    /** 改名的几处一起采用。只换名字，不含别的改动 */
    adoptAll: (id: string, correctionId: string) =>
      exclusive(async () => {
        const state = await open(id);
        const correction = state.corrections.find((c) => c.id === correctionId);
        if (correction?.op !== "name") throw new UsageError("只有改名可以一起采用，其他改动要一处一处看。");
        await change(state, `按故事资料改稿子：${about(state, correctionId)}`, () => {
          const old = [correction.who, ...(correction.former ?? [])].filter((name) => name !== correction.to);
          const open = state.edits.filter((e) => e.correctionId === correctionId && e.status === "open");
          for (const [chapterId, edits] of Map.groupBy(open, (e) => e.chapterId)) {
            const targets = edits.map(({ id }) => ({ id, text: correction.to }));
            rewrite(state, chapterId, targets, "adopted", (extract, _, after) => renameExtract(extract, after, old, correction.to));
          }
          refreshRenames(state);
        });
        return show(id);
      }),

    archives: (id: string): Promise<Archive[]> => exclusive(async () => listArchives(await locate(id))),

    /** 回到以前的某次存档。现在的样子先存档，恢复之后还能再换回来 */
    restore: (id: string, archiveId: string) =>
      exclusive(async () => {
        const book = await locate(id);
        const target = (await listArchives(book)).find((a) => a.id === archiveId);
        if (!target) throw new UsageError("找不到这次存档。");
        const chapters = await chaptersAt(book, archiveId);
        await archive(book, "改动之前");
        writeChapters(book, chapters);
        const time = new Date(target.at).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
        await archive(book, `恢复到 ${time} 的存档`);
        save(load(book));
        return show(id);
      }),

    /** 找三个问题，记在提问时的那条枝上。读到 chapterId 这一章为止 */
    async ask(id: string, { branch, chapterId }: { branch: string; chapterId: string }, provider: Provider): Promise<{ view: BookView; dropped: DropReason[] }> {
      const state = await exclusive(() => open(id));
      stay(state, branch);
      const { chapters, known, story } = upTo(state, chapterId);
      const { questions, dropped, replies } = await findQuestions(chapters, provider, heardOn(state.tree, branch), known, story);
      return exclusive(async () => {
        const now = await open(id);
        const createdAt = new Date().toISOString();
        const found = questions.map((q): Question => ({
          ...{ kind: "question", id: randomUUID().slice(0, 8), parentId: branch, chapterId, ...q },
          ...{ status: "open", answer: null, pushes: [], createdAt },
        }));
        if (found.length > 0) plant(now, { ...now.tree, nodes: [...now.tree.nodes, ...found] });
        note(now.book, { type: "asked", branch, questionIds: found.map((q) => q.id) });
        return { view: await present(id, now, callsOf(replies)), dropped };
      });
    },

    /** 给几条灵感，挂在要灵感时的那条枝上。读到 chapterId 这一章为止。作者点了才给，不用先答 */
    async inspire(id: string, { branch, chapterId }: { branch: string; chapterId: string }, provider: Provider): Promise<BookView> {
      const state = await exclusive(() => open(id));
      stay(state, branch);
      const { chapters, known, story } = upTo(state, chapterId);
      const seen = ({ tree }: State) => [...tree.ideas.map((i) => i.text), ...branchesOf(tree).map((b) => b.title)];
      const { value, replies } = await complete(provider, buildIdeaRequest(chapters, seen(state), known, story), IdeaAnswer);
      return exclusive(async () => {
        const now = await open(id);
        const createdAt = new Date().toISOString();
        const found = pickIdeas(value.items, chapters, seen(now)).map((idea): Idea => ({
          ...{ id: randomUUID().slice(0, 8), parentId: branch, chapterId, ...idea, status: "open", createdAt },
        }));
        if (found.length > 0) plant(now, { ...now.tree, ideas: [...now.tree.ideas, ...found] });
        note(now.book, { type: "inspired", branch, ideaIds: found.map((i) => i.id) });
        return present(id, now, callsOf(replies));
      });
    },

    /** 这条灵感用不上，收起来。开过枝的不动 */
    skipIdea: (id: string, ideaId: string) =>
      exclusive(async () => {
        const state = await open(id);
        if (ideaOf(state, ideaId).status === "open") {
          plant(state, settleIdea(state.tree, ideaId, "skipped"));
          note(state.book, { type: "passed", ideaId });
        }
        return present(id, state);
      }),

    /** 请 AI 写一段。先问第一轮问题，不动笔。style 是作者在设置里定的写作风格 */
    async commission(id: string, { branch, chapterId, wish, length }: Ordering, provider: Provider, style = ""): Promise<BookView> {
      const said = wish.trim();
      if (said.length > MAX_WISH_CHARS) throw new UsageError(`想写什么，最多说 ${MAX_WISH_CHARS} 个字。`);
      if (length < 1 || length > DRAFT_LENGTHS.at(-1)!) throw new UsageError(`一次最多写 ${DRAFT_LENGTHS.at(-1)} 字。`);
      const state = await exclusive(() => open(id));
      stay(state, branch);
      const fresh: Commission = {
        ...{ id: randomUUID().slice(0, 8), branchId: branch, chapterId, wish: said, length },
        ...{ status: "asking", rounds: [], points: [], drafts: [], createdAt: new Date().toISOString() },
      };
      const { change, calls } = await interview(state, fresh, false, provider, style);
      return exclusive(async () => {
        const now = await open(id);
        // 这条枝上没写完的那一段收起来，不删
        const old = readCommissions(now.book).map((c) => (c.branchId === branch && c.status !== "used" ? { ...c, status: "dropped" as const } : c));
        writeData(now.book, "commissions.json", [...old, { ...fresh, ...change }], { backup: true });
        note(now.book, { type: "commissioned", branch, commissionId: fresh.id });
        return present(id, now, calls);
      });
    },

    /** 作者答完一轮。回答先存下来，再让 AI 看还有没有不清楚的 */
    async reply(id: string, { commissionId, answers, enough }: Replying, provider: Provider, style = ""): Promise<BookView> {
      needIdle(commissionId);
      const { state, commission } = await exclusive(async () => {
        const state = await open(id);
        const old = commissionOf(state.book, commissionId);
        onSameBranch(state, old);
        if (old.status !== "asking") throw new UsageError("这一段已经问清楚了。请刷新页面再试。");
        const rounds = settleRound(old, answers, enough, MAX_ANSWER_CHARS);
        amendCommission(state.book, commissionId, { rounds });
        return { state, commission: { ...old, rounds } };
      });
      const done = await workOn(commissionId, (signal) => interview(state, commission, enough, provider, style, signal));
      return exclusive(async () => {
        const { book } = await open(id);
        if (done && commissionOf(book, commissionId).status === "asking") amendCommission(book, commissionId, done.change);
        return show(id, done?.calls ?? 1); // 停下的那次，AI 可能已经在写了，也算一次
      });
    },

    /** 作者改要点 */
    setPoints: (id: string, commissionId: string, lines: string[]) =>
      exclusive(async () => {
        const state = await open(id);
        const old = commissionOf(state.book, commissionId);
        needIdle(commissionId);
        needClear(old);
        amendCommission(state.book, commissionId, { points: editPoints(old.points, lines), status: "ready" });
        return present(id, state);
      }),

    /** 照要点写一份草稿。没问清楚就不写；写好的和稿子分开存 */
    async draft(id: string, commissionId: string, provider: Provider, style = ""): Promise<BookView> {
      const { request, chapter } = await exclusive(async () => {
        const state = await open(id);
        const commission = commissionOf(state.book, commissionId);
        onSameBranch(state, commission);
        needClear(commission);
        const { chapters, known, story } = upTo(state, commission.chapterId);
        return { request: buildDraftRequest(chapters, commission, known, story, style), chapter: chapters.at(-1)! };
      });
      const done = await workOn(commissionId, (signal) => complete(provider, { ...request, signal }, draftAnswer));
      return exclusive(async () => {
        if (!done) return show(id, 1); // 停下的那次也算
        const { book } = await open(id);
        const text = tidyDraft(done.value.paragraphs, chapter.text);
        const draft = { id: randomUUID().slice(0, 8), text, after: fingerprint(chapter), usedIn: null, at: new Date().toISOString() };
        const { drafts, status } = commissionOf(book, commissionId);
        // 等 AI 的时候作者可能另起了一段，这一段收起来了：草稿照样留着，状态不变
        amendCommission(book, commissionId, { drafts: [...drafts, draft], status: status === "ready" || status === "drafted" ? "drafted" : status });
        note(book, { type: "drafted", commissionId, chars: countChars(text) });
        return show(id, callsOf(done.replies));
      });
    },

    /** 停下正在做的这一段 */
    halt: (commissionId: string): void => working.get(commissionId)?.abort(),

    /** 采用一份草稿：接在枝条里那一章的末尾。主稿不直接改 */
    useDraft: (id: string, { branch, commissionId, draftId }: { branch: string; commissionId: string; draftId: string }) =>
      exclusive(async () => {
        const state = await open(id);
        stay(state, branch);
        if (branch === MAIN) throw new NotYetError("AI 写的只能放进枝条。请先开一条枝。");
        const { branchId, chapterId, drafts } = commissionOf(state.book, commissionId);
        const draft = drafts.find((d) => d.id === draftId);
        if (!draft) throw new UsageError("找不到这份草稿。请刷新页面再试。");
        if (draft.usedIn !== null) throw new UsageError("这份草稿已经放进稿子了。放进去之前的样子，可以在「存档」里找到。");
        if (!lineage(state.tree, branch).includes(branchId)) throw new UsageError("这份草稿是在另一条枝上写的。请先切换到那条枝。");
        const chapter = state.chapters.find((c) => c.id === chapterId);
        if (!chapter) throw new UsageError("要接着写的那一章已经不在这里了。可以从草稿里复制需要的部分。");
        await change(state, "采用 AI 写的草稿", () => {
          const next = { ...chapter, text: appendDraft(state.chapters, chapterId, draft.text) };
          state.chapters = state.chapters.with(state.chapters.indexOf(chapter), next);
          findExtracts(state.book, [next], state);
          refreshRenames(state); // 草稿里还在用旧名字的，也列出来
        });
        amendCommission(state.book, commissionId, { status: "used", drafts: drafts.map((d) => (d === draft ? { ...d, usedIn: branch } : d)) });
        note(state.book, { type: "placed", branch, commissionId, chars: countWords(draft.text) });
        return show(id);
      }),

    /** 不要这一段了。问过的和写好的都留着 */
    dropCommission: (id: string, commissionId: string) =>
      exclusive(async () => {
        const state = await open(id);
        const { status } = commissionOf(state.book, commissionId);
        working.get(commissionId)?.abort();
        if (status !== "used") amendCommission(state.book, commissionId, { status: "dropped" });
        return present(id, state);
      }),

    /** 记下作者自己的问题 */
    ownQuestion: (id: string, { branch, chapterId, question }: { branch: string; chapterId: string; question: string }) =>
      exclusive(async () => {
        const state = await open(id);
        stay(state, branch);
        const text = question.trim().replace(/\s+/g, " ");
        if (text === "" || text.length > MAX_OWN_QUESTION) throw new UsageError(`写下你的问题，最多 ${MAX_OWN_QUESTION} 个字。`);
        const own: Question = {
          ...{ kind: "question", id: randomUUID().slice(0, 8), parentId: branch, chapterId, type: "own", question: text, quotes: [] },
          ...{ status: "open", answer: null, pushes: [], createdAt: new Date().toISOString() },
        };
        plant(state, { ...state.tree, nodes: [...state.tree.nodes, own] });
        note(state.book, { type: "own", questionId: own.id });
        return present(id, state);
      }),

    /** 作者的答案。写过之后还能改 */
    answer: (id: string, questionId: string, answer: string) =>
      exclusive(async () => {
        const state = await open(id);
        asked(state, questionId);
        const text = answer.trim();
        if (countWords(text) < MIN_ANSWER_CHARS) throw new UsageError(`答案至少 ${MIN_ANSWER_CHARS} 个字，标点不算。`);
        if (text.length > MAX_ANSWER_CHARS) throw new UsageError(`答案最多 ${MAX_ANSWER_CHARS} 个字。想写更多，可以开枝试写。`);
        plant(state, amend(state.tree, "question", questionId, { status: "answered", answer: text }));
        note(state.book, { type: "answered", questionId, chars: countChars(text) });
        return present(id, state);
      }),

    /** 对这个问题不感兴趣。答过的不动 */
    skip: (id: string, questionId: string) =>
      exclusive(async () => {
        const state = await open(id);
        if (asked(state, questionId).status === "open") {
          plant(state, amend(state.tree, "question", questionId, { status: "skipped" }));
          note(state.book, { type: "skipped", questionId });
        }
        return present(id, state);
      }),

    /** 推一把。没有答案时连服务商都不取，什么都不会发出去 */
    async push(id: string, questionId: string, kind: PushKind, choose: () => Provider): Promise<BookView> {
      const question = asked(await exclusive(() => open(id)), questionId);
      needAnswer(question);
      needPushRoom(question);
      const { value, replies } = await complete(choose(), buildPushRequest(question, kind), pushAnswer(question));
      return exclusive(async () => {
        const state = await open(id);
        const now = asked(state, questionId);
        needPushRoom(now); // 等 AI 的时候可能又推了几次
        const push = { kind, text: value.text.trim(), at: new Date().toISOString() };
        plant(state, amend(state.tree, "question", questionId, { pushes: [...now.pushes, push] }));
        note(state.book, { type: "pushed", questionId, kind });
        return present(id, state, callsOf(replies));
      });
    },

    /** 比较一条枝和开枝时、和上一级现在的样子。不改动任何东西 */
    compare: (id: string, branch: string): Promise<Comparison> => exclusive(async () => compare(await open(id), branch)),

    /** 影响检查：看后文的一章和这条枝对不对得上。只提醒，不改稿子 */
    async impact(id: string, { branch, chapterId, stamp }: { branch: string; chapterId: string; stamp: string }, provider: Provider): Promise<{ comparison: Comparison; calls: number }> {
      const { before, chapter } = await exclusive(async () => {
        const state = await open(id);
        const before = await compare(state, branch);
        const chapters = before.into === state.tree.current ? state.chapters : await chaptersAt(state.book, refOf(before.into));
        return { before, chapter: chapters.find((c) => c.id === chapterId) };
      });
      sameAsSeen(before.stamp, stamp);
      if (!chapter || !before.impact.chapterIds.includes(chapterId)) return { comparison: before, calls: 0 };

      const change = describeSteps(before.steps).text;
      const items: ImpactItem[] = [];
      let calls = 0;
      for (const text of splitLong(chapter.text)) {
        const { value, replies } = await complete(provider, buildImpactRequest(change, { ...chapter, text }), ImpactAnswer);
        items.push(...value.items);
        calls += callsOf(replies);
      }
      return exclusive(async () => {
        const state = await open(id);
        sameAsSeen((await compare(state, branch)).stamp, stamp);
        const { checked, notes } = readImpact(state.book, branch, stamp);
        const found = checkImpact(items, chapter);
        writeData(state.book, impactName(branch), { stamp, checked: [...new Set([...checked, chapterId])], notes: [...notes.filter((n) => n.chapterId !== chapterId), ...found] });
        return { comparison: await compare(state, branch), calls };
      });
    },

    /** 把一条枝并进上一级，然后停在上一级上。被换掉的旧内容在它的存档里 */
    adopt: (id: string, { branch, stamp, choices, ...why }: Adopting) =>
      exclusive(async () => {
        const before = await open(id);
        decide(before, branch, "adopted", why); // 理由没写，后面都不做
        const { title } = branchOf(before, branch);
        const versions = await versionsOf(before, branchOf(before, branch));
        const { into, up } = versions;
        sameAsSeen(versions.stamp, stamp);
        const { chapters, taken } = settle(versions, choices);
        if (JSON.stringify(chapters) === JSON.stringify(up)) throw new UsageError(`「${title}」和上一级相同，没有可以采用的改动。`);

        if (before.tree.current !== into) await move(before, into);
        const state = await open(id);
        const progress = readData(state.book, `branches/${branch}.json`, Progress, NO_PROGRESS);
        const adopting = () => {
          takeOver(state, chapters, taken, progress);
          plant(state, decide(state, branch, "adopted", why));
        };
        await change(state, `采用枝条：${title}`, adopting, refOf(branch));
        writeData(state.book, impactName(branch), { ...readImpact(state.book, branch, stamp), stamp: KEPT });
        return show(id);
      }),

    /** 以后再写。要写一句理由，过一阵子回来才知道当时怎么想的 */
    park: (id: string, branch: string, why: Why) =>
      exclusive(async () => {
        const state = await open(id);
        plant(state, decide(state, branch, "parked", why));
        return present(id, state);
      }),
    /** 这次不用，留作枯枝。字都留着 */
    wither: (id: string, branch: string, why: Why) =>
      exclusive(async () => {
        const state = await open(id);
        plant(state, decide(state, branch, "dead", why));
        return present(id, state);
      }),
    /** 恢复搁置的、枯掉的或采用过的枝条，重新算进来 */
    unpark: (id: string, branch: string) =>
      exclusive(async () => {
        const state = await open(id);
        const parked = branchOf(state, branch);
        if (parked.decision) {
          // 正在写的这一条，字数要现数，树上记的是上次离开时的
          const written = branch === state.tree.current ? await writtenOn(state.book, state.tree, state.chapters) : parked.written;
          const back = grow({ ...parked, written, status: parked.decision.was ?? "seed", decision: null });
          if (back.status === "seed") needSeedRoom(state.tree);
          plant(state, amend(state.tree, "branch", branch, back));
        }
        return present(id, state);
      }),

    /** 做试读卡要用的正文。suggested：枝条改过的章节，多半就是想给朋友看的 */
    cardFor: (id: string, branch: string): Promise<{ chapters: Chapter[]; suggested: string[] }> =>
      exclusive(async () => {
        const state = await open(id);
        known(state, branch);
        const { chapters } = branch === state.tree.current ? state : { chapters: await chaptersAt(state.book, refOf(branch)) };
        if (branch === MAIN) return { chapters, suggested: [] };
        const changed = changedSince(await chaptersAt(state.book, branchOf(state, branch).baseCommit), chapters).chapters;
        return { chapters, suggested: changed.flatMap(({ after }) => (after?.text.trim() ? [after.id] : [])) };
      }),

    /** 试读卡要发出去了：把这时的样子存档，以后才知道朋友读的是哪一份 */
    makeCard: (id: string, { branch, chapterIds }: { branch: string; chapterIds: string[] }) =>
      exclusive(async () => {
        const state = await open(id);
        const commit = await commitOf(state, branch, "做试读卡");
        if (chapterIds.length === 0) throw new UsageError("先选要给朋友看的章节。");
        const chapters = await chaptersAt(state.book, commit);
        const titles = chapterIds.map((chapterId) => chapters.find((c) => c.id === chapterId)?.title);
        if (!titles.every((title) => title !== undefined)) throw new UsageError("找不到这一章。请刷新页面再试。");
        const card = { id: randomUUID().slice(0, 8), branchId: branch, commit, titles, at: new Date().toISOString() };
        const again = state.tree.cards.some((c) => c.branchId === branch && c.commit === commit && c.titles.join("\n") === titles.join("\n"));
        if (!again) plant(state, { ...state.tree, cards: [...state.tree.cards, card] });
        return present(id, state);
      }),

    /** 记下朋友读完说了什么，或者改以前记的一条 */
    recordReading: (id: string, { branch, cardId, readingId, ...said }: Recording) =>
      exclusive(async () => {
        const state = await open(id);
        const reply = checkReading(said);
        const { readings, cards } = state.tree;
        const old = readings.find((r) => r.id === readingId);
        if (readingId !== undefined && !old) throw new UsageError("找不到这条试读记录。请刷新页面再试。");
        const card = cards.find((c) => c.id === cardId && c.branchId === branch);
        if (cardId !== undefined && !card) throw new UsageError("找不到这张试读卡。请刷新页面再试。");
        const commit = card?.commit ?? old?.commit ?? (await commitOf(state, branch, "记试读"));
        const reading = { id: randomUUID().slice(0, 8), branchId: branch, at: new Date().toISOString(), ...old, commit, ...reply };
        plant(state, { ...state.tree, readings: old ? readings.with(readings.indexOf(old), reading) : [...readings, reading] });
        return present(id, state);
      }),

    /** 从现在的样子开一条枝，然后就在上面写 */
    fork: (id: string, { branch, title, chapterId, questionId, hint, ideaId }: Forking) =>
      exclusive(async () => {
        const state = await open(id);
        stay(state, branch);
        const name = title.trim().replace(/\s+/g, " ");
        if (name === "" || name.length > MAX_BRANCH_NAME) throw new UsageError(`给这条枝起个名字，最多 ${MAX_BRANCH_NAME} 个字。`);
        const { book } = state;
        const from = questionId === undefined ? null : asked(state, questionId);
        const answer = from && needAnswer(from);
        if (from && from.parentId !== branch) throw new UsageError("这个问题是在另一条枝上提的。请刷新页面再试。");
        if (hint !== undefined && !from?.pushes.some((p) => p.text === hint)) throw new UsageError("找不到这句提示。请刷新页面再试。");
        const idea = ideaId === undefined ? null : ideaOf(state, ideaId);
        if (idea && idea.parentId !== branch) throw new UsageError("这条灵感是在另一条枝上要的。请刷新页面再试。");
        needSeedRoom(state.tree);
        const { tree, progress } = await leave(state);
        const node = randomUUID().slice(0, 8);
        const at = new Date().toISOString();
        const baseCommit = await fork(book, refOf(node));
        writeData(book, `branches/${node}.json`, progress);
        const grown: Branch = {
          ...{ kind: "branch", id: node, parentId: from?.id ?? branch, title: name, ref: `node/${node}`, baseCommit, startChapterId: chapterId },
          ...{ status: "seed", answer, hint: idea?.text ?? hint ?? null, decision: null, written: 0, savedAt: at, createdAt: at },
        };
        const next = { ...tree, nodes: [...tree.nodes, grown] };
        writeTree(book, idea ? settleIdea(next, idea.id, "used") : next, { backup: true });
        note(book, { type: "forked", branch: node, questionId: questionId ?? null, ideaId });
        await arrive(book, node);
        return show(id);
      }),

    /** 换到主稿或另一条枝 */
    open: (id: string, branch: string) =>
      exclusive(async () => {
        const state = await open(id);
        known(state, branch);
        if (branch !== state.tree.current) await move(state, branch);
        return show(id);
      }),

    /** 导出主稿或一条枝，默认是正在写的 */
    async exportText(id: string, branch?: string): Promise<{ name: string; text: string }> {
      const { name, chapters } = await versionOf(id, branch);
      return { name: `${name}.txt`, text: chapters.map(({ title, text }) => `${title}\n\n${text}\n`).join("\n") };
    },
    async exportWord(id: string, branch?: string): Promise<{ name: string; file: Uint8Array }> {
      const { name, chapters } = await versionOf(id, branch);
      return { name: `${name}.docx`, file: writeDocx(chapters) };
    },
  };
}
export type Library = ReturnType<typeof openLibrary>;
