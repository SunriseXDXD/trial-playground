import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Chapter } from "../src/text.ts";
import { Glass } from "./glass.tsx";
import { type Mark, toParagraphs } from "./passages.ts";

type Props = {
  chapter: Chapter;
  marks: Mark[];
  /** 透镜正压着的那一处引用。at 每点一次就变，再点同一处也会重新滚过去 */
  focus: { start: number; end: number; marble: number | null; at: number } | null;
};
type Box = { left: number; top: number; width: number; height: number };

const PAD = { x: 18, y: 10 };

/** 正文。这里只能看；要改，在故事资料里一处一处地采用 */
export function Manuscript({ chapter, marks, focus }: Props) {
  const page = useRef<HTMLElement>(null);
  const [box, setBox] = useState<Box | null>(null);
  const shown = useMemo(() => {
    const extra = focus && { start: focus.start, end: focus.end, marble: focus.marble ?? -1 };
    return toParagraphs(chapter.text, extra ? [extra, ...marks] : marks);
  }, [chapter, marks, focus]);

  // 量出引用占了哪一块，把透镜放上去；窗口大小或字体变化后重新量
  useLayoutEffect(() => {
    const measure = () => {
      const origin = page.current!.getBoundingClientRect();
      const rects = [...page.current!.querySelectorAll("[data-focus]")].flatMap((piece) => [...piece.getClientRects()]);
      if (rects.length === 0) return setBox(null);
      const left = Math.min(...rects.map((r) => r.left)) - origin.left - PAD.x;
      const top = Math.min(...rects.map((r) => r.top)) - origin.top - PAD.y;
      const width = Math.max(...rects.map((r) => r.right)) - origin.left - left + PAD.x;
      const height = Math.max(...rects.map((r) => r.bottom)) - origin.top - top + PAD.y;
      setBox({ left, top, width: Math.round(width), height: Math.round(height) });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(page.current!, { box: "border-box" }); // 留白变了也要重新量
    return () => observer.disconnect();
  }, [shown]);

  useEffect(() => {
    const target = page.current!.querySelector("[data-focus]");
    if (target) target.scrollIntoView({ block: "center" });
    else page.current!.parentElement!.scrollTo({ top: 0, behavior: "instant" });
  }, [focus?.at, chapter.id]);

  return (
    <main className="manuscript" tabIndex={-1}>
      <article ref={page}>
        <h1>{chapter.title}</h1>
        {shown.map(({ start, pieces }) => {
          let at = start;
          return (
            <p key={start}>
              {pieces.map(({ text, marble }) => {
                const from = at;
                at += text.length;
                const focused = focus !== null && from >= focus.start && from < focus.end;
                if (marble === null) return text;
                return (
                  <mark key={from} data-marble={marble < 0 ? undefined : marble} data-focus={focused || undefined}>
                    {text}
                  </mark>
                );
              })}
            </p>
          );
        })}
        {box && focus && (
          <Glass
            className="lens"
            data-marble={focus.marble ?? undefined}
            aria-hidden="true"
            bezel={14}
            strength={12}
            frost={0.25}
            style={{ width: box.width, height: box.height, translate: `${box.left}px ${box.top}px` }}
          />
        )}
      </article>
    </main>
  );
}
