import { useEffect, useRef, useState } from "react";
import type { BookSummary, BookView, OpenMode } from "../src/book.ts";
import { bookName, openFile, openManuscript } from "../src/manuscript.ts";
import type { SettingsView } from "../src/server/server.ts";
import type { Chapter } from "../src/text.ts";
import * as api from "./api.ts";
import { Desk } from "./Desk.tsx";
import { Conflict, Preview } from "./dialogs.tsx";
import { Settings } from "./Settings.tsx";
import { useStored } from "./stored.ts";
import { Welcome } from "./Welcome.tsx";

type Incoming = { name: string; chapters: Chapter[] };
/** 新写的一本从这里开始。首行空两格，是小说的习惯 */
const BLANK: Chapter = { id: "c1", title: "第一章", text: "　　" };
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** 决定现在看的是书架，还是某一本书 */
export function App() {
  const [bookId, setBookId] = useStored<string | null>(sessionStorage, "book", null);
  const [theme, setTheme] = useStored(localStorage, "theme", "night");
  const [view, setView] = useState<BookView | null>(null);
  const [first, setFirst] = useState(false);
  const [settings, setSettings] = useState<SettingsView | null>(null);
  /** 设置页开着 */
  const [configuring, setConfiguring] = useState(false);
  const [shelf, setShelf] = useState<{ folder: string; books: BookSummary[] } | null>(null);
  const [preview, setPreview] = useState<Incoming | null>(null);
  const [conflict, setConflict] = useState<(Incoming & { id: string }) | null>(null);
  const [problem, setProblem] = useState("");
  /** 离开打开着的书之前，先把刚写的存完 */
  const finish = useRef(async () => {});

  const attempt = async (work: () => Promise<void>) => {
    try {
      setProblem("");
      await work();
    } catch (error) {
      setProblem(messageOf(error));
    }
  };
  const showShelf = () =>
    attempt(async () => {
      await finish.current();
      setShelf(await api.listBooks());
      setView(null);
      setBookId(null);
    });
  /** 打开书架上的一本。isNew：刚导入的，要问要不要整理故事资料；只问这一次 */
  const enter = async (id: string, isNew = false) => {
    const opened = await api.viewBook(id);
    setFirst(isNew);
    setBookId(id);
    setView(opened);
  };

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  useEffect(() => {
    if (!settings) return;
    const { style } = document.documentElement;
    style.setProperty("--own-size", `${settings.editor.size}px`);
    style.setProperty("--own-leading", String(settings.editor.leading));
  }, [settings?.editor.size, settings?.editor.leading]);
  useEffect(() => {
    attempt(async () => setSettings(await api.viewSettings()));
    if (bookId === null) showShelf();
    // 刷新页面：回到刚才那本，不重复问要不要整理
    else
      api.viewBook(bookId).then(setView, async (error) => {
        setBookId(null);
        await showShelf();
        setProblem(messageOf(error));
      });
  }, []);

  /** 导入分两步：先看是不是新的一本，是的话给作者看过分章再写入 */
  const consider = async (incoming: Incoming) => {
    await finish.current();
    const { id, state } = await api.createBook(incoming.name, incoming.chapters, "look");
    if (state === "new") setPreview(incoming);
    else if (state === "different") setConflict({ ...incoming, id });
    else await enter(id);
  };
  const bring = ({ name, chapters }: Incoming, mode: OpenMode) =>
    attempt(async () => {
      setPreview(null);
      setConflict(null);
      const { id, state } = await api.createBook(name, chapters, mode);
      await enter(id, state === "new");
    });
  const open = (file: File) =>
    attempt(async () => consider({ name: bookName(file.name), chapters: await openFile(file.name, new Uint8Array(await file.arrayBuffer())) }));
  const start = (name: string, text: string) =>
    attempt(async () => {
      if (text.trim() !== "") return consider({ name, chapters: openManuscript(`${name}.txt`, text) });
      const { id } = await api.createBook(name, [BLANK], "copy");
      await enter(id);
    });

  /** 打开设置。刚才没读出来的话，再读一次 */
  const configure = () =>
    attempt(async () => {
      if (!settings) setSettings(await api.viewSettings());
      setConfiguring(true);
    });
  /** 换书的位置：先存好打开着的书，换完回到书架 */
  const move = async (folder: string, bring: boolean) => {
    await finish.current();
    const moved = await api.moveBooks(folder, bring);
    setSettings(moved.settings);
    await showShelf();
    return moved;
  };

  // 整个页面都能接住拖进来的文件；不拦的话，浏览器会离开这个页面去显示那个文件
  useEffect(() => {
    const over = (event: DragEvent) => event.preventDefault();
    const drop = (event: DragEvent) => {
      event.preventDefault();
      const file = event.dataTransfer?.files[0];
      if (file) open(file);
    };
    window.addEventListener("dragover", over);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragover", over);
      window.removeEventListener("drop", drop);
    };
  });

  return (
    <>
      {view ? (
        <Desk
          key={view.id}
          {...{ view, first, settings, theme, problem, finish }}
          // 几件事同时进行时，只留最新的那份；已经换了一本书就不理会
          onView={(next) => setView((old) => (old?.id === next.id && old.version < next.version ? next : old))}
          onProblem={setProblem}
          onFirstDone={() => setFirst(false)}
          onTheme={() => setTheme(theme === "night" ? "day" : "night")}
          onLeave={showShelf}
          onConfigure={configure}
          onSettings={setSettings}
        />
      ) : (
        bookId === null && (
          <Welcome shelf={shelf} problem={problem} onOpen={open} onNew={start} onBook={(id) => attempt(() => enter(id))} onConfigure={configure} />
        )
      )}
      {configuring && settings && (
        <Settings settings={settings} onSettings={setSettings} onMove={move} onClose={() => setConfiguring(false)} />
      )}
      {preview && (
        <Preview
          bookName={preview.name}
          chapters={preview.chapters}
          onDone={(chapters) => bring({ ...preview, chapters }, "copy")}
          onClose={() => setPreview(null)}
        />
      )}
      {conflict && (
        <Conflict
          bookName={conflict.id}
          onUpdate={() => bring(conflict, "update")}
          onCopy={() => bring(conflict, "copy")}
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
