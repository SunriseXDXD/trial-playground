import { type KeyboardEvent, memo, type RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Chapter } from "../src/text.ts";
import { Glass } from "./glass.tsx";
import { type Mark, shiftMarks, toLines, toPieces } from "./passages.ts";

type SheetProps = {
  /** 硬盘上的样子 */
  chapter: Chapter;
  marks: Mark[];
  /** 透镜正压着的那一处引用。at 每点一次就变，再点同一处也会重新滚过去 */
  focus: { start: number; end: number; marble: number | null; at: number } | null;
  /** 正在换枝条、采用改法时，先别往上写 */
  locked: boolean;
  /** 正文的输入框。分章要知道光标在哪里 */
  box: RefObject<HTMLTextAreaElement | null>;
  /** 这一章写了还没存上的字 */
  draftOf: (chapterId: string) => Chapter | undefined;
  onWrite: (chapter: Chapter) => void;
};
type Props = SheetProps & {
  branch: string;
  /** 正在看树。藏起来而不是去掉，回来时还在原来的位置 */
  hidden: boolean;
  /** 换到这一章时停在哪里：开头，或者接着写的地方 */
  landing: "top" | "end";
};
type Area = { left: number; top: number; width: number; height: number };

const PAD = { x: 18, y: 10 };
const CALM = matchMedia("(prefers-reduced-motion: reduce)");

/** 写作的地方 */
export function Manuscript({ branch, hidden, landing, ...sheet }: Props) {
  const { chapter, focus, box } = sheet;
  const scroller = useRef<HTMLElement>(null);
  const caret = useRef(0);
  const opened = useRef(false);

  // 换了枝条，或者从树页回来：光标还在原来的地方，可以接着写
  useLayoutEffect(() => {
    if (hidden) return;
    const { current: text } = box;
    if (opened.current) {
      text!.focus({ preventScroll: true });
      text!.setSelectionRange(caret.current, caret.current);
    }
    opened.current = true;
    return () => void (caret.current = text!.selectionStart);
  }, [branch, hidden]);

  useLayoutEffect(() => {
    if (focus) return;
    if (landing === "top") {
      scroller.current!.scrollTo({ top: 0 }); // 新版 Chrome 会返回 Promise，不能 return 给 React
      return;
    }
    const { current: text } = box;
    text!.focus({ preventScroll: true });
    text!.setSelectionRange(text!.value.length, text!.value.length);
    const { bottom } = text!.parentElement!.firstElementChild!.getBoundingClientRect();
    scroller.current!.scrollBy({ top: bottom - innerHeight * 0.62 });
  }, [chapter.id]); // 换枝条时还在同一章，停在原来的位置

  return (
    <main ref={scroller} className="manuscript" data-hidden={hidden || undefined}>
      <Sheet key={`${branch}/${chapter.id}`} {...sheet} />
    </main>
  );
}

/** 没有标记的一段。末尾的换行让空的一段也占一行 */
const Plain = memo(({ text }: { text: string }) => <div>{`${text}\n`}</div>);

/** 一章。字先写在这里，再由 onWrite 交出去存；写字时只有这一块在重画 */
function Sheet({ chapter, marks, focus, locked, box, draftOf, onWrite }: SheetProps) {
  const [own, setOwn] = useState(() => draftOf(chapter.id) ?? chapter);
  const composing = useRef(false);
  const page = useRef<HTMLElement>(null);
  const [area, setArea] = useState<Area | null>(null);

  // 稿子从别处变了：采用了改法、恢复了存档。作者写了还没存上的，留着作者的
  useLayoutEffect(() => {
    if (composing.current || draftOf(chapter.id)) return;
    setOwn((old) => (old.title === chapter.title && old.text === chapter.text ? old : chapter));
  }, [chapter]);

  const { shown, spot } = useMemo(() => {
    const [spot] = focus ? shiftMarks([focus], chapter.text, own.text) : [];
    const moved = shiftMarks(marks, chapter.text, own.text);
    return { spot, shown: toLines(own.text, spot ? [{ ...spot, marble: spot.marble ?? -1 }, ...moved] : moved) };
  }, [own.text, chapter.text, marks, focus]);

  // 量出引用占了哪一块，把透镜放上去；窗口大小或字体变化后重新量
  useLayoutEffect(() => {
    if (!spot) return setArea(null);
    const measure = () => {
      const origin = page.current!.getBoundingClientRect();
      const rects = [...page.current!.querySelectorAll("[data-focus]")].flatMap((piece) => [...piece.getClientRects()]);
      if (rects.length === 0) return setArea(null);
      const left = Math.min(...rects.map((r) => r.left)) - origin.left - PAD.x;
      const top = Math.min(...rects.map((r) => r.top)) - origin.top - PAD.y;
      const width = Math.max(...rects.map((r) => r.right)) - origin.left - left + PAD.x;
      const height = Math.max(...rects.map((r) => r.bottom)) - origin.top - top + PAD.y;
      setArea({ left, top, width: Math.round(width), height: Math.round(height) });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(page.current!, { box: "border-box" }); // 留白变了也要重新量
    return () => observer.disconnect();
  }, [shown, spot]);

  useEffect(() => {
    page.current!.querySelector("[data-focus]")?.scrollIntoView({ block: "center", behavior: CALM.matches ? "instant" : "smooth" });
  }, [focus?.at]);

  const change = (next: Partial<Chapter>) => {
    const written = { ...own, ...next };
    setOwn(written);
    if (!composing.current) onWrite(written); // 输入法还在组字，等选好了字再存
  };
  const compose = () => void (composing.current = true);
  /** 回车：新的一段和这一段缩进一样 */
  const newLine = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== "Enter" || event.nativeEvent.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
    const { value, selectionStart } = event.currentTarget;
    const line = value.slice(value.lastIndexOf("\n", selectionStart - 1) + 1, selectionStart);
    const [indent] = line.match(/^[ \t\u3000]*/)!;
    if (indent && document.execCommand("insertText", false, `\n${indent}`)) event.preventDefault(); // 这样插入的能用 Ctrl+Z 撤回
  };

  return (
    <article ref={page}>
      <textarea
        className="title"
        rows={1}
        aria-label="章名"
        placeholder="章名"
        spellCheck={false}
        readOnly={locked}
        value={own.title}
        onChange={({ target }) => change({ title: target.value.replace(/\s*\n\s*/g, " ") })}
        onCompositionStart={compose}
        onCompositionEnd={({ currentTarget }) => {
          composing.current = false;
          change({ title: currentTarget.value.replace(/\s*\n\s*/g, " ") });
        }}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
          event.preventDefault();
          box.current!.focus();
        }}
      />
      <div className="text">
        {/* 和输入框叠在一起、换行也一样的一份：撑开高度，画出标记 */}
        <div className="under" aria-hidden="true">
          {shown.map((line, i) =>
            line.marks.length === 0 ? (
              <Plain key={i} text={line.text} />
            ) : (
              <div key={i}>
                {toPieces(line.text, line.marks).map(({ start, text, marble }) => {
                  if (marble === null) return text;
                  const at = line.start + start;
                  const focused = spot !== undefined && at >= spot.start && at < spot.end;
                  return (
                    <mark key={start} data-marble={marble < 0 ? undefined : marble} data-focus={focused || undefined}>
                      {text}
                    </mark>
                  );
                })}
              </div>
            ),
          )}
        </div>
        <textarea
          ref={box}
          aria-label={`${own.title}的正文`}
          placeholder="从这里开始写"
          spellCheck={false}
          readOnly={locked}
          value={own.text}
          onChange={({ target }) => change({ text: target.value })}
          onCompositionStart={compose}
          onCompositionEnd={({ currentTarget }) => {
            composing.current = false;
            change({ text: currentTarget.value });
          }}
          onKeyDown={newLine}
        />
      </div>
      {area && spot && (
        <Glass
          className="lens"
          data-marble={spot.marble ?? undefined}
          aria-hidden="true"
          bezel={14}
          strength={12}
          frost={0.25}
          style={{ width: area.width, height: area.height, translate: `${area.left}px ${area.top}px` }}
        />
      )}
    </article>
  );
}
