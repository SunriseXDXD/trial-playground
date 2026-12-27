import { type CSSProperties, type PointerEvent, useLayoutEffect, useRef, useState } from "react";
import type { BookSummary } from "../src/book.ts";
import { NewBook, timeOf } from "./dialogs.tsx";
import { Glass } from "./glass.tsx";

type Props = {
  shelf: { folder: string; books: BookSummary[] } | null;
  problem: string;
  onOpen: (file: File) => void;
  /** 新写一本，或者把粘贴的文字当作稿子 */
  onNew: (name: string, text: string) => void;
  onBook: (id: string) => void;
  onConfigure: () => void;
};

/** 上次写到的那一句，用作者自己的话开场。放大镜停在句尾，也就是该接着写的地方 */
function Resume({ book, onOpen }: { book: BookSummary; onOpen: () => void }) {
  const section = useRef<HTMLElement>(null);
  const end = useRef<HTMLSpanElement>(null);
  const [spot, setSpot] = useState({ x: 0, y: 0 });
  const place = (x: number, y: number) => {
    const box = section.current!.getBoundingClientRect();
    setSpot({ x: x - box.left, y: y - box.top });
  };
  const rest = () => {
    const box = end.current!.getBoundingClientRect();
    place(box.left + box.width / 2, box.top + box.height / 2);
  };
  useLayoutEffect(() => {
    const observer = new ResizeObserver(rest);
    observer.observe(section.current!);
    document.fonts.ready.then(() => end.current && rest());
    return () => observer.disconnect();
  }, [book.id]);
  const follow = (event: PointerEvent) => event.pointerType === "mouse" && place(event.clientX, event.clientY);

  const line = [...(book.tail || book.id)];
  return (
    <section ref={section} className="resume" aria-label={`接着写《${book.id}》`} onPointerMove={follow} onPointerLeave={rest}>
      <p className="sentence" style={{ "--size": `clamp(30px, ${(28.4 / Math.sqrt(Math.max(line.length, 14))).toFixed(2)}vw, 92px)` } as CSSProperties}>
        {line.slice(0, -2).join("")}
        <span ref={end}>{line.slice(-2).join("")}</span>
      </p>
      <div className="loupe" aria-hidden="true" style={{ translate: `calc(${spot.x}px - 50%) calc(${spot.y}px - 50%)` }}>
        <Glass bezel={104} strength={28} magnify frost={0.7} />
      </div>
      <Glass className="slab" frost={7}>
        <p>
          <strong>{book.id}</strong>
          <span>
            {book.chapters} 章，{timeOf(book.savedAt)} 保存
          </span>
        </p>
        <button type="button" className="button primary" onClick={onOpen}>
          接着写
        </button>
      </Glass>
    </section>
  );
}

/** 还没打开哪一本书 */
export function Welcome({ shelf, problem, onOpen, onNew, onBook, onConfigure }: Props) {
  const [dialog, setDialog] = useState<"write" | "paste" | null>(null);
  const [latest, ...others] = shelf?.books ?? [];

  return (
    <main className="welcome">
      <div className="backdrop" aria-hidden="true" style={{ "--count": [...(latest?.id ?? "起笔")].length } as CSSProperties}>
        {latest?.id ?? "起笔"}
      </div>
      <header>
        <h1>试错娱乐场</h1>
        <p>在这里写小说。拿不准的情节，开一条枝条试着写，主稿不会变。写不下去时，它从你的稿子里找出三个问题问你，但不替你写。</p>
      </header>

      {latest ? (
        <Resume book={latest} onOpen={() => onBook(latest.id)} />
      ) : (
        shelf && (
          <Glass className="begin" bezel={40} strength={130} frost={5}>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                onNew(String(new FormData(event.currentTarget).get("name")), "");
              }}
            >
              <label htmlFor="name">给新书起个名字，就可以开始写</label>
              <input id="name" name="name" required maxLength={60} pattern=".*\S.*" autoComplete="off" autoFocus placeholder="书名" />
              <button type="submit" className="button primary">
                开始写
              </button>
            </form>
          </Glass>
        )
      )}

      <footer>
        {others.length > 0 && (
          <ul className="books" aria-label="其他的书">
            {others.map(({ id, chapters, savedAt }) => (
              <li key={id}>
                <button type="button" className="book" onClick={() => onBook(id)}>
                  <span>{id}</span>
                  <span>
                    {chapters} 章，{timeOf(savedAt)} 保存
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="actions">
          {latest && (
            <button type="button" className="button" onClick={() => setDialog("write")}>
              新写一本
            </button>
          )}
          <label className="button">
            打开稿子
            <input
              type="file"
              accept=".txt,.md,.docx,text/plain"
              onChange={({ target }) => {
                if (target.files?.[0]) onOpen(target.files[0]);
                target.value = "";
              }}
            />
          </label>
          <button type="button" className="button" onClick={() => setDialog("paste")}>
            粘贴稿子
          </button>
          <button type="button" className="button" onClick={onConfigure}>
            设置
          </button>
        </div>
        {problem ? (
          <p role="alert">{problem}</p>
        ) : (
          <p>
            可以打开 txt 和 Word（.docx）文件，也可以把文件拖到页面上。原来的文件不会被改动，稿子另存在这台电脑{shelf && `的 ${shelf.folder}`}。要发给
            AI 之前，会先问你。
          </p>
        )}
      </footer>

      {dialog && (
        <NewBook
          paste={dialog === "paste"}
          onDone={(name, text) => {
            setDialog(null);
            onNew(name, text);
          }}
          onClose={() => setDialog(null)}
        />
      )}
    </main>
  );
}
