import { type ReactNode, useState } from "react";
import { ALIVE_CHARS, MAIN, MAX_BRANCH_NAME, MAX_SEEDS } from "../src/config.ts";
import type { Chapter } from "../src/text.ts";
import type { BranchView, Question } from "../src/tree.ts";
import { Dialog, timeOf } from "./dialogs.tsx";
import { Glass } from "./glass.tsx";
import { pathTo } from "./passages.ts";

/** 种子要写满 300 字，所以写明还差多少 */
export function growth({ status, written }: BranchView): string {
  if (status === "seed") return `种子，新增 ${written} / ${ALIVE_CHARS} 字`;
  return `${status === "alive" ? "活枝" : "搁置"}，新增 ${written} 字`;
}

type PathProps = {
  branch: string;
  branches: BranchView[];
  questions: Question[];
  /** 正在看树 */
  onTree: boolean;
  onOpen: (branch: string) => void;
  onQuestion: (question: Question) => void;
  onFork: () => void;
  onShowTree: () => void;
};

/** 上边的一条：现在写在主稿上，还是哪条枝上。从问题开的枝，中间隔着那个问题 */
export function Path({ branch, branches, questions, onTree, onOpen, onQuestion, onFork, onShowTree }: PathProps) {
  const steps = pathTo<Question | BranchView>([...questions, ...branches], branch);
  return (
    <Glass className="path" role="navigation" aria-label="写在哪里" bezel={18} strength={60} frost={6}>
      <ol>
        <li>
          <button type="button" aria-current={branch === MAIN || undefined} onClick={() => onOpen(MAIN)}>
            主稿
          </button>
        </li>
        {steps.map((step) =>
          "question" in step ? (
            <li key={step.id}>
              <button type="button" className={step.type === "own" ? undefined : "told"} title={step.question} onClick={() => onQuestion(step)}>
                {step.question}
              </button>
            </li>
          ) : (
            <li key={step.id}>
              <button type="button" aria-current={step.id === branch || undefined} title={step.title} onClick={() => onOpen(step.id)}>
                {step.title}
              </button>
            </li>
          ),
        )}
      </ol>
      <button type="button" className="quiet" onClick={onFork}>
        开枝试写
      </button>
      <button type="button" className="quiet" aria-pressed={onTree} onClick={onShowTree}>
        树
      </button>
    </Glass>
  );
}

/** 在枝条上写的时候，一直看得见自己当时的答案，和选中的那句提示。太长时只露一行，点一下看全 */
export function Aim({ answer, hint }: { answer: string; hint: string | null }) {
  const [open, setOpen] = useState(false);
  return (
    <button type="button" className="aim" aria-expanded={open} title={open ? "收起" : "看全"} onClick={() => setOpen(!open)}>
      <span>你的答案</span>
      <span className="own">{answer}</span>
      {hint && (
        <>
          <span>提示</span>
          <span>{hint}</span>
        </>
      )}
    </button>
  );
}

type TreeProps = {
  branch: string;
  branches: BranchView[];
  questions: Question[];
  chapters: Chapter[];
  onOpen: (branch: string) => void;
  onQuestion: (question: Question) => void;
  onExport: (branch: string) => void;
  onPark: (branch: string, reason: string) => void;
  onUnpark: (branch: string) => void;
};

/** 树页：主稿、问题和所有枝条。点枝条就打开它，点问题就回到提它的地方 */
export function Tree({ branch, branches, questions, chapters, onOpen, onQuestion, onExport, onPark, onUnpark }: TreeProps) {
  const [parking, setParking] = useState<BranchView | null>(null);
  const titleOf = (chapterId: string) => chapters.find((c) => c.id === chapterId)?.title;
  const row = (id: string, title: string, about: ReactNode, tools?: ReactNode) => (
    <div className="limb" data-current={id === branch || undefined}>
      <button type="button" className="open" aria-current={id === branch || undefined} onClick={() => onOpen(id)}>
        <strong>{title}</strong>
        <span>
          {id === branch && "正在写。"}
          {about}
        </span>
      </button>
      {tools}
      <button type="button" className="quiet" aria-label={`导出${title}`} onClick={() => onExport(id)}>
        导出 txt
      </button>
    </div>
  );
  const limb = (b: BranchView) => {
    const start = titleOf(b.startChapterId);
    const parked = b.status === "parked";
    return (
      <li key={b.id}>
        {row(
          b.id,
          b.title,
          <>
            {growth(b)}。{parked && `理由：${b.reason}。`.replace(/([。！？…])。$/, "$1")}
            {start && `从「${start}」分出去，`}
            {timeOf(b.savedAt)}
            {"\u00a0"}保存
          </>,
          <button type="button" className="quiet" aria-label={`${parked ? "恢复" : "搁置"}${b.title}`} onClick={() => (parked ? onUnpark(b.id) : setParking(b))}>
            {parked ? "恢复" : "搁置"}
          </button>,
        )}
        {under(b.id)}
      </li>
    );
  };
  const under = (parentId: string) => {
    // 只问过、没答也没开枝的问题不放在树上，免得看不清
    const asked = questions.filter((q) => q.parentId === parentId && (q.answer !== null || q.type === "own"));
    const grown = branches.filter((b) => b.parentId === parentId);
    if (asked.length + grown.length === 0) return null;
    return (
      <ul>
        {asked.map((question) => {
          const { id, answer, chapterId, type } = question;
          const chapter = titleOf(chapterId);
          return (
            <li key={id}>
              <div className="limb">
                <button type="button" className="open asked" onClick={() => onQuestion(question)}>
                  <strong className={type === "own" ? "own" : undefined}>{question.question}</strong>
                  <span>
                    {chapter && `在「${chapter}」提的。`}
                    {answer === null ? "还没有回答" : "你的答案："}
                    {answer && <span className="own">{answer}</span>}
                  </span>
                </button>
              </div>
              {under(id)}
            </li>
          );
        })}
        {grown.map(limb)}
      </ul>
    );
  };
  return (
    <main className="manuscript tree" aria-label="树">
      <article>
        {row(MAIN, "主稿", "现在认定的版本")}
        {under(MAIN)}
        {branches.length === 0 && (
          <p className="hint">还没有枝条。写到拿不准的地方，点上面的「开枝试写」，在枝条上试着写。写成什么样，主稿都不会变。</p>
        )}
      </article>
      {parking && (
        <Dialog title={`搁置「${parking.title}」`} onClose={() => setParking(null)}>
          <p>写的字都留着，随时能打开，也能恢复。</p>
          <Reason
            onDone={(reason) => {
              setParking(null);
              onPark(parking.id, reason);
            }}
            onCancel={() => setParking(null)}
          />
        </Dialog>
      )}
    </main>
  );
}

/** 搁置的理由 */
function Reason({ onDone, onCancel }: { onDone: (reason: string) => void; onCancel: () => void }) {
  return (
    <form
      className="fields"
      onSubmit={(event) => {
        event.preventDefault();
        onDone(String(new FormData(event.currentTarget).get("reason")));
      }}
    >
      <label className="field">
        <span>为什么先放下？写一句，以后回来看得懂</span>
        <input name="reason" className="own" required maxLength={200} pattern=".*\S.*" autoComplete="off" autoFocus />
      </label>
      <div className="actions">
        <button type="submit" className="button primary">
          搁置
        </button>
        <button type="button" className="button" onClick={onCancel}>
          取消
        </button>
      </div>
    </form>
  );
}

type FullProps = { seeds: BranchView[]; onOpen: (branch: string) => void; onPark: (branch: string, reason: string) => void; onClose: () => void };

/** 种子满了：先写一条，或者搁置一条 */
export function Full({ seeds, onOpen, onPark, onClose }: FullProps) {
  const [parking, setParking] = useState<BranchView | null>(null);
  if (parking)
    return (
      <Dialog key="reason" title={`搁置「${parking.title}」`} onClose={onClose}>
        <p>写的字都留着，随时能打开，也能恢复。搁置之后，就能接着开新的枝条。</p>
        <Reason onDone={(reason) => onPark(parking.id, reason)} onCancel={() => setParking(null)} />
      </Dialog>
    );
  return (
    <Dialog key="full" title={`已经有 ${seeds.length} 颗种子了`} onClose={onClose}>
      <p>
        新写不到 {ALIVE_CHARS} 字的枝条叫种子，同时最多 {MAX_SEEDS} 颗。先把其中一条写下去，写满 {ALIVE_CHARS} 字就不算种子；或者搁置一条，再开新的。
      </p>
      <ul className="seeds">
        {seeds.map((seed) => (
          <li key={seed.id}>
            <p>
              <strong className="own">{seed.title}</strong>
              <span className="hint">新增 {seed.written} 字</span>
            </p>
            <button type="button" className="small" onClick={() => onOpen(seed.id)}>
              去写
            </button>
            <button type="button" className="quiet" onClick={() => setParking(seed)}>
              搁置
            </button>
          </li>
        ))}
      </ul>
      <div className="actions">
        <button type="button" className="button" onClick={onClose}>
          先不开
        </button>
      </div>
    </Dialog>
  );
}

type ForkProps = { from: string; chapter: string; question: Question | null; onDone: (title: string, hint?: string) => void; onClose: () => void };

/** 开枝试写。从问题开的，名字先用作者的答案，提示可以选一句带着 */
export function Fork({ from, chapter, question, onDone, onClose }: ForkProps) {
  const name = [...(question?.answer ?? "").replace(/\s+/g, " ")].slice(0, MAX_BRANCH_NAME).join("");
  const pushes = question?.pushes ?? [];
  return (
    <Dialog title="开枝试写" onClose={onClose}>
      <form
        className="fields"
        onSubmit={(event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          onDone(String(data.get("title")), String(data.get("hint") ?? "") || undefined);
        }}
      >
        <p>
          从{from}现在的样子分出去，接着写「{chapter}」。在枝条上怎么改，{from}都不会变，随时可以切换回来。
        </p>
        <label className="field">
          <span>想试什么？用一句话记下来，就是这条枝的名字</span>
          <input
            name="title"
            className="own"
            required
            maxLength={MAX_BRANCH_NAME}
            pattern=".*\S.*"
            autoComplete="off"
            autoFocus
            defaultValue={name}
            onFocus={({ target }) => target.select()}
          />
        </label>
        {pushes.length > 0 && (
          <fieldset className="hints">
            <legend className="hint">写的时候，上面会一直显示你的答案。再带上哪句提示？</legend>
            {pushes.map(({ text, at }, i) => (
              <label key={at}>
                <input type="radio" name="hint" value={text} defaultChecked={i === pushes.length - 1} />
                {text}
              </label>
            ))}
            <label>
              <input type="radio" name="hint" value="" />
              不带提示
            </label>
          </fieldset>
        )}
        <div className="actions">
          <button type="submit" className="button primary">
            开始试写
          </button>
          <button type="button" className="button" onClick={onClose}>
            取消
          </button>
        </div>
      </form>
    </Dialog>
  );
}
