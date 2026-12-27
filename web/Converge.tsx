import { type CSSProperties, useContext, useEffect, useRef, useState } from "react";
import type { Purpose } from "../src/settings.ts";
import type { Choice, Step } from "../src/adopt.ts";
import type { Adopting, BookView, Comparison } from "../src/book.ts";
import { IMPACT_NAMES, MAIN } from "../src/config.ts";
import type { ImpactNote } from "../src/impact.ts";
import type { BranchView, Question, Why } from "../src/tree.ts";
import * as api from "./api.ts";
import { growth } from "./Branches.tsx";
import type { Drafts, Status } from "./Guide.tsx";
import { Beside, Changes } from "./Changes.tsx";
import { alignRows, besides } from "./passages.ts";
import { Readers, ReadingList } from "./Reading.tsx";
import { takeTurns } from "./turns.ts";
import { PutAway, type Putting, readWhy, WhyFields, whyOf } from "./Why.tsx";

const IDLE: Status = { kind: "idle", text: "" };
const AT_ONCE = 3; // 影响检查时，同时看几章
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

type Actions = {
  onOpen: (branch: string) => void;
  onQuestion: (question: Question) => void;
  /** 去看后文里的一处。into：在主稿还是哪条枝上 */
  onSee: (into: string, note: ImpactNote) => void;
  onPut: (branch: string, as: Putting, why: Why) => void;
  onRestore: (branch: string) => void;
  /** 采用成功了才返回 true */
  onAdopt: (adopting: Adopting) => Promise<boolean>;
  onConsent: (purpose: Purpose, scope: string, calls: string, report: (status: Status) => void, run: (ai: api.Ai) => Promise<void>) => void;
  onCalls: (calls: number) => void;
  onDraft: (key: string, text: string | null) => void;
};
type Props = Actions & {
  view: BookView;
  /** 比较长在哪里的枝条：一个问题，或者主稿、另一条枝 */
  parentId: string;
  /** 先看哪一条 */
  first: string | null;
  drafts: Drafts;
};

/** 一条枝的比较结果。稿子变了就重新比较 */
function useComparison(book: string, branch: string | undefined, version: number) {
  const [found, setFound] = useState<Comparison | null>(null);
  const [problem, setProblem] = useState("");
  useEffect(() => {
    if (!branch) return;
    let current = true;
    setProblem("");
    api.compareBranch(book, branch).then(
      (comparison) => current && setFound(comparison),
      (error) => current && setProblem(messageOf(error)),
    );
    return () => void (current = false);
  }, [book, branch, version]);
  return { comparison: found?.branch === branch ? found : null, problem, setFound };
}
type Compared = ReturnType<typeof useComparison>;

/** 收拢：并排看长在同一个地方的枝条，决定每一条的去留 */
export function Converge({ view, parentId, first, drafts, ...on }: Props) {
  const group = besides(view.branches, parentId);
  const [pair, setPair] = useState(() => {
    const ids = group.map((b) => b.id);
    const left = first ?? ids[0]!;
    return [left, ids.find((id) => id !== left)].filter((id) => id !== undefined);
  });
  const [adopting, setAdopting] = useState<string | null>(null);
  const [putting, setPutting] = useState<{ branch: BranchView; as: Putting } | null>(null);
  const [done, setDone] = useState("");
  /** 没采用成，多半是在别处又改过，重新比较一遍 */
  const [again, setAgain] = useState(0);
  const version = view.version + again;
  const compared = [useComparison(view.id, pair[0], version), useComparison(view.id, pair[1], version)] as const;
  const compareAgain = () => setAgain((n) => n + 1);

  const question = view.questions.find((q) => q.id === parentId);
  const above = view.branches.find((b) => b.id === parentId);
  const nameOf = (branch: string) => (branch === MAIN ? "主稿" : `「${view.branches.find((b) => b.id === branch)!.title}」`);
  const rows = alignRows(
    ...(compared.map(({ comparison }) => comparison?.changed.map(({ before, after }) => (after ?? before)!.id) ?? []) as [string[], string[]]),
    view.chapters.map((c) => c.id),
  );
  const all = compared.flatMap(({ comparison }) => comparison?.changed ?? []);
  /** 只有另一边改过的一章，这边说一声没改，免得空着一大块 */
  const missing = (chapterId: string) => {
    const { before, after } = all.find((c) => (c.after ?? c.before)!.id === chapterId)!;
    return before ? `${before.title}，这条枝没有改` : `${after!.title}，这条枝没有这一章`;
  };
  /** 换一条来看。选中的正好在另一边，就左右对调 */
  const choose = (side: number, branch: string) =>
    setPair((now) => now.map((id, i) => (i === side ? branch : id === branch ? now[side]! : id)));

  const at = pair.indexOf(adopting ?? "");
  if (adopting && at >= 0 && compared[at]!.comparison)
    return (
      <Adopt
        {...on}
        key={adopting}
        book={view.id}
        branch={group.find((b) => b.id === adopting)!}
        comparison={compared[at]!.comparison}
        into={nameOf(compared[at]!.comparison.into)}
        drafts={drafts}
        onCompared={compared[at]!.setFound}
        onStale={compareAgain}
        onBack={() => setAdopting(null)}
        onAdopt={async (body) => {
          const into = nameOf(compared[at]!.comparison!.into);
          if (!(await on.onAdopt(body))) {
            compareAgain();
            return false;
          }
          setAdopting(null);
          setDone(`已并入${into}。原来的${into}在「存档」里，随时可以恢复。`);
          return true;
        }}
      />
    );

  return (
    <main className="converge" aria-label="收拢">
      <header>
        <h1 className={!question || question.type === "own" ? "own" : undefined}>
          {question ? question.question : above ? `从「${above.title}」长出来的枝条` : "直接从主稿长出来的枝条"}
        </h1>
        <p className="hint">
          {group.length === 1 ? "只有一条枝。" : `一共 ${group.length} 条枝。`}
          只显示开枝后改过的章节。带底色或竖线的是新写的，划掉的是删去的。
        </p>
        {question && (
          <button type="button" className="quiet" onClick={() => on.onQuestion(question)}>
            回到这个问题
          </button>
        )}
      </header>
      <p role="status" className="done">
        {done}
      </p>
      <div className="panes" data-count={pair.length} style={{ "--rows": rows.length } as CSSProperties}>
        {pair.map((id, side) => (
          <Pane
            {...on}
            key={side}
            branch={group.find((b) => b.id === id)!}
            group={group}
            compared={compared[side]!}
            rows={rows}
            missing={missing}
            nameOf={nameOf}
            onChoose={(branch) => choose(side, branch)}
            onStart={() => {
              setDone("");
              setAdopting(id);
            }}
            onPutting={(branch, as) => setPutting({ branch, as })}
          />
        ))}
      </div>
      {putting && (
        <PutAway
          {...putting}
          onDone={(why) => {
            setPutting(null);
            setDone("");
            on.onPut(putting.branch.id, putting.as, why);
          }}
          onClose={() => setPutting(null)}
        />
      )}
    </main>
  );
}

type PaneProps = Pick<Actions, "onOpen" | "onSee" | "onRestore"> & {
  branch: BranchView;
  group: BranchView[];
  compared: Compared;
  rows: string[];
  missing: (chapterId: string) => string;
  nameOf: (branch: string) => string;
  onChoose: (branch: string) => void;
  onStart: () => void;
  onPutting: (branch: BranchView, as: Putting) => void;
};

/** 一条枝：改过哪几章，下面决定去留 */
function Pane({ branch, group, compared: { comparison, problem }, rows, missing, nameOf, onChoose, onOpen, onSee, onRestore, onStart, onPutting }: PaneProps) {
  const { id, title, status, answer, hint } = branch;
  const { readings } = useContext(Readers);
  const nothing = comparison !== null && comparison.steps.length === 0 && !comparison.moved;
  const changed = new Map(comparison?.changed.map((c) => [(c.after ?? c.before)!.id, c]));
  return (
    <section className="pane" aria-label={title}>
      <header>
        {group.length > 2 ? (
          <select className="own" aria-label="换一条枝来比较" value={id} onChange={({ target }) => onChoose(target.value)}>
            {group.map((b) => (
              <option key={b.id} value={b.id}>
                {b.title}
              </option>
            ))}
          </select>
        ) : (
          <h2 className="own">{title}</h2>
        )}
        <button type="button" className="quiet" aria-label={`打开${title}`} onClick={() => onOpen(id)}>
          打开
        </button>
        <p className="hint">{growth(branch)}</p>
      </header>
      <div className="about">
        {status !== "seed" && status !== "alive" && <p>理由：{whyOf(branch, readings)}</p>}
        {answer && (
          <p>
            <span className="hint">你的答案</span> <span className="own">{answer}</span>
          </p>
        )}
        {hint && (
          <p>
            <span className="hint">{answer === null ? "灵感" : "提示"}</span> {hint}
          </p>
        )}
        {problem && <p role="alert">{problem}</p>}
        {!comparison && !problem && <p className="hint">正在比较</p>}
        {comparison?.changed.length === 0 && !comparison.moved && <p className="hint">和开枝时一样，还没改过。</p>}
        {comparison?.moved && <p className="hint">调整过章节的顺序。</p>}
        {comparison && comparison.impact.notes.length > 0 && (
          <>
            <p className="hint">影响检查找到 {comparison.impact.notes.length} 处，点一下查看：</p>
            <Notes notes={comparison.impact.notes} onSee={(note) => onSee(comparison.into, note)} />
          </>
        )}
      </div>
      {rows.map((chapterId) => {
        const change = changed.get(chapterId);
        if (!change)
          return (
            <div key={chapterId} className="chapter-cell hint" data-empty>
              {comparison && missing(chapterId)}
            </div>
          );
        const { before, after } = change;
        const about = !before ? "新加的一章" : !after ? "删掉了这一章" : before.title !== after.title && `章名原来是「${before.title}」`;
        return (
          <div key={chapterId} className="chapter-cell">
            <h3 className="own">{(after ?? before)!.title}</h3>
            {about && <p className="hint">{about}</p>}
            <Changes before={before?.text ?? ""} after={after?.text ?? ""} />
          </div>
        );
      })}
      <div className="chapter-cell">
        <h3>朋友读过之后</h3>
        <ReadingList branch={id} />
      </div>
      <footer>
        {status !== "adopted" && (
          <button type="button" className="small" disabled={!comparison || nothing} onClick={onStart}>
            采用
          </button>
        )}
        {status !== "adopted" && status !== "parked" && status !== "dead" && (
          <button type="button" className="quiet" onClick={() => onPutting(branch, "parked")}>
            搁置
          </button>
        )}
        {status !== "adopted" && status !== "dead" && (
          <button type="button" className="quiet" onClick={() => onPutting(branch, "dead")}>
            留作枯枝
          </button>
        )}
        {(status === "adopted" || status === "parked" || status === "dead") && (
          <button type="button" className="quiet" onClick={() => onRestore(id)}>
            恢复
          </button>
        )}
        {status === "adopted" && <span className="hint">恢复后可以接着写，也可以再次采用。{comparison ? nameOf(comparison.into) : "上一级"}保持现在的样子</span>}
        {nothing && status !== "adopted" && <span className="hint">和{nameOf(comparison.into)}相同，没有可以采用的改动</span>}
      </footer>
    </section>
  );
}

/** 影响检查找到的几处 */
function Notes({ notes, onSee }: { notes: Comparison["impact"]["notes"]; onSee: (note: ImpactNote) => void }) {
  return (
    <ul className="notes-found">
      {notes.map((note) => (
        <li key={`${note.chapterId}:${note.quote.start}`}>
          <button type="button" className="quote" onClick={() => onSee(note)}>
            <span>
              {IMPACT_NAMES[note.type]}，{note.title}
            </span>
            <q>{note.quote.text}</q>
            <span>{note.note}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

type AdoptProps = Pick<Actions, "onAdopt" | "onConsent" | "onCalls" | "onDraft" | "onSee"> & {
  book: string;
  branch: BranchView;
  comparison: Comparison;
  /** 并到哪里的名字 */
  into: string;
  drafts: Drafts;
  onCompared: (comparison: Comparison) => void;
  /** 比较的结果可能旧了 */
  onStale: () => void;
  onBack: () => void;
};

const DOING = { change: "换成枝条上的", add: "新加这一章", remove: "删掉这一章" } as const;

/** 采用之前的最后一步：看清哪几章会变，两边都改过的选一份，写下理由 */
function Adopt({ book, branch, comparison, into, drafts, onCompared, onStale, onBack, ...on }: AdoptProps) {
  const { steps, stamp } = comparison;
  const top = useRef<HTMLHeadingElement>(null);
  useEffect(() => top.current!.focus(), []);
  const ownKey = (chapterId: string) => `own:${branch.id}:${chapterId}`;
  // 自己改到一半去看了别处，回来接着改
  const [uses, setUses] = useState<Record<string, Choice["use"]>>(() =>
    Object.fromEntries(steps.filter((s) => drafts[ownKey(s.id)] !== undefined).map((s) => [s.id, "own"])),
  );
  const whyKey = `why:${branch.id}`;
  const asked = steps.filter((s) => s.how === "ask");
  const textOf = ({ id, mine }: Step) => drafts[ownKey(id)] ?? mine?.text ?? "";
  const above = into === "主稿" ? "主稿" : "上一级";

  return (
    <main className="converge" aria-label={`采用「${branch.title}」`}>
      <form
        className="adopt"
        onSubmit={async (event) => {
          event.preventDefault();
          const why = readWhy(event.currentTarget);
          const choices = Object.fromEntries(
            asked.map((step): [string, Choice] => {
              const use = uses[step.id]!;
              return [step.id, use === "own" ? { use, text: textOf(step) } : { use }];
            }),
          );
          if (!(await on.onAdopt({ branch: branch.id, stamp, choices, ...why }))) return;
          for (const key of [whyKey, ...asked.map((s) => ownKey(s.id))]) on.onDraft(key, null);
        }}
      >
        <header>
          <h1 ref={top} tabIndex={-1}>
            采用<span className="own">「{branch.title}」</span>
          </h1>
          <p>
            把这条枝并入{into}。现在的{into}会先存档，随时可以恢复。枝条仍留在树上。
          </p>
        </header>

        <section>
          <h2>{steps.length === 0 ? `${into}的章节顺序会变，正文不变` : `${into}会变的章节`}</h2>
          {steps.map((step) =>
            step.how === "ask" ? (
              <Conflict
                key={step.id}
                step={step}
                into={into}
                above={above}
                use={uses[step.id]}
                own={textOf(step)}
                onUse={(use) => setUses((all) => ({ ...all, [step.id]: use }))}
                onOwn={(text) => on.onDraft(ownKey(step.id), text)}
              />
            ) : (
              <details key={step.id} className="step">
                <summary>
                  <span className="own">{(step.mine ?? step.now)!.title}</span>
                  <span className="hint">{DOING[step.how]}</span>
                </summary>
                {step.now && step.mine && step.now.title !== step.mine.title && <p className="hint">章名原来是「{step.now.title}」</p>}
                <Changes before={step.now?.text ?? ""} after={step.mine?.text ?? ""} />
              </details>
            ),
          )}
        </section>

        <Impact {...on} {...{ book, comparison, into, onCompared, onStale }} />

        <section className="fields">
          <h2>为什么采用它</h2>
          <WhyFields branch={branch.id} ask="写一句理由，方便以后回看" reason={drafts[whyKey]} onReason={(text) => on.onDraft(whyKey, text)} />
          <div className="actions">
            <button type="submit" className="button primary">
              采用
            </button>
            <button type="button" className="button" onClick={onBack}>
              先不采用
            </button>
          </div>
        </section>
      </form>
    </main>
  );
}

type ConflictProps = { step: Step; into: string; above: string; use?: Choice["use"]; own: string; onUse: (use: Choice["use"]) => void; onOwn: (text: string) => void };

/** 两边都改过的一章：并排看，选一份，或者自己改 */
function Conflict({ step: { id, now, mine }, into, above, use, own, onUse, onOwn }: ConflictProps) {
  const pick = (value: Choice["use"], label: string) => (
    <label>
      <input type="radio" name={`use:${id}`} required checked={use === value} onChange={() => onUse(value)} />
      {label}
    </label>
  );
  return (
    <fieldset className="conflict">
      <legend>
        <span className="own">{(now ?? mine)!.title}</span>
        <span className="hint">开枝后，{into}和枝条都改过这一章。用哪一份？</span>
      </legend>
      <div className="picks">
        {pick("parent", now ? `用${above}的` : `用${above}的，这一章已经删掉了`)}
        {pick("branch", mine ? "用枝条的" : "用枝条的，这一章已经删掉了")}
      </div>
      {now && mine && now.title !== mine.title && (
        <div className="picks own">
          <span>{now.title}</span>
          <span>{mine.title}</span>
        </div>
      )}
      <Beside left={now?.text ?? ""} right={mine?.text ?? ""} />
      {now && mine && (
        <>
          <div className="picks">{pick("own", "我自己改")}</div>
          {use === "own" && (
            <label className="field">
              <span>在枝条的这一份上修改，改好后写进{into}</span>
              <textarea className="own" rows={12} value={own} onChange={({ target }) => onOwn(target.value)} />
            </label>
          )}
        </>
      )}
    </fieldset>
  );
}

type ImpactProps = Pick<Actions, "onConsent" | "onCalls" | "onSee"> & Pick<AdoptProps, "book" | "comparison" | "into" | "onCompared" | "onStale">;

/** 影响检查：看后文有没有对不上的地方。只提醒，不查也能采用 */
function Impact({ book, comparison, into, onConsent, onCalls, onSee, onCompared, onStale }: ImpactProps) {
  const { branch, stamp, impact } = comparison;
  const { chapterIds, more, checked, notes, cut } = impact;
  const [status, setStatus] = useState(IDLE);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const stopped = useRef(false);
  useEffect(() => {
    stopped.current = false;
    return () => void (stopped.current = true); // 离开这一步，就不再往下查
  }, []);

  const check = async (ai: api.Ai) => {
    stopped.current = false;
    let seen = checked.length;
    setProgress({ done: 0, total: chapterIds.length });
    try {
      const next = async (chapterId: string) => {
        if (stopped.current) return;
        const { comparison: now, calls } = await api.checkImpact(book, { branch, chapterId, stamp }, ai);
        onCalls(calls);
        setProgress((p) => p && { ...p, done: p.done + 1 });
        // 几章同时查，先发的可能后到
        if (now.impact.checked.length < seen) return;
        seen = now.impact.checked.length;
        onCompared(now);
      };
      await takeTurns(chapterIds, AT_ONCE, next, () => stopped.current);
      setStatus(stopped.current ? { kind: "note", text: "已停下。查过的结果都已保存。" } : IDLE);
    } catch (error) {
      setStatus({ kind: "problem", text: messageOf(error) });
      onStale();
    } finally {
      setProgress(null);
    }
  };

  const { length } = chapterIds;
  const rest = more > 0 ? `先查最近的 ${length} 章，另有 ${more} 章。` : `后面有 ${length} 章可能受影响。`;
  return (
    <section>
      <h2>影响检查</h2>
      {length === 0 && checked.length === 0 && <p className="hint">后面没有可能受影响的章节，不用查。</p>}
      {length > 0 && !progress && (
        <>
          <p className="hint">
            让 AI 检查改动后面的章节，找出对不上的地方。只提醒，不改稿子，也可以跳过。{rest}
            {cut && "改动较长，只用前面约 1 万字来查。"}
          </p>
          <button
            type="button"
            className="small"
            onClick={() => onConsent("check", `这次改动的段落，和后面的 ${length} 章`, `大约调用 ${length} 次`, setStatus, check)}
          >
            {checked.length > 0 ? "接着查" : "查一查"}
          </button>
        </>
      )}
      {progress && (
        <p className="working">
          正在看后文，{progress.done} / {progress.total} 章
          <button type="button" className="quiet" onClick={() => (stopped.current = true)}>
            停下
          </button>
        </p>
      )}
      <div role="status" className="status" data-kind={status.kind}>
        {status.text && <p>{status.text}</p>}
      </div>
      {checked.length > 0 && !progress && (
        <p>
          查了 {checked.length} 章，{notes.length === 0 ? "没有找到对不上的地方。" : `有 ${notes.length} 处可能对不上，采用后仍会保留。点一下，查看原文：`}
        </p>
      )}
      {notes.length > 0 && <Notes notes={notes} onSee={(note) => onSee(comparison.into, note)} />}
    </section>
  );
}
