import { type FormEvent, type ReactNode, useEffect, useState } from "react";
import type { BookView, EditAction } from "../src/book.ts";
import type { LocatedQuote } from "../src/quotes.ts";
import type { Edit } from "../src/revise.ts";
import type { Change, Character, Fact, Plot, Thread } from "../src/story.ts";
import { Edits } from "./Edits.tsx";
import { Marble } from "./glass.tsx";
import type { Status } from "./Guide.tsx";
import { Inline } from "./Inline.tsx";

type Props = {
  view: BookView;
  status: Status;
  /** 正在做的事读完了几章；没有在做时为空 */
  progress: { done: number; total: number } | null;
  focusId: string | null;
  /** 选服务商的那一组控件，要用 AI 时才显示 */
  picker: ReactNode;
  /** 整理这几章 */
  onRead: (chapterIds: string[]) => void;
  onStop: () => void;
  onRevise: () => void;
  onChange: (change: Change) => Promise<boolean>;
  onDismiss: (correctionId: string) => void;
  onSettle: (edit: Edit, decision: EditAction) => void;
  onAdoptAll: (correctionId: string) => void;
  onQuote: (id: string, quote: LocatedQuote) => void;
  onEdit: (edit: Edit) => void;
  onChapter: (chapterId: string) => void;
};

const TABS = ["人物卡", "章节梗概", "伏笔清单"] as const;
const STEP = { planted: "埋下", mentioned: "提到", resolved: "交代" };

/** 加一条：点开才出现的小表单 */
function Add({ label, fields, onAdd }: { label: string; fields: string[]; onAdd: (values: string[]) => void }) {
  const [open, setOpen] = useState(false);
  if (!open)
    return (
      <button type="button" className="quiet add" onClick={() => setOpen(true)}>
        {label}
      </button>
    );
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    onAdd(fields.map((field) => String(data.get(field)).trim()));
    setOpen(false);
  };
  return (
    <form className="adding" onSubmit={submit}>
      {fields.map((field, i) => (
        <input key={field} name={field} placeholder={field} aria-label={field} required maxLength={200} autoFocus={i === 0} pattern=".*\S.*" />
      ))}
      <button type="submit" className="small">
        加上
      </button>
      <button type="button" className="quiet" onClick={() => setOpen(false)}>
        取消
      </button>
    </form>
  );
}

const SHOWN = 3;
/** 出处很多时先列前几处 */
function Sources({ children }: { children: ReactNode[] }) {
  const [all, setAll] = useState(false);
  const rest = children.length - SHOWN;
  if (all || rest <= 1) return children;
  return (
    <>
      {children.slice(0, SHOWN)}
      <button type="button" className="quiet" onClick={() => setAll(true)}>
        还有 {rest} 处
      </button>
    </>
  );
}

const Remove = ({ label, onClick }: { label: string; onClick: () => void }) => (
  <button type="button" className="quiet remove" title="删掉" aria-label={`删掉${label}`} onClick={onClick}>
    ×
  </button>
);

/** 在下面改资料时，上面的「按修改调整稿子」可能不在眼前。看不见时，在底部留一个能跳上去的提示 */
function Reminder({ target, text }: { target: HTMLElement; text: string }) {
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => setHidden(!entry!.isIntersecting));
    observer.observe(target);
    return () => observer.disconnect();
  }, [target]);
  if (!hidden) return null;
  return (
    <button type="button" className="reminder" onClick={() => target.scrollIntoView({ block: "center" })}>
      {text}
    </button>
  );
}

export function StoryPanel(props: Props) {
  const { view, status, progress, focusId, picker, onChange, onQuote } = props;
  const { story, pending, edits } = view;
  const [tab, setTab] = useState<(typeof TABS)[number]>("人物卡");
  const [reviseButton, setReviseButton] = useState<HTMLButtonElement | null>(null);
  const busy = progress !== null;
  const titles = new Map(view.chapters.map((c) => [c.id, c.title]));
  const short = (chapterId: string) => titles.get(chapterId)?.match(/^\s*(\S+)/)?.[1] ?? "";

  const source = (id: string, quote: LocatedQuote, note = "") => {
    const key = `${id}:${quote.chapterId}:${quote.start}`;
    return (
      <button
        key={key}
        type="button"
        className="source"
        aria-pressed={focusId === key}
        title={`「${quote.text}」`}
        aria-label={`出处：${titles.get(quote.chapterId)}「${quote.text}」`}
        onClick={() => onQuote(key, quote)}
      >
        {short(quote.chapterId)}
        {note}
      </button>
    );
  };

  const fact = (character: Character, item: Fact, i: number) => {
    const { attr, value, was, mine, quotes } = item;
    const change = (to: { attr: string; value: string } | null) => onChange({ op: "fact", who: character.key, was: { attr, value }, to });
    const id = `${character.key}/${attr}/${value}`;
    return (
      <li key={i} className="fact">
        <Inline className="attr" value={attr} label={`${character.name}：这一条是哪方面的`} mine={mine} onSave={(next) => change({ attr: next, value })} />
        <div className="notes">
          <Inline value={value} label={`${character.name}的${attr}`} mine={mine} onSave={(next) => change({ attr, value: next })} />
          <Sources>{quotes.map((quote) => source(id, quote))}</Sources>
          {mine && <span className="mine">{was ? "你改过" : "你加的"}</span>}
          {was && (
            <button type="button" className="quiet" onClick={() => change(was)}>
              改回「{was.value === value ? was.attr : was.value}」
            </button>
          )}
        </div>
        <Remove label={`${character.name}的${attr}`} onClick={() => change(null)} />
      </li>
    );
  };

  const characterCard = (character: Character) => {
    const { key, name, aliases, former, facts, last, mine } = character;
    return (
      <li key={key} className="card">
        <header>
          <Inline className="name" value={name} label="人物名字" mine={mine} onSave={(to) => onChange({ op: "name", who: key, to })} />
          <Remove label={`人物${name}`} onClick={() => onChange({ op: "character", who: key, to: "removed" })} />
        </header>
        <p className="hint">
          {[
            former.length > 0 && name !== key && `原来叫${key}`,
            aliases.length > 0 && `也叫${aliases.join("、")}`,
            last && `${short(last.chapterId)}结束时：${last.state}`,
          ]
            .filter(Boolean)
            .join("。")}
        </p>
        {facts.length > 0 && <ul>{facts.map((item, i) => fact(character, item, i))}</ul>}
        <Add
          label="加一条"
          fields={["哪方面，例如惯用手", "是什么，例如左撇子"]}
          onAdd={([attr, value]) => onChange({ op: "fact", who: key, was: null, to: { attr: attr!, value: value! } })}
        />
      </li>
    );
  };

  const plotCard = ({ chapterId, title, happened, changed, read, mine }: Plot) => {
    const line = (field: "happened" | "changed", value: string, label: string) => (
      <>
        <dt>
          {label}
          {mine[field] && <span className="mine">你改过</span>}
        </dt>
        <dd>
          <Inline
            value={value}
            label={`${title}：${label}`}
            placeholder="点这里写"
            mine={mine[field]}
            onSave={(to) => onChange({ op: "plot", chapterId, field, was: value, to })}
          />
        </dd>
      </>
    );
    return (
      <li key={chapterId} className="card">
        <button type="button" className="chapter" onClick={() => props.onChapter(chapterId)}>
          {title}
        </button>
        {!read && <p className="hint">这一章还没整理。</p>}
        {view.stale.includes(chapterId) && <p className="hint">这一章后来改过，下面还是以前的。</p>}
        <dl>
          {line("happened", happened, "发生了什么")}
          {line("changed", changed, "局面有什么变化")}
        </dl>
      </li>
    );
  };

  const threadCard = ({ desc, resolved, steps, mine }: Thread, i: number) => {
    const was = { desc, resolved };
    return (
      <li key={i} className="card">
        <header>
          <Inline value={desc} label="伏笔" mine={mine} onSave={(next) => onChange({ op: "thread", was, to: { desc: next, resolved } })} />
          <Remove label={`伏笔${desc}`} onClick={() => onChange({ op: "thread", was, to: null })} />
        </header>
        <div className="notes">
          <Sources>{steps.map(({ action, quote }) => source(desc, quote, STEP[action]))}</Sources>
          <label className="check">
            <input type="checkbox" checked={resolved} onChange={() => onChange({ op: "thread", was, to: { desc, resolved: !resolved } })} />
            已经交代
          </label>
          {mine && <span className="mine">你改过</span>}
        </div>
      </li>
    );
  };

  const unfinished = story.unread.length > 0 || view.unmerged;
  const needsAi = !busy && (unfinished || pending.changes.length > 0);
  const { length: next } = pending.chapterIds;
  const remind = pending.started ? `还有 ${next + pending.more} 章没跟着看` : `改了 ${pending.changes.length} 处资料，稿子还没跟着看`;
  // 有改法等着作者决定时，先列出来
  const waiting = edits.some((e) => e.status === "open");
  const list = <Edits view={view} focusId={focusId} busy={busy} onFocus={props.onEdit} onSettle={props.onSettle} onAdoptAll={props.onAdoptAll} />;
  return (
    <>
      {busy && (
        <div className="working">
          <span className="rolling">
            <Marble marble={null} />
            <Marble marble={null} />
            <Marble marble={null} />
          </span>
          <p role="status">
            {status.text}
            {progress.total > 0 && `（${progress.done} / ${progress.total} 章）`}
          </p>
          <button type="button" className="quiet" onClick={props.onStop}>
            停下
          </button>
        </div>
      )}
      {!busy && status.text && (
        <p role="status" className="status" data-kind={status.kind}>
          {status.text}
        </p>
      )}

      {waiting && list}
      {!busy && pending.changes.length > 0 && (
        <section className="pending">
          <h3>{pending.started ? "还有几章没跟着看" : "你改了资料，稿子还没跟着看"}</h3>
          <ul>
            {pending.changes.map(({ id, text }) => (
              <li key={id}>
                <span>{text}</span>
                <button type="button" className="quiet" onClick={() => props.onDismiss(id)}>
                  稿子不用改
                </button>
              </li>
            ))}
          </ul>
          <button ref={setReviseButton} type="button" className="button primary" onClick={props.onRevise}>
            按修改调整稿子
          </button>
          <p className="hint">
            会查 {next} 章，大约调用 AI {next} 次。
            {pending.more > 0 && `还有 ${pending.more} 章，查完这些再点一次。`}
            只列出要改的地方，你点了「采用」，稿子才会变。
          </p>
        </section>
      )}
      {!busy && unfinished && (
        <section className="pending">
          <h3>
            {story.unread.length === view.chapters.length
              ? "还没有整理过故事资料"
              : story.unread.length > 0
                ? `有 ${story.unread.length} 章还没整理`
                : "还没把各章里的同一个人归到一起"}
          </h3>
          <button type="button" className={pending.changes.length > 0 ? "button" : "button primary"} onClick={() => props.onRead(story.unread)}>
            {story.unread.length === view.chapters.length ? "整理故事资料" : "接着整理"}
          </button>
        </section>
      )}
      {needsAi && picker}

      {!waiting && list}
      {!busy && !needsAi && view.stale.length > 0 && (
        <details className="stale">
          <summary>有 {view.stale.length} 章后来改过，资料还是以前的</summary>
          <p className="hint">接着写不受影响。想让资料跟上，再整理一次这几章；你自己改过的资料不会变。</p>
          {picker}
          <button type="button" className="button" onClick={() => props.onRead(view.stale)}>
            重新整理
          </button>
        </details>
      )}

      <div role="tablist" className="tabs" aria-label="故事资料">
        {TABS.map((name) => (
          <button key={name} type="button" role="tab" aria-selected={tab === name} onClick={() => setTab(name)}>
            {name}
          </button>
        ))}
      </div>
      <div role="tabpanel" aria-label={tab} className="cards">
        {tab === "人物卡" && (
          <>
            <ul>{story.characters.map(characterCard)}</ul>
            <Add label="加一个人物" fields={["名字"]} onAdd={([who]) => onChange({ op: "character", who: who!, to: "added" })} />
          </>
        )}
        {tab === "章节梗概" && <ul>{story.plots.map(plotCard)}</ul>}
        {tab === "伏笔清单" && (
          <>
            <ul>{story.threads.map(threadCard)}</ul>
            <Add label="加一条伏笔" fields={["伏笔是什么"]} onAdd={([desc]) => onChange({ op: "thread", was: null, to: { desc: desc!, resolved: false } })} />
          </>
        )}
      </div>
      {story.removed.length > 0 && (
        <details>
          <summary>删掉的（{story.removed.length}）</summary>
          <ul className="removed">
            {story.removed.map(({ label, undo }) => (
              <li key={label}>
                <span>{label}</span>
                <button type="button" className="quiet" onClick={() => onChange(undo)}>
                  放回来
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
      {edits.length === 0 && story.characters.length > 0 && !needsAi && !busy && (
        <p className="hint">点任何一条就能改。改完之后，可以让 AI 找出稿子里要跟着改的句子。</p>
      )}
      {reviseButton && <Reminder target={reviseButton} text={remind} />}
    </>
  );
}
