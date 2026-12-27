import { useMemo, useState } from "react";
import type { BookView, EditAction } from "../src/book.ts";
import { diffChars } from "../src/diff.ts";
import type { Edit } from "../src/revise.ts";
import type { Chapter } from "../src/text.ts";

type Props = {
  view: BookView;
  focusId: string | null;
  busy: boolean;
  onFocus: (edit: Edit) => void;
  onSettle: (edit: Edit, decision: EditAction) => void;
  onAdoptAll: (correctionId: string) => void;
};

/** 一句话里换掉的字：划掉的是原来的，楷体的是建议的 */
const Diff = ({ before, after }: { before: string; after: string }) =>
  diffChars(before, after).map(({ kind, text }, i) =>
    kind === "same" ? text : kind === "added" ? <ins key={i}>{text}</ins> : <del key={i}>{text}</del>,
  );

/** 改名只动两三个字，要带上前后文才看得出是哪一处 */
function around(chapter: Chapter, { start, current }: Edit): [string, string] {
  const before = chapter.text.slice(Math.max(start - 12, 0), start).split("\n").at(-1)!;
  const after = chapter.text.slice(start + current.length, start + current.length + 14).split("\n")[0]!;
  return [before.trimStart(), after];
}

function EditItem({ edit, chapter, focused, busy, onFocus, onSettle }: { edit: Edit; chapter: Chapter; focused: boolean } & Pick<Props, "busy" | "onFocus" | "onSettle">) {
  const [own, setOwn] = useState<string | null>(null);
  const { suggestion, current, reason, status } = edit;
  const [before, after] = useMemo(() => (current.length < 10 ? around(chapter, edit) : ["", ""]), [chapter, edit, current]);

  return (
    <li className="edit">
      <button type="button" className="quote" aria-pressed={focused} onClick={() => onFocus(edit)}>
        <span>{chapter.title}</span>
        <p>
          {before}
          {status === "open" && suggestion !== null ? <Diff before={current} after={suggestion} /> : current || "（这一句删掉了）"}
          {after}
        </p>
        {status === "open" && <span>{suggestion === null ? `${reason}。换几个字解决不了，要你自己写。` : reason}</span>}
      </button>
      {own !== null ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            onSettle(edit, { action: "adopt", text: own });
            setOwn(null);
          }}
        >
          <textarea aria-label="你来写这一句" autoFocus rows={3} value={own} onChange={({ target }) => setOwn(target.value)} />
          <div className="row">
            <button type="submit" className="small" disabled={busy}>
              改成这样
            </button>
            <button type="button" className="quiet" onClick={() => setOwn(null)}>
              取消
            </button>
          </div>
        </form>
      ) : (
        <div className="row">
          {status !== "open" ? (
            <button type="button" className="quiet" disabled={busy} onClick={() => onSettle(edit, { action: "undo" })}>
              {status === "adopted" ? "撤回，换回原文" : "重新考虑"}
            </button>
          ) : (
            <>
              {suggestion !== null && (
                <button type="button" className="small" disabled={busy} onClick={() => onSettle(edit, { action: "adopt", text: suggestion })}>
                  采用
                </button>
              )}
              <button type="button" className="quiet" disabled={busy} onClick={() => onSettle(edit, { action: "keep" })}>
                保留原文
              </button>
              <button type="button" className="quiet" disabled={busy} onClick={() => setOwn(current)}>
                我自己改
              </button>
            </>
          )}
        </div>
      )}
    </li>
  );
}

const SHOWN = 30; // 主角改名可能有几千处，一次只列这么多，处理掉一些再往后列

/** 稿子里要跟着资料改的地方。没点「采用」之前，稿子不会变 */
export function Edits({ view, focusId, busy, onFocus, onSettle, onAdoptAll }: Props) {
  const order = new Map(view.chapters.map((c, i) => [c.id, i]));
  const sorted = view.edits.toSorted((a, b) => order.get(a.chapterId)! - order.get(b.chapterId)! || a.start - b.start);
  const open = sorted.filter((e) => e.status === "open");
  const settled = sorted.filter((e) => e.status !== "open");
  const names = view.story.characters.filter((c) => c.former.length > 0);
  if (sorted.length === 0) return null;

  const show = (edit: Edit) => (
    <EditItem
      key={edit.id}
      edit={edit}
      chapter={view.chapters[order.get(edit.chapterId)!]!}
      focused={focusId === `edit:${edit.id}`}
      {...{ busy, onFocus, onSettle }}
    />
  );
  // 改名的几处放在一起，可以一次采用
  const renames = Map.groupBy(
    open.filter((e) => e.reason === "名字改了"),
    (e) => e.correctionId,
  );
  const others = open.filter((e) => !renames.has(e.correctionId));

  return (
    <section className="edits" aria-label="稿子里要跟着改的地方">
      {others.length > 0 && (
        <>
          <h3>稿子里要跟着改的地方（{others.length}）</h3>
          <ol>{others.map(show)}</ol>
        </>
      )}
      {[...renames].map(([id, edits]) => {
        const to = edits[0]!.suggestion!;
        const person = names.find((c) => c.name === to);
        return (
          <div key={id} className="rename">
            <h3>
              {person?.key ?? edits[0]!.current}改名{to}，稿子里有 {edits.length} 处
            </h3>
            <div className="row">
              <button type="button" className="small" disabled={busy} onClick={() => onAdoptAll(id)}>
                全部换成{to}
              </button>
            </div>
            <details>
              <summary>一处一处看</summary>
              <ol>{edits.slice(0, SHOWN).map(show)}</ol>
              {edits.length > SHOWN && <p className="hint">后面还有 {edits.length - SHOWN} 处，处理掉前面的会接着列出来。</p>}
            </details>
          </div>
        );
      })}
      {settled.length > 0 && (
        <details>
          <summary>处理过的（{settled.length}）</summary>
          <ol>{settled.slice(0, SHOWN).map(show)}</ol>
          {settled.length > SHOWN && <p className="hint">只列前 {SHOWN} 处。更早的样子可以在左下角的“存档”里恢复。</p>}
        </details>
      )}
    </section>
  );
}
