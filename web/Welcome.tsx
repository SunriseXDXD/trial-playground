import { type PointerEvent, useRef } from "react";
import { Glass, Marble } from "./glass.tsx";

type Props = { onOpen: (file: File) => void; onSample: () => void; problem: string };

/** 还没打开稿子时：用测试稿里的一句话，演示这个工具会做什么 */
export function Welcome({ onOpen, onSample, problem }: Props) {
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
        <p>打开一份小说稿，它会找出你还没写到的地方，问你最多三个问题。它不替你写。</p>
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
          <p>也可以把文件拖到页面上。打开稿子时什么都不会发出去；要发给 AI 之前，会先问你。</p>
        )}
      </footer>
    </main>
  );
}
