import { useState } from "react";
import type { Arrangement } from "../src/book.ts";
import type { Chapter } from "../src/text.ts";
import { Dialog } from "./dialogs.tsx";
import { Glass, Marble } from "./glass.tsx";
import type { AskedQuestion } from "./passages.ts";

type Props = {
  bookName: string;
  chapters: Chapter[];
  /** 正在写的章节。看树的时候为空 */
  currentId: string | null;
  questions: AskedQuestion[];
  theme: string;
  onTurn: (chapterId: string) => void;
  onArrange: (how: Arrangement) => void;
  /** 从光标处分成两章 */
  onSplit: (chapterId: string) => void;
  onArchives: () => void;
  onExport: () => void;
  /** 请朋友试读 */
  onReadings: () => void;
  onTheme: () => void;
  onLeave: () => void;
  onConfigure: () => void;
};

/** 左边的章节列表 */
export function Shelf({ bookName, chapters, currentId, questions, theme, ...on }: Props) {
  const [open, setOpen] = useState<string | null>(null);
  const [removing, setRemoving] = useState<Chapter | null>(null);

  const tools = (chapter: Chapter, i: number) => {
    const { id } = chapter;
    const tool = (label: string, work: () => void, disabled = false) => (
      <button
        type="button"
        className="quiet"
        disabled={disabled}
        onClick={() => {
          setOpen(null);
          work();
        }}
      >
        {label}
      </button>
    );
    return (
      <div className="tools" role="group" aria-label={`调整「${chapter.title}」`}>
        {tool("上移", () => on.onArrange({ action: "up", chapterId: id }), i === 0)}
        {tool("下移", () => on.onArrange({ action: "down", chapterId: id }), i === chapters.length - 1)}
        {tool("在后面加一章", () => on.onArrange({ action: "add", after: id }))}
        {tool("从光标处分成两章", () => on.onSplit(id))}
        {tool("并到上一章", () => on.onArrange({ action: "join", chapterId: id }), i === 0)}
        {tool("删掉这一章", () => setRemoving(chapter), chapters.length === 1)}
      </div>
    );
  };

  return (
    <Glass className="panel shelf" role="navigation" aria-label="章节">
      <div className="scroll">
        <header>
          <h2>{bookName}</h2>
        </header>
        <ol>
          {chapters.map((chapter, i) => {
            const { id, title } = chapter;
            const here = questions.filter((q) => q.marble !== null && q.quotes.some((quote) => quote.chapterId === id));
            const isCurrent = id === currentId;
            return (
              <li key={id} data-current={isCurrent || undefined}>
                <button type="button" className="turn" aria-current={isCurrent || undefined} onClick={() => on.onTurn(id)}>
                  <span>{title || "没有章名"}</span>
                  {here.length > 0 && (
                    <span className="spots" title="这一章有问题的出处">
                      {here.map((q) => (
                        <Marble key={q.id} marble={q.marble} />
                      ))}
                    </span>
                  )}
                </button>
                {isCurrent && (
                  <button
                    type="button"
                    className="quiet more"
                    title="调整这一章"
                    aria-label={`调整「${title}」`}
                    aria-expanded={open === id}
                    onClick={() => setOpen(open === id ? null : id)}
                  >
                    ⋯
                  </button>
                )}
                {isCurrent && open === id && tools(chapter, i)}
              </li>
            );
          })}
        </ol>
        <button type="button" className="quiet new" onClick={() => on.onArrange({ action: "add", after: chapters.at(-1)!.id })}>
          + 新章节
        </button>
      </div>
      <footer>
        <button type="button" className="quiet" onClick={on.onLeave}>
          换一份稿子
        </button>
        <button type="button" className="quiet" onClick={on.onArchives}>
          存档
        </button>
        <button type="button" className="quiet" onClick={on.onExport}>
          导出
        </button>
        <button type="button" className="quiet" onClick={on.onReadings}>
          试读
        </button>
        <button type="button" className="quiet" onClick={on.onTheme}>
          {theme === "night" ? "日间" : "夜间"}
        </button>
        <button type="button" className="quiet" onClick={on.onConfigure}>
          设置
        </button>
      </footer>
      {removing && (
        <Dialog title={`删掉「${removing.title}」？`} onClose={() => setRemoving(null)}>
          <p>删之前会先存档，以后在「存档」里恢复，就能找回来。</p>
          <div className="actions">
            <button
              type="button"
              className="button primary"
              onClick={() => {
                on.onArrange({ action: "remove", chapterId: removing.id });
                setRemoving(null);
              }}
            >
              删掉这一章
            </button>
            <button type="button" className="button" autoFocus onClick={() => setRemoving(null)}>
              不删
            </button>
          </div>
        </Dialog>
      )}
    </Glass>
  );
}
