import { useEffect, useRef, useState } from "react";
import sampleText from "../fixtures/潮汐钟.txt?raw";
import type { ServiceInfo } from "../src/ai/services.ts";
import type { BookSummary, BookView, OpenMode } from "../src/book.ts";
import { openManuscript } from "../src/manuscript.ts";
import type { Chapter } from "../src/text.ts";
import * as api from "./api.ts";
import { Desk } from "./Desk.tsx";
import { Conflict } from "./dialogs.tsx";
import { useStored } from "./stored.ts";
import { Welcome } from "./Welcome.tsx";

const SAMPLE = { name: "潮汐钟.txt", content: new TextEncoder().encode(sampleText) };
const titlesOf = (chapters: Chapter[]) => chapters.map((c) => c.title).join("\n");
const sampleTitles = titlesOf(openManuscript(SAMPLE.name, SAMPLE.content));
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** 决定现在看的是书架，还是某一本书 */
export function App() {
  const [bookId, setBookId] = useStored<string | null>(sessionStorage, "book", null);
  const [theme, setTheme] = useStored(localStorage, "theme", "night");
  const [view, setView] = useState<BookView | null>(null);
  const [first, setFirst] = useState(false);
  const [services, setServices] = useState<ServiceInfo[]>([]);
  const [shelf, setShelf] = useState<{ folder: string; books: BookSummary[] } | null>(null);
  const [conflict, setConflict] = useState<{ name: string; id: string; chapters: Chapter[] } | null>(null);
  const [problem, setProblem] = useState("");
  const busy = useRef(false);

  const attempt = async (work: () => Promise<void>) => {
    try {
      setProblem("");
      await work();
    } catch (error) {
      setProblem(messageOf(error));
    }
  };
  const showShelf = () => {
    setView(null);
    setBookId(null);
    return attempt(async () => setShelf(await api.listBooks()));
  };
  /** 打开书架上的一本。从来没整理过的，马上整理 */
  const enter = async (id: string) => {
    const opened = await api.viewBook(id);
    setFirst(opened.story.unread.length === opened.chapters.length && opened.story.characters.length === 0);
    setBookId(id);
    setView(opened);
  };

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  useEffect(() => {
    attempt(async () => setServices((await api.listServices()).services));
    if (bookId === null) showShelf();
    // 刷新页面：回到刚才那本，不重复问要不要整理
    else
      api.viewBook(bookId).then(setView, async (error) => {
        await showShelf();
        setProblem(messageOf(error));
      });
  }, []);

  const openAs = (name: string, chapters: Chapter[], mode?: OpenMode) =>
    attempt(async () => {
      setConflict(null);
      const { id, state } = await api.createBook(name, chapters, mode);
      if (state === "different") setConflict({ name, id, chapters });
      else await enter(id);
    });
  const open = (file: { name: string; content: Uint8Array }) =>
    attempt(async () => openAs(file.name.replace(/\.[^.]*$/, ""), openManuscript(file.name, file.content)));
  const openFile = async (file: File) => open({ name: file.name, content: new Uint8Array(await file.arrayBuffer()) });

  // 整个页面都能接住拖进来的文件；不拦的话，浏览器会离开这个页面去显示那个文件
  useEffect(() => {
    const over = (event: DragEvent) => event.preventDefault();
    const drop = (event: DragEvent) => {
      event.preventDefault();
      const file = event.dataTransfer?.files[0];
      if (file && !busy.current) openFile(file);
    };
    window.addEventListener("dragover", over);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragover", over);
      window.removeEventListener("drop", drop);
    };
  });

  const sample = view !== null && titlesOf(view.chapters) === sampleTitles;
  return (
    <>
      {view ? (
        <Desk
          key={`${view.id}:${sample}`}
          {...{ view, first, sample, services, theme, problem, busy }}
          // 几件事同时进行时，只留最新的那份；已经换了一本书就不理会
          onView={(next) => setView((old) => (old?.id === next.id && old.version < next.version ? next : old))}
          onFirstDone={() => setFirst(false)}
          onTheme={() => setTheme(theme === "night" ? "day" : "night")}
          onLeave={showShelf}
        />
      ) : (
        bookId === null && (
          <Welcome shelf={shelf} problem={problem} onOpen={openFile} onSample={() => open(SAMPLE)} onBook={(id) => attempt(() => enter(id))} />
        )
      )}
      {conflict && (
        <Conflict
          bookName={conflict.id}
          onUpdate={() => openAs(conflict.name, conflict.chapters, "update")}
          onCopy={() => openAs(conflict.name, conflict.chapters, "copy")}
          onKeep={() =>
            attempt(async () => {
              setConflict(null);
              await enter(conflict.id);
            })
          }
          onClose={() => setConflict(null)}
        />
      )}
    </>
  );
}
