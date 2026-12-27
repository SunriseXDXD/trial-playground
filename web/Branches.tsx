import { type ReactNode, useContext, useEffect, useRef, useState } from "react";
import { ALIVE_CHARS, MAIN, MAX_BRANCH_NAME, MAX_SEEDS } from "../src/config.ts";
import type { Chapter } from "../src/text.ts";
import type { BranchView, Idea, Question, Why } from "../src/tree.ts";
import { Dialog, timeOf } from "./dialogs.tsx";
import { Glass } from "./glass.tsx";
import type { Status } from "./Guide.tsx";
import { isWithered, openIdeas, pathTo } from "./passages.ts";
import { Readers } from "./Reading.tsx";
import { PutAway, whyOf } from "./Why.tsx";

/** 种子要写满 300 字，所以写明还差多少 */
export function growth({ status, written }: BranchView): string {
  if (status === "seed") return `种子，新增 ${written} / ${ALIVE_CHARS} 字`;
  return `${{ alive: "活枝", adopted: "已采用", parked: "搁置", dead: "枯枝" }[status]}，新增 ${written} 字`;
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

/** 在枝条上写的时候，一直看得见自己当时的答案，和选中的那句提示；从灵感开的枝，看得见那条灵感。太长时只露一行，点一下看全 */
export function Aim({ answer, hint }: { answer: string | null; hint: string | null }) {
  const [open, setOpen] = useState(false);
  return (
    <button type="button" className="aim" aria-expanded={open} title={open ? "收起" : "看全"} onClick={() => setOpen(!open)}>
      {answer && (
        <>
          <span>你的答案</span>
          <span className="own">{answer}</span>
        </>
      )}
      {hint && (
        <>
          <span>{answer === null ? "灵感" : "提示"}</span>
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
  ideas: Idea[];
  chapters: Chapter[];
  /** 要灵感时会读哪几章，和要得怎么样了 */
  scope: { text: string; tooLong: boolean };
  status: Status;
  onInspire: () => void;
  /** 从这条灵感开枝 */
  onIdea: (idea: Idea) => void;
  onSource: (idea: Idea) => void;
  onSkipIdea: (ideaId: string) => void;
  onOpen: (branch: string) => void;
  onQuestion: (question: Question) => void;
  /** 去比较长在 parentId 下面的枝条，先看 first 这一条 */
  onConverge: (parentId: string, first?: string) => void;
  onExport: (branch: string) => void;
  onPark: (branch: string, why: Why) => void;
  onUnpark: (branch: string) => void;
};

/** 树页：主稿、问题和所有枝条。点枝条就打开它；点问题去比较它下面的枝条，还没有枝条的回到提它的地方。灵感用虚线挂着，点了才开枝 */
export function Tree({ branch, branches, questions, ideas, chapters, scope, status, onOpen, onQuestion, onConverge, onExport, onPark, onUnpark, ...on }: TreeProps) {
  const [parking, setParking] = useState<BranchView | null>(null);
  // 新的灵感可能挂在很下面，翻到那里
  const page = useRef<HTMLElement>(null);
  const latest = ideas.at(-1)?.createdAt;
  const seen = useRef(latest);
  useEffect(() => {
    if (latest === seen.current) return;
    seen.current = latest;
    [...page.current!.querySelectorAll(`[data-at="${latest}"]`)].at(-1)?.scrollIntoView({ block: "nearest" });
  }, [latest]);
  const { readings } = useContext(Readers);
  const heard = (id: string) => {
    const count = readings.filter((r) => r.branchId === id).length;
    return count > 0 && `${count} 条试读。`;
  };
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
      <div className="limb-tools">
        {tools}
        <button type="button" className="quiet" aria-label={`导出${title}`} onClick={() => onExport(id)}>
          导出
        </button>
      </div>
    </div>
  );
  const limb = (b: BranchView) => {
    const start = titleOf(b.startChapterId);
    const put = b.status !== "seed" && b.status !== "alive";
    return (
      <li key={b.id}>
        {row(
          b.id,
          b.title,
          <>
            {growth(b)}。{put && `理由：${whyOf(b, readings)}`}
            {heard(b.id)}
            {start && `从「${start}」分出去，`}
            {timeOf(b.savedAt)}
            {"\u00a0"}保存
          </>,
          <>
            <button type="button" className="quiet" aria-label={`收拢${b.title}`} onClick={() => onConverge(b.parentId, b.id)}>
              收拢
            </button>
            {b.status !== "adopted" && (
              <button type="button" className="quiet" aria-label={`${put ? "恢复" : "搁置"}${b.title}`} onClick={() => (put ? onUnpark(b.id) : setParking(b))}>
                {put ? "恢复" : "搁置"}
              </button>
            )}
          </>,
        )}
        {under(b.id)}
      </li>
    );
  };
  /** 一条灵感。还没开枝，所以用虚线连着 */
  const twig = (idea: Idea) => {
    const { id, text, quote, status, createdAt } = idea;
    return (
      <li key={id} className="idea" data-at={createdAt}>
        <div className="limb">
          <div className="open" onClick={() => on.onIdea(idea)}>
            <strong>{text}</strong>
            <span>
              {status === "skipped" && "跳过了。"}出处：{titleOf(quote.chapterId)}「{quote.text}」
            </span>
          </div>
          <div className="limb-tools">
            <button type="button" className="quiet" aria-label={`开枝试写：${text}`} onClick={() => on.onIdea(idea)}>
              开枝试写
            </button>
            <button type="button" className="quiet" aria-label={`看出处：${text}`} onClick={() => on.onSource(idea)}>
              看出处
            </button>
            {status === "open" && (
              <button type="button" className="quiet" aria-label={`跳过：${text}`} onClick={() => on.onSkipIdea(id)}>
                跳过
              </button>
            )}
          </div>
        </div>
      </li>
    );
  };
  const under = (parentId: string) => {
    // 只问过、没答也没开枝的问题不放在树上，免得看不清
    const asked = questions.filter((q) => q.parentId === parentId && (q.answer !== null || q.type === "own"));
    const all = branches.filter((b) => b.parentId === parentId);
    const { fresh, earlier } = openIdeas(ideas, parentId);
    if (asked.length + all.length + fresh.length + earlier.length === 0) return null;
    const withered = all.filter((b) => isWithered([...branches, ...questions], b.id, branch));
    const grown = all.filter((b) => !withered.includes(b));
    return (
      <ul>
        {asked.map((question) => {
          const { id, answer, chapterId, type } = question;
          const chapter = titleOf(chapterId);
          const below = branches.filter((b) => b.parentId === id);
          const settled = below.some((b) => b.status === "adopted") && below.every((b) => b.status !== "seed" && b.status !== "alive");
          return (
            <li key={id}>
              <div className="limb">
                <button type="button" className="open asked" onClick={() => (below.length > 0 ? onConverge(id) : onQuestion(question))}>
                  <strong className={type === "own" ? "own" : undefined}>{question.question}</strong>
                  <span>
                    {settled && "已收拢。"}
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
        {withered.length > 0 && (
          <li>
            <details className="withered">
              <summary>枯枝（{withered.length}）</summary>
              <ul>{withered.map(limb)}</ul>
            </details>
          </li>
        )}
        {fresh.map(twig)}
        {earlier.length > 0 && (
          <li className="idea">
            <details className="withered">
              <summary>以前的灵感（{earlier.length}）</summary>
              <ul>{earlier.map(twig)}</ul>
            </details>
          </li>
        )}
      </ul>
    );
  };
  return (
    <main ref={page} className="manuscript tree" aria-label="树">
      <article>
        <div className="inspire">
          <button type="button" className="button primary" disabled={status.kind === "finding" || scope.tooLong} onClick={on.onInspire}>
            点我获取灵感
          </button>
          <p className="hint">{scope.text}</p>
          <div role="status" className="status" data-kind={status.kind}>
            {status.text && <p>{status.text}</p>}
          </div>
        </div>
        {row(
          MAIN,
          "主稿",
          <>
            现在采用的版本。{heard(MAIN)}
          </>,
        )}
        {under(MAIN)}
        {branches.length + ideas.length === 0 && (
          <p className="hint">还没有枝条。遇到拿不准的情节，点上方的「开枝试写」。主稿不变。</p>
        )}
      </article>
      {parking && (
        <PutAway
          branch={parking}
          as="parked"
          onDone={(why) => {
            setParking(null);
            onPark(parking.id, why);
          }}
          onClose={() => setParking(null)}
        />
      )}
    </main>
  );
}

type FullProps = { seeds: BranchView[]; onOpen: (branch: string) => void; onPark: (branch: string, why: Why) => void; onClose: () => void };

/** 种子满了：先写一条，或者搁置一条 */
export function Full({ seeds, onOpen, onPark, onClose }: FullProps) {
  const [parking, setParking] = useState<BranchView | null>(null);
  if (parking)
    return (
      <PutAway
        key="reason"
        branch={parking}
        as="parked"
        more="搁置后，就能开新的枝条。"
        onDone={(why) => onPark(parking.id, why)}
        onClose={() => setParking(null)}
      />
    );
  return (
    <Dialog key="full" title={`已经有 ${seeds.length} 颗种子了`} onClose={onClose}>
      <p>
        新写不到 {ALIVE_CHARS} 字的枝条叫种子，最多同时有 {MAX_SEEDS} 颗。把其中一条写满 {ALIVE_CHARS} 字，或者搁置一条，就能开新的。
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

type ForkProps = { from: string; chapter: string | undefined; question: Question | null; idea: Idea | null; /** AI 写的草稿，开了枝就放进去 */ draft: string | null; onDone: (title: string, hint?: string) => void; onClose: () => void };

/** 开枝试写。从问题开的，名字先用作者的答案，提示可以选一句带着；从灵感和草稿开的，名字先用它的第一句 */
export function Fork({ from, chapter, question, idea, draft, onDone, onClose }: ForkProps) {
  const start = (idea?.text ?? draft)?.split(/[。！？\n]/)[0] ?? question?.answer ?? "";
  const name = [...start.replace(/\s+/g, " ")].slice(0, MAX_BRANCH_NAME).join("");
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
          从{from}分出一条枝{chapter && `，接着写「${chapter}」`}。{from}不变，随时可以切换回来。
        </p>
        {idea && (
          <p>
            <span className="hint">灵感</span> {idea.text}
          </p>
        )}
        <label className="field">
          <span>想试什么？写一句话，作为枝条的名字</span>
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
        {idea && <p className="hint">写作时，上方会显示这条灵感。</p>}
        {draft !== null && <p className="hint">开好以后，草稿接在「{chapter}」后面。</p>}
        {pushes.length > 0 && (
          <fieldset className="hints">
            <legend className="hint">写作时，上方会显示你的答案。再带上哪句提示？</legend>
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
