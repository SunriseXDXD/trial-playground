import { useEffect, useMemo, useState } from "react";
import sampleText from "../fixtures/潮汐钟.txt?raw";
import type { ServiceInfo, ServiceOptions } from "../src/ai/services.ts";
import { fitChapters, openManuscript } from "../src/manuscript.ts";
import { type Chapter, countChars } from "../src/text.ts";
import { checkService, findQuestions, listServices } from "./api.ts";
import { Consent, type Destination } from "./Consent.tsx";
import { Glass, Marble } from "./glass.tsx";
import { type AskedQuestion, type Focus, Guide, type Status } from "./Guide.tsx";
import { Manuscript } from "./Manuscript.tsx";
import { useStored } from "./stored.ts";
import { Welcome } from "./Welcome.tsx";

type Book = { name: string; sample: boolean; chapters: Chapter[] };
/** 打开着的稿子和已经问到的问题。只留在这个标签页里，刷新不丢，关掉就清除 */
type Work = {
  book: Book;
  /** 正在看的章节 */
  currentId: string;
  /** 找问题时读到哪一章为止。点出处只是翻过去看一眼，不改变它 */
  readToId: string;
  questions: AskedQuestion[];
  droppedNote: string;
  calls: number;
};

const IDLE: Status = { kind: "idle", text: "" };
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** 这次会发哪几章，说给作者听 */
function describeScope(chapters: Chapter[]): { text: string; tooLong: boolean } {
  try {
    const { sent, skipped, count } = fitChapters(chapters);
    const [first, last] = [sent[0]!, sent.at(-1)!];
    const range = first === last ? `「${last.title}」` : `「${first.title}」到「${last.title}」`;
    const more = skipped.length > 0 ? "更早的章节放不下，这次不读。" : "";
    return { text: `${range}，共 ${count} 字${more && "。"}${more}`, tooLong: false };
  } catch (error) {
    return { text: messageOf(error), tooLong: true };
  }
}

/** 章名里真正有意思的部分，用作背景的大字：“第三章 考试”取“考试” */
function backdropOf(title: string): string {
  const match = title.match(/^\s*第(\S+?)[章回节][\s：:、.．]*(.*)$/);
  return (match ? match[2] || match[1]! : title).trim();
}

export function App() {
  const [work, setWork] = useStored<Work | null>(sessionStorage, "work", null);
  const [theme, setTheme] = useStored(localStorage, "theme", "night");
  const [guideOpen, setGuideOpen] = useStored(localStorage, "guide", true);
  const [choice, setChoice] = useStored<ServiceOptions>(sessionStorage, "service", { service: "claude" });
  const [services, setServices] = useState<ServiceInfo[]>([]);
  const [status, setStatus] = useState(IDLE);
  const [focus, setFocus] = useState<Focus | null>(null);
  const [agreed, setAgreed] = useState<string[]>([]);
  const [asking, setAsking] = useState<Destination | null>(null);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  useEffect(() => {
    listServices().then(
      ({ services }) => setServices(services),
      (error) => setStatus({ kind: "problem", text: messageOf(error) }),
    );
  }, []);

  const start = (name: string, content: Uint8Array, sample: boolean) => {
    try {
      const chapters = openManuscript(name, content);
      const book = { name: name.replace(/\.[^.]*$/, ""), sample, chapters };
      const last = chapters.at(-1)!.id;
      setWork({ book, currentId: last, readToId: last, questions: [], droppedNote: "", calls: 0 });
      setFocus(null);
      setStatus(IDLE);
      if (sample) setChoice({ service: "demo" });
      else if (choice.service === "demo") setChoice({ service: "claude" });
    } catch (error) {
      setStatus({ kind: "problem", text: messageOf(error) });
    }
  };
  const open = async (file: File) => start(file.name, new Uint8Array(await file.arrayBuffer()), false);

  // 整个页面都能接住拖进来的文件；不拦的话，浏览器会离开这个页面去显示那个文件
  useEffect(() => {
    const over = (event: DragEvent) => event.preventDefault();
    const drop = (event: DragEvent) => {
      event.preventDefault();
      const file = event.dataTransfer?.files[0];
      if (file && status.kind !== "finding") open(file);
    };
    window.addEventListener("dragover", over);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragover", over);
      window.removeEventListener("drop", drop);
    };
  });

  const chapters = work?.book.chapters;
  const currentId = work?.currentId;
  const readToId = work?.readToId;
  const upToHere = useMemo(() => chapters?.slice(0, chapters.findIndex((c) => c.id === readToId) + 1) ?? [], [chapters, readToId]);
  const scope = useMemo(() => (upToHere.length > 0 ? describeScope(upToHere) : null), [upToHere]);
  const marks = useMemo(
    () =>
      (work?.questions ?? []).flatMap(({ marble, quotes }) =>
        marble === null ? [] : quotes.filter((q) => q.chapterId === currentId).map(({ start, end }) => ({ start, end, marble })),
      ),
    [work?.questions, currentId],
  );
  const focusId = focus?.question;
  const focused = useMemo(() => {
    const question = work?.questions.find((q) => q.question === focusId);
    const quote = focus && question?.quotes[focus.quote];
    if (!quote || quote.chapterId !== currentId) return null;
    return { start: quote.start, end: quote.end, marble: question!.marble, at: focus.at };
  }, [work?.questions, focus, focusId, currentId]);

  if (!work || !scope)
    return (
      <Welcome
        onOpen={open}
        onSample={() => start("潮汐钟.txt", new TextEncoder().encode(sampleText), true)}
        problem={status.kind === "problem" ? status.text : ""}
      />
    );

  const { book, questions } = work;
  const current = book.chapters.find((c) => c.id === currentId)!;
  const finding = status.kind === "finding";

  const send = async (destination: string) => {
    setAsking(null);
    setStatus({ kind: "finding", text: choice.service === "demo" ? "正在取演示数据" : "正在读稿子，通常要等一两分钟。你可以继续看正文。" });
    try {
      const { sent } = fitChapters(upToHere);
      const asked = questions.map((q) => q.question);
      const found = await findQuestions({ chapters: sent, asked, service: choice, agreedTo: destination });
      const none = choice.service === "demo" ? "演示数据里没有更多问题了。想让 AI 真的读稿子，请在上面换一家服务商。" : "这一章暂时没找到好问题。换一章试试。";
      setWork((w) => {
        const calls = w!.calls + (choice.service === "demo" ? 0 : found.calls);
        const { droppedNote } = found;
        if (found.questions.length === 0) return { ...w!, calls, droppedNote };
        const old = w!.questions.map((q) => ({ ...q, marble: null }));
        return { ...w!, calls, droppedNote, questions: [...found.questions.map((q, i) => ({ ...q, marble: i })), ...old] };
      });
      const count = found.questions.length;
      setStatus({ kind: "note", text: count === 0 ? none : `找到 ${count} 个问题。点出处，可以看它在稿子里的位置。` });
    } catch (error) {
      setStatus({ kind: "problem", text: messageOf(error) });
    }
  };

  const find = async () => {
    setStatus(IDLE);
    if (!choice.service && !(choice.baseURL?.trim() && choice.model?.trim()))
      return setStatus({ kind: "problem", text: "请先填好地址和模型名称。" });
    try {
      const target = await checkService(choice);
      if (choice.service === "demo" || agreed.includes(target.destination)) await send(target.destination);
      else setAsking(target);
    } catch (error) {
      setStatus({ kind: "problem", text: messageOf(error) });
    }
  };

  const jump = (question: string, quote: number) => {
    const target = questions.find((q) => q.question === question)!.quotes[quote]!;
    setWork({ ...work, currentId: target.chapterId });
    setFocus({ question, quote, at: Date.now() });
  };
  const skip = (question: string) => {
    setWork({ ...work, questions: questions.map((q) => (q.question === question ? { ...q, marble: null } : q)) });
    if (focus?.question === question) setFocus(null);
  };
  const glyphs = backdropOf(current.title);

  return (
    <div className="desk" data-guide={guideOpen}>
      <div className="backdrop" aria-hidden="true" style={{ "--count": [...glyphs].length } as React.CSSProperties}>
        {glyphs}
      </div>

      <Manuscript key={book.name} chapter={current} marks={marks} focus={focused} />

      <Glass className="panel shelf" role="navigation" aria-label="章节">
        <div className="scroll">
          <header>
            <h2>{book.name}</h2>
          </header>
          <ol>
            {book.chapters.map((chapter) => {
              const here = questions.filter((q) => q.marble !== null && q.quotes.some((quote) => quote.chapterId === chapter.id));
              return (
                <li key={chapter.id}>
                  <button
                    type="button"
                    aria-current={chapter.id === currentId || undefined}
                    onClick={() => {
                      setFocus(null);
                      setWork({ ...work, currentId: chapter.id, readToId: chapter.id });
                    }}
                  >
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
          <button type="button" className="quiet" disabled={finding} onClick={() => setWork(null)}>
            换一份稿子
          </button>
          <button type="button" className="quiet" onClick={() => setTheme(theme === "night" ? "day" : "night")}>
            {theme === "night" ? "日间" : "夜间"}
          </button>
        </footer>
      </Glass>

      {guideOpen ? (
        <Guide
          chapters={book.chapters}
          questions={questions}
          focus={focus}
          scope={{ ...scope, text: scope.tooLong ? scope.text : `会读${scope.text}${scope.text.endsWith("。") ? "" : "。"}` }}
          status={status}
          droppedNote={work.droppedNote}
          services={services}
          choice={choice}
          sample={book.sample}
          onChoose={setChoice}
          onFind={find}
          onFocus={jump}
          onSkip={skip}
          onClose={() => setGuideOpen(false)}
        />
      ) : (
        <button type="button" className="glass reopen" onClick={() => setGuideOpen(true)}>
          引导
        </button>
      )}

      <Glass className="tally" bezel={18} strength={60} frost={6}>
        <span>
          {book.chapters.length} 章，{book.chapters.reduce((sum, c) => sum + countChars(c.text), 0)} 字
        </span>
        <span>只读，不会改动稿子</span>
        {work.calls > 0 && <span>AI 已调用 {work.calls} 次</span>}
      </Glass>

      {asking && (
        <Consent
          {...asking}
          scope={scope.text.replace(/。.*$/, "")}
          onAgree={() => {
            setAgreed([...agreed, asking.destination]);
            send(asking.destination);
          }}
          onRefuse={() => {
            setAsking(null);
            setStatus({ kind: "note", text: "没有同意，什么都没有发送。" });
          }}
        />
      )}
    </div>
  );
}
