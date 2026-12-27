import { type PointerEvent, useRef } from "react";
import type { BookSummary } from "../src/book.ts";
import { timeOf } from "./dialogs.tsx";
import { Glass, Marble } from "./glass.tsx";

type Props = {
  shelf: { folder: string; books: BookSummary[] } | null;
  problem: string;
  onOpen: (file: File) => void;
  onSample: () => void;
  onBook: (id: string) => void;
};

/** 还没打开稿子时：用测试稿里的一句话，演示这个工具会做什么 */
export function Welcome({ shelf, problem, onOpen, onSample, onBook }: Props) {
  const lens = useRef<HTMLDivElement>(null);
  const follow = (event: PointerEvent<HTMLElement>) => {
    if (event.pointerType !== "mouse") return;
    const box = event.currentTarget.getBoundingClientRect();
    lens.current!.style.translate = `calc(${event.clientX - box.left}px - 50%) calc(${event.clientY - box.top}px - 50%)`;
  };

  return (
    <main className="welcome">
      <div className="backdrop" aria-hidden="true">
        信
      </div>
      <header>
        <h1>试错娱乐场</h1>
        <p>打开一份小说稿，它会记下人物、情节和伏笔，找出你还没写到的地方，问你最多三个问题。它不替你写。</p>
      </header>

      <section className="example" aria-label="例子" onPointerMove={follow}>
        <p className="sentence">林岚把那封没有寄信人的信塞进钢琴底板的缝里</p>
        <div ref={lens} className="loupe" aria-hidden="true">
          <Glass bezel={104} strength={28} magnify frost={0.7} />
        </div>
        <Glass className="slab" frost={7}>
          <Marble marble={0} />
          <p>她把信藏进钢琴后再没提过。她是忘了，还是不敢看？</p>
        </Glass>
      </section>

      <footer>
        {shelf && shelf.books.length > 0 && (
          <ul className="books" aria-label="打开过的稿子">
            {shelf.books.map(({ id, chapters, savedAt }) => (
              <li key={id}>
                <button type="button" className="book" onClick={() => onBook(id)}>
                  <span>{id}</span>
                  <span>
                    {chapters} 章，{timeOf(savedAt)}存档
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="actions">
          <label className="button primary">
            打开 txt 稿子
            <input
              type="file"
              accept=".txt,.md,text/plain"
              onChange={({ target }) => {
                if (target.files?.[0]) onOpen(target.files[0]);
                target.value = "";
              }}
            />
          </label>
          <button type="button" className="button" onClick={onSample}>
            先用测试稿看看
          </button>
        </div>
        {problem ? (
          <p role="alert">{problem}</p>
        ) : (
          <p>
            也可以把文件拖到页面上。你的文件不会被改动，稿子会另存一份在这台电脑{shelf && `的 ${shelf.folder}`}。要发给 AI 之前，会先问你。
          </p>
        )}
      </footer>
    </main>
  );
}
