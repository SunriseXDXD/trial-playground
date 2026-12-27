import { type CSSProperties, type RefObject, useEffect, useMemo, useRef, useState } from "react";
import type { Purpose, ServiceInfo, ServiceOptions } from "../src/ai/services.ts";
import type { Arrangement, BookView } from "../src/book.ts";
import { MAIN } from "../src/config.ts";
import { fitChapters } from "../src/manuscript.ts";
import { type LocatedQuote, locateQuote } from "../src/quotes.ts";
import type { Archive } from "../src/store.ts";
import { type Chapter, countChars } from "../src/text.ts";
import * as api from "./api.ts";
import { Fork, Path, Tree } from "./Branches.tsx";
import { Archives, Consent, type Destination, FirstRead, timeOf } from "./dialogs.tsx";
import { Glass } from "./glass.tsx";
import { type AskedQuestion, Guide, type Status } from "./Guide.tsx";
import { Manuscript } from "./Manuscript.tsx";
import { createSaver } from "./saver.ts";
import { isIncomplete, ServicePicker } from "./ServicePicker.tsx";
import { Shelf } from "./Shelf.tsx";
import { StoryPanel } from "./Story.tsx";
import { useStored } from "./stored.ts";

/** 看到哪里、问到了哪些问题。只留在这个标签页里，关掉就清除；书本身存在硬盘上 */
type Work = {
  /** 正在看的章节 */
  currentId: string;
  /** 找问题时读到哪一章为止。点出处只是翻过去看一眼，不改变它 */
  readToId: string;
  questions: AskedQuestion[];
  droppedNote: string;
  calls: number;
};
/** 透镜压着的那一处。稿子会变，所以记的是哪句话，显示时再找位置 */
type Focus = { id: string; quote: LocatedQuote; marble: number | null; at: number };
type Asking = Destination & { scope: string; calls: string; onAgree: () => void; onRefuse: () => void };

type Props = {
  view: BookView;
  /** 刚导入的稿子 */
  first: boolean;
  services: ServiceInfo[];
  theme: string;
  problem: string;
  /** 离开这本书之前，外面会先等它做完 */
  finish: RefObject<() => Promise<void>>;
  onProblem: (problem: string) => void;
  onView: (view: BookView) => void;
  onFirstDone: () => void;
  onTheme: () => void;
  onLeave: () => void;
};

const TABS = ["引导", "故事资料"] as const;
const IDLE: Status = { kind: "idle", text: "" };
const AT_ONCE = 3; // 整理和检查时，同时读几章
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
const note = (text: string): Status => ({ kind: "note", text });
const problemOf = (error: unknown): Status => ({ kind: "problem", text: messageOf(error) });

/** 同意过的服务商。刷新页面后重新询问 */
const agreed = new Set<string>();

/** 这次会发哪几章，说给作者听 */
function describeScope(chapters: Chapter[]): { text: string; tooLong: boolean } {
  try {
    const { sent, skipped, count } = fitChapters(chapters);
    const [first, last] = [sent[0]!, sent.at(-1)!];
    const range = first === last ? `「${last.title}」` : `「${first.title}」到「${last.title}」`;
    return { text: `会读${range}，共 ${count} 字。${skipped.length > 0 ? "更早的章节放不下，这次不读。" : ""}`, tooLong: false };
  } catch (error) {
    return { text: messageOf(error), tooLong: true };
  }
}

/** 章名里真正有意思的部分，用作背景的大字：“第三章 考试”取“考试” */
function backdropOf(title: string): string {
  const match = title.match(/^\s*第(\S+?)[章回节][\s：:、.．]*(.*)$/);
  return (match ? match[2] || match[1]! : title).trim();
}

/** 引用现在在哪里。这句话已经改掉时为空 */
function place(chapters: Chapter[], quote: LocatedQuote): LocatedQuote | null {
  const text = chapters.find((c) => c.id === quote.chapterId)?.text ?? "";
  if (text.startsWith(quote.text, quote.start)) return quote;
  const span = locateQuote(text, quote.text);
  return span && { ...quote, ...span };
}

/** 打开着的一本书 */
export function Desk({ view, first, services, theme, problem, finish, onProblem, onView, onFirstDone, onTheme, onLeave }: Props) {
  const { id, chapters } = view;
  const last = chapters.at(-1)!.id;
  const [work, setWork] = useStored<Work>(sessionStorage, `work:${id}`, {
    currentId: last,
    readToId: last,
    questions: [],
    droppedNote: "",
    calls: 0,
  });
  const [choice, setChoice] = useStored<ServiceOptions>(sessionStorage, "service", { service: "claude" });
  const [tab, setTab] = useStored<(typeof TABS)[number]>(localStorage, "tab", "故事资料");
  const [open, setOpen] = useStored(localStorage, "guide", true);
  const [guideStatus, setGuideStatus] = useState(IDLE);
  const [storyStatus, setStoryStatus] = useState(IDLE);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [focus, setFocus] = useState<Focus | null>(null);
  const [asking, setAsking] = useState<Asking | null>(null);
  const [archives, setArchives] = useState<Archive[] | null>(null);
  const [page, setPage] = useState<"text" | "tree">("text");
  const [forking, setForking] = useState(false);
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

  const finding = guideStatus.kind === "finding";
  const busy = finding || progress !== null;

  // 换了文件或恢复了存档之后，原来看的那一章可能不在了
  const exists = (chapterId: string) => chapters.some((c) => c.id === chapterId);
  const current = chapters.find((c) => c.id === work.currentId) ?? chapters.at(-1)!;
  const readToId = exists(work.readToId) ? work.readToId : last;
  const upToHere = useMemo(() => chapters.slice(0, chapters.findIndex((c) => c.id === readToId) + 1), [chapters, readToId]);
  const scope = useMemo(() => describeScope(upToHere), [upToHere]);
  const { questions } = work;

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
    if (isIncomplete(choice)) return report({ kind: "problem", text: "请先填好地址和模型名称。" });
    try {
      const target = await api.checkService(choice, purpose);
      const ai = { service: choice, agreedTo: target.destination };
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
          report(note("没有同意，什么都没有发送。"));
        },
      });
    } catch (error) {
      report(problemOf(error));
    }
  };

  const count = (calls: number) => setWork((w) => ({ ...w, calls: w.calls + calls }));

  const find = async (ai: api.Ai) => {
    setGuideStatus({ kind: "finding", text: "正在读稿子，通常要等一两分钟。你可以继续写。" });
    try {
      await saver.flush();
      const { chapters } = latest.current;
      const readable = chapters.slice(0, chapters.findIndex((c) => c.id === readToId) + 1);
      const found = await api.findQuestions({ chapters: fitChapters(readable).sent, asked: questions.map((q) => q.question), ...ai });
      count(found.calls);
      const { droppedNote } = found;
      setWork((w) => {
        if (found.questions.length === 0) return { ...w, droppedNote };
        const old = w.questions.map((q) => ({ ...q, marble: null }));
        return { ...w, droppedNote, questions: [...found.questions.map((q, i) => ({ ...q, marble: i })), ...old] };
      });
      const none = "这一章暂时没找到好问题。换一章试试。";
      const { length } = found.questions;
      setGuideStatus(note(length === 0 ? none : `找到 ${length} 个问题。点出处，可以看它在稿子里的位置。`));
    } catch (error) {
      setGuideStatus(problemOf(error));
    }
  };

  /** 几章同时做。有一章出错，或作者点了停下，就不再做后面的 */
  const each = async (ids: string[], work: (chapterId: string) => Promise<BookView>) => {
    stopped.current = false;
    setProgress({ done: 0, total: ids.length });
    const queue = [...ids];
    const errors: unknown[] = [];
    const worker = async () => {
      while (queue.length > 0 && errors.length === 0 && !stopped.current) {
        try {
          await saver.flush();
          const done = await work(queue.shift()!);
          show(done);
          count(done.calls);
          setProgress((p) => p && { ...p, done: p.done + 1 });
        } catch (error) {
          errors.push(error);
        }
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, worker));
    if (errors.length > 0) throw errors[0];
  };

  const read = async (chapterIds: string[], ai: api.Ai) => {
    setStoryStatus({ kind: "finding", text: "正在整理故事资料，你可以继续写" });
    try {
      await each(chapterIds, (chapterId) => api.readChapter(id, chapterId, ai));
      if (stopped.current) return setStoryStatus(note("停下了。整理好的都留着，随时可以接着整理。"));
      const merged = await api.mergeStory(id, ai);
      show(merged);
      count(merged.calls);
      setStoryStatus(note("整理好了。点任何一条就能改。"));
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
    setStoryStatus({ kind: "finding", text: "正在找稿子里要跟着改的句子" });
    try {
      await each(chapterIds, async (chapterId) => {
        const done = await api.reviseChapter(id, chapterId, ai);
        for (const edit of done.edits) if (!known.has(edit.id)) found.add(edit.id);
        return done;
      });
      const result = found.size > 0 ? `找到 ${found.size} 处。你点了「采用」，稿子才会变。` : "没有找到要跟着改的句子。";
      setStoryStatus(note(stopped.current ? "停下了。已经找到的都列在下面。" : result));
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
  const goTo = async (work: () => Promise<BookView>) => {
    stopped.current = true;
    if (await act(work)) setPage("text");
  };
  const openBranch = (branch: string) => (branch === view.branch ? setPage("text") : goTo(() => api.openBranch(id, branch)));
  const exportText = (branch: string) =>
    saver.flush().then(() => Object.assign(document.createElement("a"), { href: api.exportUrl(id, branch), download: "" }).click(), tell);

  const picker = <ServicePicker services={services} choice={choice} disabled={busy} onChoose={setChoice} />;
  const total = chapters.reduce((sum, c) => sum + countChars(c.text), 0);
  const glyphs = backdropOf(current.title);
  const onBranch = view.branches.find((b) => b.id === view.branch);

  return (
    <div className="desk" data-guide={open}>
      <div className="backdrop" aria-hidden="true" style={{ "--count": [...glyphs].length } as CSSProperties}>
        {glyphs}
      </div>

      <Manuscript
          {...{ marks, landing, locked, box }}
          hidden={page === "tree"}
          branch={view.branch}
          chapter={current}
          focus={focused}
          draftOf={saver.draft}
          onWrite={write}
        />
      {page === "tree" && <Tree {...{ chapters }} branch={view.branch} branches={view.branches} onOpen={openBranch} onExport={exportText} />}
      <Path
        branch={view.branch}
        branches={view.branches}
        onTree={page === "tree"}
        onOpen={openBranch}
        onFork={() => setForking(true)}
        onShowTree={() => setPage(page === "tree" ? "text" : "tree")}
      />

      <Shelf
        {...{ chapters, questions, theme, onTheme, onLeave }}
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
        onExport={() => exportText(view.branch)}
      />

      {open ? (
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
            {tab === "引导" ? (
              <Guide
                {...{ chapters, questions, scope, picker }}
                focusId={focus?.id ?? null}
                status={guideStatus}
                droppedNote={work.droppedNote}
                onFind={() =>
                  withConsent("think", scope.text.replace(/^会读|。.*$/g, ""), "调用 1 次，回答格式不对时再加 1 次", setGuideStatus, find)
                }
                onFocus={jump}
                onSkip={(question) => {
                  setWork((w) => ({ ...w, questions: w.questions.map((q) => (q.question === question ? { ...q, marble: null } : q)) }));
                  if (focus?.id.startsWith(`${question}#`)) setFocus(null);
                }}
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
                  setStoryStatus({ kind: "finding", text: "正在停下，等手上的几章做完" });
                }}
                onRevise={() => {
                  const { length } = view.pending.chapterIds;
                  withConsent("think", `可能要跟着改的 ${length} 章`, `大约调用 ${length} 次`, setStoryStatus, revise);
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
          <p>{unsaved ? `刚写的还没存上，会一直重试。${unsaved}` : problem}</p>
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
        {onBranch && <span>本枝新增 {onBranch.written} 字</span>}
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
          choice={choice}
          picker={picker}
          onAgree={(destination) => {
            agreed.add(destination);
            onFirstDone();
            setTab("故事资料");
            setOpen(true);
            read(view.story.unread, { service: choice, agreedTo: destination });
          }}
          onRefuse={onFirstDone}
        />
      )}
      {asking && <Consent {...asking} />}
      {forking && (
        <Fork
          from={onBranch ? `「${onBranch.title}」` : "主稿"}
          chapter={current.title}
          onDone={(title) => {
            setForking(false);
            goTo(() => api.forkBranch(id, latest.current.branch, title, current.id));
          }}
          onClose={() => setForking(false)}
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
  );
}
