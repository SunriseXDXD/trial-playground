import { type CSSProperties, type RefObject, useEffect, useMemo, useRef, useState } from "react";
import type { Arrangement, BookView } from "../src/book.ts";
import type { Commission, Draft } from "../src/commission.ts";
import { MAIN, MAX_SEEDS } from "../src/config.ts";
import { fitChapters, type Known } from "../src/manuscript.ts";
import type { LocatedQuote } from "../src/quotes.ts";
import type { SettingsView } from "../src/server/server.ts";
import type { Purpose } from "../src/settings.ts";
import type { Archive } from "../src/store.ts";
import { type Chapter, countChars } from "../src/text.ts";
import type { Idea, PushKind, Question, Reading } from "../src/tree.ts";
import * as api from "./api.ts";
import { Aim, Fork, Full, growth, Path, Tree } from "./Branches.tsx";
import { Converge } from "./Converge.tsx";
import { Archives, Consent, type Destination, Dialog, Export, FirstRead, timeOf } from "./dialogs.tsx";
import { Glass } from "./glass.tsx";
import { type Drafts, Guide, OWN, type Status } from "./Guide.tsx";
import { Manuscript } from "./Manuscript.tsx";
import { place, toAsked } from "./passages.ts";
import { MakeCard, Readers, ReadingList, Record } from "./Reading.tsx";
import { createSaver } from "./saver.ts";
import { ServicePicker } from "./ServicePicker.tsx";
import { Shelf } from "./Shelf.tsx";
import { StoryPanel } from "./Story.tsx";
import { Steps } from "./Steps.tsx";
import { stepOf } from "./steps.ts";
import { useStored } from "./stored.ts";
import { takeTurns } from "./turns.ts";
import { askKey, WISH, Writer } from "./Writer.tsx";

/** 看到哪里、写了一半的答案。只留在这个标签页里，关掉就清除；书、问题和答案都存在硬盘上 */
type Work = {
  /** 正在看的章节 */
  currentId: string;
  /** 找问题时读到哪一章为止。点出处只是翻过去看一眼，不改变它 */
  readToId: string;
  drafts: Drafts;
  calls: number;
};
/** 透镜压着的那一处。稿子会变，所以记的是哪句话，显示时再找位置 */
type Focus = { id: string; quote: LocatedQuote; marble: number | null; at: number };
type Asking = Destination & { scope: string; calls: string; onAgree: () => void; onRefuse: () => void };

type Props = {
  view: BookView;
  /** 刚导入的稿子 */
  first: boolean;
  /** 还没读出来，或者读不出来时为空，照样能写 */
  settings: SettingsView | null;
  theme: string;
  problem: string;
  /** 离开这本书之前，外面会先等它做完 */
  finish: RefObject<() => Promise<void>>;
  onProblem: (problem: string) => void;
  onView: (view: BookView) => void;
  onFirstDone: () => void;
  onTheme: () => void;
  onLeave: () => void;
  /** 打开设置 */
  onConfigure: () => void;
  onSettings: (settings: SettingsView) => void;
};

const TABS = ["引导", "故事资料", "让 AI 写"] as const;
const IDLE: Status = { kind: "idle", text: "" };
const AT_ONCE = 3; // 整理和检查时，同时读几章
const ONE_CALL = "调用 1 次，格式不对时重试 1 次";
const WRITING_CALLS = "每问一轮调用 1 次，写一份草稿调用 1 次，格式不对时各重试 1 次";
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
const note = (text: string): Status => ({ kind: "note", text });
const problemOf = (error: unknown): Status => ({ kind: "problem", text: messageOf(error) });

/** 同意过的服务商。刷新页面后重新询问 */
const agreed = new Set<string>();

/** 这次会发哪几章，说给作者听 */
function describeScope(chapters: Chapter[], known: Known): { text: string; tooLong: boolean } {
  try {
    const { sent, skipped, count } = fitChapters(chapters, known);
    const [first, last] = [chapters.indexOf(sent[0]!), chapters.indexOf(sent.at(-1)!)];
    const inRow = sent.length > 2 && last - first === sent.length - 1;
    const range = inRow ? `「${sent[0]!.title}」到「${sent.at(-1)!.title}」` : sent.map((c) => `「${c.title}」`).join("");
    const told = known.story.characters.length > 0 || known.story.plots.some((p) => p.read);
    const more = skipped.length > 0 ? `另有 ${skipped.length} 章没整理过，这次放不下，先不读。` : "";
    return { text: `会读${range}，共 ${count} 字${told ? "，以及故事资料" : ""}。${more}`, tooLong: false };
  } catch (error) {
    return { text: messageOf(error), tooLong: true };
  }
}

/** 章名里真正有意思的部分，用作背景的大字：“第三章 考试”取“考试”。只有编号时用书名 */
function backdropOf(title: string, bookName: string): string {
  const match = title.match(/^\s*第\S+?[章回节][\s：:、.．]*(.*)$/);
  return (match ? match[1]! : title).trim() || bookName;
}

/** 打开着的一本书 */
export function Desk({ view, first, settings, theme, problem, finish, onProblem, onView, onFirstDone, onTheme, onLeave, onConfigure, onSettings }: Props) {
  const { id, chapters } = view;
  const last = chapters.at(-1)!.id;
  const [work, setWork] = useStored<Work>(sessionStorage, `work:${id}`, {
    currentId: last,
    readToId: last,
    drafts: {},
    calls: 0,
  });
  const [tab, setTab] = useStored<(typeof TABS)[number]>(localStorage, "tab", "故事资料");
  const [open, setOpen] = useStored(localStorage, "guide", true);
  /** 第一次用，在右边一栏提醒该做哪一步 */
  const [beginner, setBeginner] = useStored(localStorage, "beginner", true);
  const [guideStatus, setGuideStatus] = useState(IDLE);
  const [storyStatus, setStoryStatus] = useState(IDLE);
  const [ideaStatus, setIdeaStatus] = useState(IDLE);
  const [penStatus, setPenStatus] = useState(IDLE);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [focus, setFocus] = useState<Focus | null>(null);
  const [asking, setAsking] = useState<Asking | null>(null);
  const [archives, setArchives] = useState<Archive[] | null>(null);
  /** 正在导出主稿还是哪条枝 */
  const [exporting, setExporting] = useState<string | null>(null);
  /** 正在看主稿还是哪条枝的试读 */
  const [listing, setListing] = useState<string | null>(null);
  /** 正在做试读卡，或者记一条试读 */
  const [trial, setTrial] = useState<{ kind: "card" | "record"; branch: string; reading?: Reading } | null>(null);
  const [page, setPage] = useState<"text" | "tree" | "converge">("text");
  /** 收拢页比较长在哪里的枝条，先看哪一条 */
  const [converging, setConverging] = useState<{ parentId: string; first: string | null } | null>(null);
  /** 正在开枝：从哪个问题、哪条灵感开，为哪份草稿开，或者直接开 */
  const [forking, setForking] = useState<{ question?: Question; idea?: Idea; placing?: { commission: Commission; draft: Draft } } | null>(null);
  const [droppedNote, setDroppedNote] = useState("");
  const [pushing, setPushing] = useState<{ id: string; status: Status } | null>(null);
  const [aim, setAim] = useState<{ id: string; at: number } | null>(null);
  const [landing, setLanding] = useState<"top" | "end">("end");
  const [locked, setLocked] = useState(false);
  const [unsaved, setUnsaved] = useState<string | null>(null);
  const [archived, setArchived] = useState(0);
  const stopped = useRef(false);
  const box = useRef<HTMLTextAreaElement>(null);

  /** 最新的那份。等 AI 或等保存的时候，画面上的可能已经旧了 */
  const latest = useRef(view);
  if (view.version > latest.current.version) latest.current = view;
  const show = (next: BookView) => {
    if (next.version > latest.current.version) latest.current = next;
    onView(next);
  };

  /** 没存上的字是在哪条枝上写的 */
  const writingOn = useRef(view.branch);
  const failing = useRef(false);
  const [saver] = useState(() =>
    createSaver(async (written, archive) => {
      const branch = written.length > 0 ? writingOn.current : latest.current.branch;
      show(await api.saveBook(id, { branch, chapters: written, archive }));
    }, (reason) => {
      failing.current = reason !== null;
      setUnsaved(reason);
      if (reason === null) onProblem(""); // 又写了起来，前面那句提醒就看过了
    }),
  );
  const write = (chapter: Chapter) => {
    if (saver.pending().length === 0) writingOn.current = latest.current.branch;
    const before = latest.current.chapters.find((c) => c.id === chapter.id);
    if (before) saver.write(chapter, before);
  };

  useEffect(() => {
    finish.current = () => saver.flush("auto");
    const rest = () => {
      const chapters = saver.pending();
      return JSON.stringify({ branch: chapters.length > 0 ? writingOn.current : latest.current.branch, chapters, archive: "auto" });
    };
    const keep = () => api.saveOnLeave(id, rest());
    const leave = (event: BeforeUnloadEvent) => {
      // 一直没存上，或者太多、关页面时发不完：先拦一下
      if (saver.pending().length === 0 || (!failing.current && api.fitsOnLeave(rest()))) return;
      event.preventDefault();
      saver.flush().catch(() => {});
    };
    const key = (event: globalThis.KeyboardEvent) => {
      if (event.key.toLowerCase() !== "s" || !(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey) return;
      event.preventDefault();
      if (!event.isComposing) saver.flush("manual").then(() => setArchived(Date.now()), () => {});
    };
    window.addEventListener("beforeunload", leave);
    window.addEventListener("pagehide", keep);
    window.addEventListener("keydown", key);
    return () => {
      finish.current = async () => {};
      window.removeEventListener("beforeunload", leave);
      window.removeEventListener("pagehide", keep);
      window.removeEventListener("keydown", key);
    };
  }, []);
  useEffect(() => {
    if (archived === 0) return;
    const timer = setTimeout(() => setArchived(0), 2500);
    return () => clearTimeout(timer);
  }, [archived]);

  // 在枝条上时，整个页面换一种颜色的玻璃，免得写错地方
  useEffect(() => {
    document.documentElement.dataset.place = view.branch === MAIN ? "main" : "branch";
    return () => void delete document.documentElement.dataset.place;
  }, [view.branch]);

  // 四步都走过一遍，以后打开别的书也不再提醒
  const learned = stepOf(view) === 4;
  useEffect(() => {
    if (learned) setBeginner(false);
  }, [learned]);

  const finding = guideStatus.kind === "finding";
  const busy = finding || [ideaStatus, penStatus].some((s) => s.kind === "finding") || progress !== null;

  // 换了文件或恢复了存档之后，原来看的那一章可能不在了
  const exists = (chapterId: string) => chapters.some((c) => c.id === chapterId);
  const current = chapters.find((c) => c.id === work.currentId) ?? chapters.at(-1)!;
  const readToId = exists(work.readToId) ? work.readToId : last;
  const upToHere = useMemo(() => chapters.slice(0, chapters.findIndex((c) => c.id === readToId) + 1), [chapters, readToId]);
  const scope = useMemo(() => {
    const fresh = view.story.plots.filter((p) => p.read && !view.stale.includes(p.chapterId)).map((p) => p.chapterId);
    return describeScope(upToHere, { fresh: new Set(fresh), story: view.story });
  }, [upToHere, view.story, view.stale]);
  /** 征得同意时说的：会发出去哪几章 */
  const sending = scope.text.replace(/^会读|。.*$/g, "");
  const drafts = work.drafts ?? {}; // 以前的版本没有这一项
  const questions = useMemo(
    () => toAsked(view.questions, view.branch).map((q) => ({ ...q, quotes: q.quotes.map((quote) => place(chapters, quote) ?? quote) })),
    [view.questions, view.branch, chapters],
  );

  const marks = useMemo(() => {
    const asked = questions.flatMap(({ marble, quotes }) =>
      marble === null ? [] : quotes.flatMap((q) => (q.chapterId === current.id ? (place(chapters, q) ?? []) : [])).map(({ start, end }) => ({ start, end, marble })),
    );
    const edits = view.edits.filter((e) => e.status === "open" && e.chapterId === current.id);
    return [...asked, ...edits.map((e) => ({ start: e.start, end: e.start + e.current.length, marble: -1 }))];
  }, [questions, view.edits, chapters, current.id]);

  const focused = useMemo(() => {
    if (!focus || focus.quote.chapterId !== current.id) return null;
    const edit = view.edits.find((e) => focus.id === `edit:${e.id}`);
    const spot = edit ? { start: edit.start, end: edit.start + edit.current.length } : place(chapters, focus.quote);
    return spot && { start: spot.start, end: spot.end, marble: focus.marble, at: focus.at };
  }, [focus, view.edits, chapters, current.id]);

  const jump = (focusId: string, quote: LocatedQuote, marble: number | null = null) => {
    if (exists(quote.chapterId)) setWork((w) => ({ ...w, currentId: quote.chapterId }));
    setFocus({ id: focusId, quote, marble, at: Date.now() });
    setPage("text");
  };
  const turnTo = (chapterId: string, where: "top" | "end" = "top") => {
    setFocus(null);
    setPage("text");
    setLanding(where);
    setWork((w) => ({ ...w, currentId: chapterId, readToId: chapterId }));
  };

  /** 要把稿子发出去之前：问清楚会发给谁，没同意过就先征得同意 */
  const withConsent = async (purpose: Purpose, scope: string, calls: string, report: (status: Status) => void, run: (ai: api.Ai) => Promise<void>) => {
    report(IDLE);
    try {
      const target = await api.checkService(purpose);
      const ai = { agreedTo: target.destination };
      if (agreed.has(target.destination)) return await run(ai);
      setAsking({
        ...target,
        scope,
        calls,
        onAgree: () => {
          agreed.add(target.destination);
          setAsking(null);
          run(ai);
        },
        onRefuse: () => {
          setAsking(null);
          report(note("已取消，没有发送任何内容。"));
        },
      });
    } catch (error) {
      report(problemOf(error));
    }
  };

  const count = (calls: number) => setWork((w) => ({ ...w, calls: w.calls + calls }));

  const find = async (ai: api.Ai) => {
    setGuideStatus({ kind: "finding", text: "正在读稿子，大约一两分钟。你可以继续写。" });
    setDroppedNote("");
    try {
      await saver.flush();
      const { branch, questions: old } = latest.current;
      const found = await api.findQuestions(id, branch, readToId, ai);
      show(found.view);
      count(found.view.calls);
      setDroppedNote(found.droppedNote);
      const fresh = found.view.questions.filter((q) => q.type !== "own" && old.every((o) => o.id !== q.id)).length;
      const none = "这一章暂时没找到好问题。换一章试试，或者写下你自己的问题。";
      const elsewhere = found.view.branch === branch ? "" : `已放在${nameOf(branch)}里。`;
      setGuideStatus(note(fresh === 0 ? none : `找到 ${fresh} 个问题。${elsewhere || "挑一个，先答一句。"}`));
    } catch (error) {
      setGuideStatus(problemOf(error));
    }
  };

  const inspire = async (ai: api.Ai) => {
    setIdeaStatus({ kind: "finding", text: "正在读稿子，大约一两分钟。你可以继续写。" });
    try {
      await saver.flush();
      const { branch, ideas: old } = latest.current;
      const next = await api.inspire(id, branch, readToId, ai);
      show(next);
      count(next.calls);
      const fresh = next.ideas.length - old.length;
      setIdeaStatus(note(fresh > 0 ? `想到 ${fresh} 种，用虚线挂在${nameOf(branch)}下面。点一种，就能开枝去写。` : "这次没想到合适的。可以再点一次，或者换一章试试。"));
    } catch (error) {
      setIdeaStatus(problemOf(error));
    }
  };

  /** 先让 AI 问第一轮 */
  const commission = async (wish: string, length: number, ai: api.Ai) => {
    setPenStatus({ kind: "finding", text: "正在读稿子，想想要问你什么。大约一两分钟，你可以继续写。" });
    try {
      await saver.flush();
      const { branch } = latest.current;
      const next = await api.commission(id, { branch, chapterId: readToId, wish, length }, ai);
      show(next);
      count(next.calls);
      draft(WISH, null);
      setPenStatus(IDLE);
    } catch (error) {
      setPenStatus(problemOf(error));
    }
  };
  const commissionNow = (commissionId: string) => latest.current.commissions.find((c) => c.id === commissionId);
  /** 答完一轮。问清楚了，列出要点就接着写，不用再点 */
  const reply = async ({ id: commissionId, rounds }: Commission, answers: Record<string, string | null>, enough: boolean, ai: api.Ai) => {
    setPenStatus({ kind: "finding", text: "正在看你的回答。" });
    try {
      await saver.flush();
      const next = await api.replyTo(id, { commissionId, answers, enough }, ai);
      show(next);
      count(next.calls);
      for (const ask of rounds.at(-1)!) draft(askKey(ask), null);
      const now = commissionNow(commissionId);
      if (now?.status === "ready" && now.branchId === latest.current.branch) return await writeDraft(commissionId, ai);
      const halted = now?.status === "asking" && now.rounds.length === rounds.length;
      setPenStatus(halted ? note("已停下，你的回答都在。刚才那次可能已经计费。") : IDLE);
    } catch (error) {
      setPenStatus(problemOf(error));
    }
  };
  const writeDraft = async (commissionId: string, ai: api.Ai) => {
    setPenStatus({ kind: "finding", text: "问清楚了，正在照要点写，大约几分钟。要点不对，就点「停下」。" });
    try {
      await saver.flush();
      const before = commissionNow(commissionId)?.drafts.length ?? 0;
      const next = await api.writeDraft(id, commissionId, ai);
      show(next);
      count(next.calls);
      const done = (commissionNow(commissionId)?.drafts.length ?? 0) > before;
      setPenStatus(note(done ? "写好了。" : "已停下，没有留下草稿。刚才那次可能已经计费。"));
    } catch (error) {
      setPenStatus(problemOf(error));
    }
  };

  const push = async (questionId: string, kind: PushKind, ai: api.Ai) => {
    const report = (status: Status) => setPushing({ id: questionId, status });
    report({ kind: "finding", text: "正在想。你可以继续写。" });
    try {
      const next = await api.pushQuestion(id, questionId, kind, ai);
      show(next);
      count(next.calls);
      report(IDLE);
    } catch (error) {
      report(problemOf(error));
    }
  };

  /** 几章同时做。有一章出错，或作者点了停下，就不再做后面的 */
  const each = async (ids: string[], work: (chapterId: string) => Promise<BookView>) => {
    stopped.current = false;
    setProgress({ done: 0, total: ids.length });
    const next = async (chapterId: string) => {
      await saver.flush();
      if (stopped.current) return;
      const done = await work(chapterId);
      show(done);
      count(done.calls);
      setProgress((p) => p && { ...p, done: p.done + 1 });
    };
    await takeTurns(ids, AT_ONCE, next, () => stopped.current);
  };

  const read = async (chapterIds: string[], ai: api.Ai) => {
    setStoryStatus({ kind: "finding", text: "正在整理故事资料，你可以继续写" });
    try {
      await each(chapterIds, (chapterId) => api.readChapter(id, chapterId, ai));
      if (stopped.current) return setStoryStatus(note("已停下。整理好的都已保存，随时可以继续。"));
      const merged = await api.mergeStory(id, ai);
      show(merged);
      count(merged.calls);
      setStoryStatus(note("整理好了。"));
    } catch (error) {
      setStoryStatus(problemOf(error));
    } finally {
      setProgress(null);
    }
  };

  const revise = async (ai: api.Ai) => {
    const { chapterIds } = latest.current.pending;
    const known = new Set(latest.current.edits.map((e) => e.id));
    const found = new Set<string>();
    setStoryStatus({ kind: "finding", text: "正在找需要修改的句子" });
    try {
      await each(chapterIds, async (chapterId) => {
        const done = await api.reviseChapter(id, chapterId, ai);
        for (const edit of done.edits) if (!known.has(edit.id)) found.add(edit.id);
        return done;
      });
      const result = found.size > 0 ? `找到 ${found.size} 处。点「采用」后，稿子才会修改。` : "没有找到需要修改的句子。";
      setStoryStatus(note(stopped.current ? "已停下。找到的列在下面。" : result));
    } catch (error) {
      setStoryStatus(problemOf(error));
    } finally {
      setProgress(null);
    }
  };

  const tell = (error: unknown) => onProblem(messageOf(error));
  /** 不用 AI 的操作：改资料、采用、恢复、换枝条。先存完刚写的，做完之前不能写。成功了返回新的样子 */
  const act = async (work: () => Promise<BookView>): Promise<BookView | null> => {
    setLocked(true);
    try {
      onProblem("");
      await saver.flush();
      const done = await work();
      show(done);
      if (progress === null) setStoryStatus(IDLE);
      return done;
    } catch (error) {
      tell(error);
      return null;
    } finally {
      setLocked(false);
    }
  };
  const did = async (work: () => Promise<BookView>) => (await act(work)) !== null;

  const arrange = async (how: Arrangement) => {
    const old = latest.current.chapters;
    const done = await act(() => api.arrangeChapters(id, latest.current.branch, how));
    if (!done) return;
    const added = done.chapters.find((c) => old.every((o) => o.id !== c.id));
    if (added) return turnTo(added.id, how.action === "add" ? "end" : "top");
    // 删掉或并走的那一章不在了，看它前面的一章
    const gone = old.findIndex((o) => done.chapters.every((c) => c.id !== o.id));
    if (gone >= 0) turnTo((done.chapters[gone - 1] ?? done.chapters[0]!).id);
  };
  /** 换枝条。还停在同一章；AI 正在查的是原来那条枝，不再往下查 */
  const switchTo = async (work: () => Promise<BookView>): Promise<boolean> => {
    stopped.current = true;
    if (!(await act(work))) return false;
    // 「找到 3 个问题」说的是刚才那条枝
    setGuideStatus((status) => (status.kind === "finding" ? status : IDLE));
    setIdeaStatus((status) => (status.kind === "finding" ? status : IDLE));
    setPenStatus((status) => (status.kind === "finding" ? status : IDLE));
    setDroppedNote("");
    return true;
  };
  const goTo = async (work: () => Promise<BookView>) => {
    if (await switchTo(work)) setPage("text");
  };
  /** 去收拢页。先存完刚写的，比较的才是现在的样子 */
  const converge = (parentId: string, first: string | null = null) =>
    saver.flush().then(() => {
      setConverging({ parentId, first });
      setPage("converge");
    }, tell);
  const nameOf = (branch: string) => {
    const title = latest.current.branches.find((b) => b.id === branch)?.title;
    return title ? `「${title}」` : "主稿";
  };
  const draft = (key: string, text: string | null) =>
    setWork((w) => {
      const { [key]: _, ...rest } = w.drafts ?? {};
      return { ...w, drafts: text === null ? rest : { ...rest, [key]: text } };
    });
  /** 看一个问题：回到提它的那条枝，在引导里翻到它 */
  const seeQuestion = async ({ id: questionId, parentId }: Question) => {
    if (parentId !== view.branch) await goTo(() => api.openBranch(id, parentId));
    setPage("text");
    setTab("引导");
    setOpen(true);
    setAim({ id: questionId, at: Date.now() });
  };
  /** 看一句原文。它在别的枝条上时，先换过去 */
  const seeQuote = async (branch: string, focusId: string, quote: LocatedQuote) => {
    if (branch !== view.branch && !(await switchTo(() => api.openBranch(id, branch)))) return;
    const now = place(latest.current.chapters, quote) ?? quote; // 章节拆过以后，这句可能在别的章里
    setWork((w) => ({ ...w, currentId: now.chapterId }));
    jump(focusId, now);
  };
  /** 把草稿放进正在写的这条枝，然后翻到它开头的地方 */
  const useDraft = async ({ id: commissionId, chapterId }: Commission, { id: draftId, text }: Draft) => {
    const done = await act(() => api.useDraft(id, { branch: latest.current.branch, commissionId, draftId }));
    if (!done) return;
    const chapter = done.chapters.find((c) => c.id === chapterId)!;
    const [first] = text.split("\n", 1);
    const start = chapter.text.lastIndexOf(first!);
    turnTo(chapterId, "end");
    setFocus({ id: `draft:${draftId}`, quote: { chapterId, start, end: start + first!.length, text: first! }, marble: null, at: Date.now() });
    setPenStatus(note(`草稿已接在「${chapter.title}」后面。`));
  };
  const askToWrite = (run: (ai: api.Ai) => Promise<void>) => withConsent("think", `${sending}，加上你写的要求${settings?.style ? "、回答和写作风格" : "和回答"}，`, WRITING_CALLS, setPenStatus, run);
  const openBranch = (branch: string) => (branch === view.branch ? setPage("text") : goTo(() => api.openBranch(id, branch)));
  const download = (branch: string, format: "docx" | "txt") =>
    saver.flush().then(() => Object.assign(document.createElement("a"), { href: api.exportUrl(id, branch, format), download: "" }).click(), tell);

  const picker = settings && (
    <ServicePicker
      settings={settings}
      disabled={busy}
      onSettings={onConfigure}
      onChoose={(service) => {
        // 还没填过地址的，先去填
        if (service === "custom" && settings.custom.baseURL === "") onConfigure();
        api.changeSettings({ service }).then(onSettings, tell);
      }}
    />
  );
  const total = chapters.reduce((sum, c) => sum + countChars(c.text), 0);
  const glyphs = backdropOf(current.title, id);
  const onBranch = view.branches.find((b) => b.id === view.branch);
  const pinned = page === "text" && onBranch && (onBranch.answer ?? onBranch.hint) !== null ? { answer: onBranch.answer, hint: onBranch.hint } : null;
  const seeds = view.branches.filter((b) => b.status === "seed");

  const readers = {
    ...{ readings: view.readings, cards: view.cards, nameOf },
    onCard: (branch: string) => setTrial({ kind: "card", branch }),
    onRecord: (branch: string, reading?: Reading) => setTrial({ kind: "record", branch, reading }),
  };

  return (
    <Readers value={readers}>
      <div className="desk" data-guide={open} data-page={page} data-aim={pinned ? (pinned.answer && pinned.hint ? 2 : 1) : undefined}>
        <div className="backdrop" aria-hidden="true" style={{ "--count": [...glyphs].length } as CSSProperties}>
          {glyphs}
        </div>

        <Manuscript
          {...{ marks, landing, locked, box }}
          hidden={page !== "text"}
          branch={view.branch}
          chapter={current}
          focus={focused}
          draftOf={saver.draft}
          onWrite={write}
        />
        {page === "tree" && (
          <Tree
            chapters={chapters}
            branch={view.branch}
            branches={view.branches}
            questions={view.questions}
            ideas={view.ideas}
            scope={scope}
            status={ideaStatus}
            onInspire={() => withConsent("think", `${sending}${view.branches.length > 0 ? "和枝条的名字" : ""}`, ONE_CALL, setIdeaStatus, inspire)}
            onIdea={(idea) => setForking({ idea })}
            onSource={(idea) => seeQuote(idea.parentId, `idea:${idea.id}`, idea.quote)}
            onSkipIdea={(ideaId) => act(() => api.skipIdea(id, ideaId))}
            onOpen={openBranch}
            onQuestion={seeQuestion}
            onConverge={converge}
            onExport={setExporting}
            onPark={(branch, why) => act(() => api.parkBranch(id, branch, why))}
            onUnpark={(branch) => act(() => api.unparkBranch(id, branch))}
          />
        )}
        {page === "converge" && converging && (
          <Converge
            {...{ view, drafts }}
            {...converging}
            onOpen={openBranch}
            onQuestion={seeQuestion}
            onSee={(into, { chapterId, quote }) => seeQuote(into, `impact:${chapterId}:${quote.start}`, { chapterId, ...quote })}
            onPut={(branch, as, why) => act(() => (as === "dead" ? api.witherBranch : api.parkBranch)(id, branch, why))}
            onRestore={(branch) => act(() => api.unparkBranch(id, branch))}
            onAdopt={(adopting) => switchTo(() => api.adoptBranch(id, adopting))}
            onConsent={withConsent}
            onCalls={count}
            onDraft={draft}
          />
        )}
        <Path
          branch={view.branch}
          branches={view.branches}
          questions={view.questions}
          onTree={page === "tree"}
          onOpen={openBranch}
          onQuestion={seeQuestion}
          onFork={() => setForking({})}
          onShowTree={() => setPage(page === "tree" ? "text" : "tree")}
        />
        {pinned && <Aim key={view.branch} {...pinned} />}

        {page !== "converge" && (
          <Shelf
            {...{ chapters, questions, theme, onTheme, onLeave, onConfigure }}
            bookName={id}
            currentId={page === "text" ? current.id : null}
            onTurn={turnTo}
            onArrange={arrange}
            onSplit={(chapterId) => arrange({ action: "split", chapterId, at: box.current!.selectionStart })}
            onArchives={() =>
              saver
                .flush("auto")
                .then(() => api.listArchives(id))
                .then(({ archives }) => setArchives(archives), tell)
            }
            onExport={() => setExporting(view.branch)}
            onReadings={() => setListing(view.branch)}
          />
        )}

        {page === "converge" ? null : open ? (
          <Glass className="panel guide" role="complementary" aria-label={tab}>
            <header>
              <div role="tablist" className="switch" aria-label="右边显示什么">
                {TABS.map((name) => (
                  <button key={name} type="button" role="tab" aria-selected={tab === name} onClick={() => setTab(name)}>
                    {name}
                  </button>
                ))}
              </div>
              <button type="button" className="quiet" onClick={() => setOpen(false)}>
                收起
              </button>
            </header>
            <div className="scroll" key={tab}>
              {beginner && <Steps questions={view.questions} branches={view.branches} onClose={() => setBeginner(false)} />}
              {tab === "引导" ? (
                <Guide
                  {...{ chapters, questions, scope, picker, drafts, aim, pushing, droppedNote }}
                  branches={view.branches}
                  focusId={focus?.id ?? null}
                  status={guideStatus}
                  onFind={() => withConsent("think", sending, ONE_CALL, setGuideStatus, find)}
                  onFocus={jump}
                  onDraft={draft}
                  onOwn={async (question) => {
                    const known = new Set(latest.current.questions.map((q) => q.id));
                    const done = await act(() => api.askOwn(id, latest.current.branch, current.id, question));
                    const own = done?.questions.find((q) => !known.has(q.id));
                    if (!own) return;
                    draft(OWN, null);
                    draft(own.id, ""); // 记下来之后，接着就答
                  }}
                  onAnswer={async (questionId, answer) => {
                    if (await act(() => api.answerQuestion(id, questionId, answer))) draft(questionId, null);
                  }}
                  onSkip={async (questionId) => {
                    if (focus?.id.startsWith(`${questionId}#`)) setFocus(null);
                    await act(() => api.skipQuestion(id, questionId));
                  }}
                  onPush={(questionId, kind) =>
                    withConsent(
                      "think",
                      "这个问题、你写的答案和引用的原文",
                      "调用 1 次，提示不合格时重试 1 次",
                      (status) => setPushing({ id: questionId, status }),
                      (ai) => push(questionId, kind, ai),
                    )
                  }
                  onFork={(question) => setForking({ question })}
                  onOpen={openBranch}
                  onConverge={converge}
                />
              ) : tab === "让 AI 写" ? (
                <Writer
                  {...{ chapters, scope, picker, drafts, nameOf }}
                  allowed={settings && settings.aiWrites}
                  styled={!!settings?.style}
                  branch={view.branch}
                  chapter={upToHere.at(-1)!}
                  commissions={view.commissions}
                  focusId={focus?.id ?? null}
                  status={penStatus}
                  onAllow={() => api.changeSettings({ aiWrites: true }).then(onSettings, (error) => setPenStatus(problemOf(error)))}
                  onStart={(wish, length) => askToWrite((ai) => commission(wish, length, ai))}
                  onDraft={draft}
                  onReply={(which, answers, enough) => askToWrite((ai) => reply(which, answers, enough, ai))}
                  onWrite={({ id: commissionId }, points) =>
                    askToWrite(async (ai) => {
                      if (!(await act(() => api.setPoints(id, commissionId, points)))) return;
                      draft(`points:${commissionId}`, null);
                      await writeDraft(commissionId, ai);
                    })
                  }
                  onStop={({ id: commissionId }) => api.stopWriting(id, commissionId).catch(tell)}
                  onUse={(which, piece) => (view.branch === MAIN ? setForking({ placing: { commission: which, draft: piece } }) : useDraft(which, piece))}
                  onDrop={async ({ id: commissionId }) => {
                    if (await act(() => api.dropCommission(id, commissionId))) setPenStatus(IDLE);
                  }}
                  onFocus={jump}
                />
              ) : (
                <StoryPanel
                  {...{ view, progress, picker }}
                  focusId={focus?.id ?? null}
                  status={storyStatus}
                  onRead={(ids) =>
                    withConsent("read", `要整理的 ${ids.length} 章`, `大约调用 ${ids.length + 1} 次`, setStoryStatus, (ai) => read(ids, ai))
                  }
                  onStop={() => {
                    stopped.current = true;
                    setStoryStatus({ kind: "finding", text: "正在停下，先读完手上这几章" });
                  }}
                  onRevise={() => {
                    const { length } = view.pending.chapterIds;
                    withConsent("think", `可能需要修改的 ${length} 章`, `大约调用 ${length} 次`, setStoryStatus, revise);
                  }}
                  onChange={(change) => did(() => api.correctStory(id, change))}
                  onDismiss={(correctionId) => act(() => api.dismissChange(id, correctionId))}
                  onSettle={(edit, decision) => act(() => api.settleEdit(id, edit.id, decision))}
                  onAdoptAll={(correctionId) => act(() => api.adoptAll(id, correctionId))}
                  onQuote={jump}
                  onEdit={(edit) => {
                    const { chapterId, start, current } = edit;
                    jump(`edit:${edit.id}`, { chapterId, start, end: start + current.length, text: current });
                  }}
                  onChapter={turnTo}
                />
              )}
            </div>
          </Glass>
        ) : (
          <button type="button" className="glass reopen" onClick={() => setOpen(true)}>
            {tab}
          </button>
        )}

        {(unsaved || problem) && (
          <div className="glass notice" role="alert">
            <p>{unsaved ? `刚写的还没存上，正在重试。${unsaved}` : problem}</p>
            {!unsaved && (
              <button type="button" className="quiet" onClick={() => onProblem("")}>
                知道了
              </button>
            )}
          </div>
        )}
        <Glass className="tally" bezel={18} strength={60} frost={6}>
          <span>
            {chapters.length} 章，{total} 字
          </span>
          {onBranch && <span>{growth(onBranch)}</span>}
          <span>
            {unsaved ? "没存上" : `${archived > 0 ? "已存档" : "已保存"} ${timeOf(view.savedAt)}`}
          </span>
          {progress && progress.total > 0 && (tab !== "故事资料" || !open) && (
            <span>
              正在读 {progress.done} / {progress.total} 章
            </span>
          )}
          {work.calls > 0 && <span>AI 已调用 {work.calls} 次</span>}
        </Glass>

        {first && (
          <FirstRead
            bookName={id}
            chapters={chapters.length}
            chars={total}
            settings={settings}
            picker={picker}
            onAgree={(destination) => {
              agreed.add(destination);
              onFirstDone();
              setTab("故事资料");
              setOpen(true);
              read(view.story.unread, { agreedTo: destination });
            }}
            onRefuse={onFirstDone}
          />
        )}
        {asking && <Consent {...asking} />}
        {forking &&
          (seeds.length >= MAX_SEEDS ? (
            <Full
              seeds={seeds}
              onOpen={(branch) => {
                setForking(null);
                openBranch(branch);
              }}
              onPark={(branch, why) => act(() => api.parkBranch(id, branch, why))}
              onClose={() => setForking(null)}
            />
          ) : (
            <Fork
              from={nameOf(forking.idea?.parentId ?? view.branch)}
              chapter={chapters.find((c) => c.id === (forking.idea ?? forking.placing?.commission)?.chapterId)?.title ?? (forking.idea ? undefined : current.title)}
              question={forking.question ?? null}
              idea={forking.idea ?? null}
              draft={forking.placing?.draft.text ?? null}
              onDone={async (title, hint) => {
                const { question, idea, placing } = forking;
                const chapterId = (idea ?? placing?.commission)?.chapterId ?? current.id;
                setForking(null);
                const done = await switchTo(async () => {
                  // 灵感是在别的枝条上要的，就从那条上开
                  if (idea && idea.parentId !== latest.current.branch) show(await api.openBranch(id, idea.parentId));
                  return api.forkBranch(id, { branch: latest.current.branch, title, chapterId, questionId: question?.id, hint, ideaId: idea?.id });
                });
                if (done && placing) await useDraft(placing.commission, placing.draft);
                else if (done && idea) turnTo(chapterId, "end");
                else if (done) setPage("text");
              }}
              onClose={() => setForking(null)}
            />
          ))}
        {exporting && (
          <Export
            name={nameOf(exporting)}
            onDone={(format) => {
              setExporting(null);
              download(exporting, format);
            }}
            onClose={() => setExporting(null)}
          />
        )}
        {listing && (
          <Dialog title={`请朋友试读${nameOf(listing)}`} onClose={() => setListing(null)}>
            <ReadingList branch={listing} />
            <div className="actions">
              <button type="button" className="button" onClick={() => setListing(null)}>
                关闭
              </button>
            </div>
          </Dialog>
        )}
        {trial?.kind === "card" && (
          <MakeCard
            bookName={id}
            branch={trial.branch}
            currentId={current.id}
            load={(branch) => saver.flush().then(() => api.cardFor(id, branch))}
            onCopied={async (branch, chapterIds) => show(await api.makeCard(id, branch, chapterIds))}
            onClose={() => setTrial(null)}
          />
        )}
        {trial?.kind === "record" && (
          <Record
            branch={trial.branch}
            reading={trial.reading}
            onDone={async (recording) => {
              await saver.flush();
              show(await api.recordReading(id, recording));
              setTrial(null);
            }}
            onClose={() => setTrial(null)}
          />
        )}
        {archives && (
          <Archives
            archives={archives}
            folder={view.folder}
            busy={busy}
            onRestore={(archiveId) => {
              setArchives(null);
              act(() => api.restoreArchive(id, archiveId));
            }}
            onClose={() => setArchives(null)}
          />
        )}
      </div>
    </Readers>
  );
}
