import { type CSSProperties, type RefObject, useEffect, useMemo, useRef, useState } from "react";
import type { Purpose, ServiceInfo, ServiceOptions } from "../src/ai/services.ts";
import type { BookView } from "../src/book.ts";
import { fitChapters } from "../src/manuscript.ts";
import { type LocatedQuote, locateQuote } from "../src/quotes.ts";
import type { Archive } from "../src/store.ts";
import { type Chapter, countChars } from "../src/text.ts";
import * as api from "./api.ts";
import { Archives, Consent, type Destination, FirstRead, timeOf } from "./dialogs.tsx";
import { Glass, Marble } from "./glass.tsx";
import { type AskedQuestion, Guide, type Status } from "./Guide.tsx";
import { Manuscript } from "./Manuscript.tsx";
import { isIncomplete, ServicePicker } from "./ServicePicker.tsx";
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
  /** 刚打开、从来没整理过的稿子 */
  first: boolean;
  /** 自带的测试稿，可以用演示数据 */
  sample: boolean;
  services: ServiceInfo[];
  theme: string;
  problem: string;
  /** 正在做一件事的时候，不换稿子 */
  busy: RefObject<boolean>;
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
export function Desk({ view, first, sample, services, theme, problem, busy, onView, onFirstDone, onTheme, onLeave }: Props) {
  const { id, chapters } = view;
  const last = chapters.at(-1)!.id;
  const [work, setWork] = useStored<Work>(sessionStorage, `work:${id}`, {
    currentId: last,
    readToId: last,
    questions: [],
    droppedNote: "",
    calls: 0,
  });
  const [choice, setChoice] = useStored<ServiceOptions>(sessionStorage, sample ? "service:sample" : "service", {
    service: sample ? "demo" : "claude",
  });
  const [tab, setTab] = useStored<(typeof TABS)[number]>(localStorage, "tab", "故事资料");
  const [open, setOpen] = useStored(localStorage, "guide", true);
  const [guideStatus, setGuideStatus] = useState(IDLE);
  const [storyStatus, setStoryStatus] = useState(IDLE);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [focus, setFocus] = useState<Focus | null>(null);
  const [asking, setAsking] = useState<Asking | null>(null);
  const [archives, setArchives] = useState<Archive[] | null>(null);
  const stopped = useRef(false);

  const finding = guideStatus.kind === "finding";
  busy.current = finding || progress !== null;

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
  };
  const turnTo = (chapterId: string) => {
    setFocus(null);
    setWork((w) => ({ ...w, currentId: chapterId, readToId: chapterId }));
  };

  /** 要把稿子发出去之前：问清楚会发给谁，没同意过就先征得同意 */
  const withConsent = async (purpose: Purpose, scope: string, calls: string, report: (status: Status) => void, run: (ai: api.Ai) => Promise<void>) => {
    report(IDLE);
    if (isIncomplete(choice)) return report({ kind: "problem", text: "请先填好地址和模型名称。" });
    try {
      const target = await api.checkService(choice, purpose);
      const ai = { service: choice, agreedTo: target.destination };
      if (choice.service === "demo" || agreed.has(target.destination)) return await run(ai);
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

  const count = (ai: api.Ai, calls: number) => {
    if (ai.service.service !== "demo") setWork((w) => ({ ...w, calls: w.calls + calls }));
  };

  const find = async (ai: api.Ai) => {
    const demo = ai.service.service === "demo";
    setGuideStatus({ kind: "finding", text: demo ? "正在取演示数据" : "正在读稿子，通常要等一两分钟。你可以继续看正文。" });
    try {
      const found = await api.findQuestions({ chapters: fitChapters(upToHere).sent, asked: questions.map((q) => q.question), ...ai });
      count(ai, found.calls);
      const { droppedNote } = found;
      setWork((w) => {
        if (found.questions.length === 0) return { ...w, droppedNote };
        const old = w.questions.map((q) => ({ ...q, marble: null }));
        return { ...w, droppedNote, questions: [...found.questions.map((q, i) => ({ ...q, marble: i })), ...old] };
      });
      const none = demo ? "演示数据里没有更多问题了。想让 AI 真的读稿子，请在上面换一家服务商。" : "这一章暂时没找到好问题。换一章试试。";
      const { length } = found.questions;
      setGuideStatus(note(length === 0 ? none : `找到 ${length} 个问题。点出处，可以看它在稿子里的位置。`));
    } catch (error) {
      setGuideStatus(problemOf(error));
    }
  };

  /** 几章同时做。有一章出错，或作者点了停下，就不再做后面的 */
  const each = async (ids: string[], ai: api.Ai, work: (chapterId: string) => Promise<BookView>) => {
    stopped.current = false;
    setProgress({ done: 0, total: ids.length });
    const queue = [...ids];
    const errors: unknown[] = [];
    const worker = async () => {
      while (queue.length > 0 && errors.length === 0 && !stopped.current) {
        try {
          const latest = await work(queue.shift()!);
          onView(latest);
          count(ai, latest.calls);
          setProgress((p) => p && { ...p, done: p.done + 1 });
        } catch (error) {
          errors.push(error);
        }
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, worker));
    if (errors.length > 0) throw errors[0];
  };

  const read = async (ai: api.Ai) => {
    setStoryStatus({ kind: "finding", text: "正在整理故事资料，你可以继续看正文" });
    try {
      await each(view.story.unread, ai, (chapterId) => api.readChapter(id, chapterId, ai));
      if (stopped.current) return setStoryStatus(note("停下了。整理好的都留着，随时可以接着整理。"));
      const merged = await api.mergeStory(id, ai);
      onView(merged);
      count(ai, merged.calls);
      setStoryStatus(note("整理好了。点任何一条就能改。"));
    } catch (error) {
      setStoryStatus(problemOf(error));
    } finally {
      setProgress(null);
    }
  };

  const revise = async (ai: api.Ai) => {
    const { chapterIds } = view.pending;
    const known = new Set(view.edits.map((e) => e.id));
    const found = new Set<string>();
    setStoryStatus({ kind: "finding", text: "正在找稿子里要跟着改的句子" });
    try {
      await each(chapterIds, ai, async (chapterId) => {
        const latest = await api.reviseChapter(id, chapterId, ai);
        for (const edit of latest.edits) if (!known.has(edit.id)) found.add(edit.id);
        return latest;
      });
      const result = found.size > 0 ? `找到 ${found.size} 处。你点了「采用」，稿子才会变。` : "没有找到要跟着改的句子。";
      setStoryStatus(note(stopped.current ? "停下了。已经找到的都列在下面。" : result));
    } catch (error) {
      setStoryStatus(problemOf(error));
    } finally {
      setProgress(null);
    }
  };

  /** 不用 AI 的操作：改资料、采用、恢复。成功了返回 true */
  const act = async (action: Promise<BookView>): Promise<boolean> => {
    try {
      onView(await action);
      if (progress === null) setStoryStatus(IDLE);
      return true;
    } catch (error) {
      setStoryStatus(problemOf(error));
      return false;
    }
  };

  // 自带的测试稿用演示数据，不联网，不用问
  useEffect(() => {
    if (!first || !sample) return;
    onFirstDone();
    withConsent("read", "", "", setStoryStatus, read);
  }, [first, sample]);

  const picker = <ServicePicker services={services} choice={choice} sample={sample} disabled={busy.current} onChoose={setChoice} />;
  const total = chapters.reduce((sum, c) => sum + countChars(c.text), 0);
  const glyphs = backdropOf(current.title);
  const { unread } = view.story;

  return (
    <div className="desk" data-guide={open}>
      <div className="backdrop" aria-hidden="true" style={{ "--count": [...glyphs].length } as CSSProperties}>
        {glyphs}
      </div>

      <Manuscript chapter={current} marks={marks} focus={focused} />

      <Glass className="panel shelf" role="navigation" aria-label="章节">
        <div className="scroll">
          <header>
            <h2>{id}</h2>
          </header>
          <ol>
            {chapters.map((chapter) => {
              const here = questions.filter((q) => q.marble !== null && q.quotes.some((quote) => quote.chapterId === chapter.id));
              return (
                <li key={chapter.id}>
                  <button type="button" aria-current={chapter.id === current.id || undefined} onClick={() => turnTo(chapter.id)}>
                    <span>{chapter.title}</span>
                    {here.length > 0 && (
                      <span className="spots" title="这一章有问题的出处">
                        {here.map((q) => (
                          <Marble key={q.question} marble={q.marble} />
                        ))}
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ol>
        </div>
        <footer>
          <button type="button" className="quiet" disabled={busy.current} onClick={onLeave}>
            换一份稿子
          </button>
          <button
            type="button"
            className="quiet"
            onClick={() =>
              api.listArchives(id).then(
                ({ archives }) => setArchives(archives),
                (error) => setStoryStatus(problemOf(error)),
              )
            }
          >
            存档
          </button>
          <a className="quiet" href={api.exportUrl(id)} download>
            导出 txt
          </a>
          <button type="button" className="quiet" onClick={onTheme}>
            {theme === "night" ? "日间" : "夜间"}
          </button>
        </footer>
      </Glass>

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
            {problem && (
              <p role="alert" className="status" data-kind="problem">
                {problem}
              </p>
            )}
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
                onRead={() =>
                  withConsent("read", `还没整理的 ${unread.length} 章`, `大约调用 ${unread.length + 1} 次`, setStoryStatus, read)
                }
                onStop={() => {
                  stopped.current = true;
                  setStoryStatus({ kind: "finding", text: "正在停下，等手上的几章做完" });
                }}
                onRevise={() => {
                  const { length } = view.pending.chapterIds;
                  withConsent("think", `可能要跟着改的 ${length} 章`, `大约调用 ${length} 次`, setStoryStatus, revise);
                }}
                onChange={(change) => act(api.correctStory(id, change))}
                onDismiss={(correctionId) => act(api.dismissChange(id, correctionId))}
                onSettle={(edit, decision) => act(api.settleEdit(id, edit.id, decision))}
                onAdoptAll={(correctionId) => act(api.adoptAll(id, correctionId))}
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

      <Glass className="tally" bezel={18} strength={60} frost={6}>
        <span>
          {chapters.length} 章，{total} 字
        </span>
        <span>已存档 {timeOf(view.savedAt)}</span>
        {progress && progress.total > 0 && (tab !== "故事资料" || !open) && (
          <span>
            正在读 {progress.done} / {progress.total} 章
          </span>
        )}
        {work.calls > 0 && <span>AI 已调用 {work.calls} 次</span>}
      </Glass>

      {first && !sample && (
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
            read({ service: choice, agreedTo: destination });
          }}
          onRefuse={onFirstDone}
        />
      )}
      {asking && <Consent {...asking} />}
      {archives && (
        <Archives
          archives={archives}
          folder={view.folder}
          busy={busy.current}
          onRestore={(archiveId) => {
            setArchives(null);
            act(api.restoreArchive(id, archiveId));
          }}
          onClose={() => setArchives(null)}
        />
      )}
    </div>
  );
}
