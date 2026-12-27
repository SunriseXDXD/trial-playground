import { type ReactNode, useEffect, useRef } from "react";
import { MAX_ANSWER_CHARS, MAX_OWN_QUESTION, MAX_PUSHES, MIN_ANSWER_CHARS, PUSH_NAMES } from "../src/config.ts";
import { countWords } from "../src/diff.ts";
import type { LocatedQuote } from "../src/quotes.ts";
import type { Chapter } from "../src/text.ts";
import type { BranchView, PushKind } from "../src/tree.ts";
import { Marble } from "./glass.tsx";
import type { AskedQuestion } from "./passages.ts";

export type Status = { kind: "idle" | "finding" | "note" | "problem"; text: string };
/** 写了一半的答案，和写了一半的自己的问题。收起面板、换一页都不会丢 */
export type Drafts = Record<string, string>;
export const OWN = "own";

type Props = {
  chapters: Chapter[];
  questions: AskedQuestion[];
  branches: BranchView[];
  drafts: Drafts;
  focusId: string | null;
  /** 从树或上面那条路径点过来的问题。at 每点一次就变 */
  aim: { id: string; at: number } | null;
  scope: { text: string; tooLong: boolean };
  status: Status;
  /** 正在推哪个问题，或者推的结果 */
  pushing: { id: string; status: Status } | null;
  /** 有几个候选没通过检查 */
  droppedNote: string;
  /** 选服务商的那一组控件 */
  picker: ReactNode;
  onFind: () => void;
  onFocus: (id: string, quote: LocatedQuote, marble: number | null) => void;
  /** 为空：不写了 */
  onDraft: (id: string, text: string | null) => void;
  onOwn: (question: string) => void;
  onAnswer: (id: string, answer: string) => void;
  onSkip: (id: string) => void;
  onPush: (id: string, kind: PushKind) => void;
  onFork: (question: AskedQuestion) => void;
  onOpen: (branch: string) => void;
  /** 去比较这个问题下面的枝条 */
  onConverge: (questionId: string) => void;
};

/** 哪种推法什么时候有用 */
const WHEN: Record<PushKind, string> = { ask: "答案还笼统", limit: "可能性太多", whatif: "走进死路" };

type WritingProps = { label: string; hint: string; value: string; least: number; most: number; done: string; onChange: (text: string) => void; onDone: () => void; onCancel: () => void };

/** 作者写一句的地方 */
function Writing({ label, hint, value, least, most, done, onChange, onDone, onCancel }: WritingProps) {
  return (
    <form
      className="reply"
      onSubmit={(event) => {
        event.preventDefault();
        onDone();
      }}
    >
      <textarea className="own" aria-label={label} placeholder={label} rows={3} maxLength={most} autoFocus value={value} onChange={({ target }) => onChange(target.value)} />
      <div className="row">
        <button type="submit" className="small" disabled={countWords(value) < least}>
          {done}
        </button>
        <button type="button" className="quiet" onClick={onCancel}>
          取消
        </button>
        <span className="hint">{hint}</span>
      </div>
    </form>
  );
}

/** 引导：找三个问题，先答一句，再推一把，然后开枝去写 */
export function Guide({ chapters, questions, branches, drafts, focusId, aim, scope, status, pushing, droppedNote, picker, ...on }: Props) {
  const finding = status.kind === "finding";
  const current = questions.filter((q) => !q.earlier);
  const earlier = questions.filter((q) => q.earlier);
  const titleOf = (id: string) => chapters.find((c) => c.id === id)?.title ?? "已经不在稿子里的一章";
  const list = useRef<HTMLOListElement>(null);
  useEffect(() => {
    if (aim) list.current?.querySelector(`[data-id="${aim.id}"]`)?.scrollIntoView({ block: "start" });
  }, [aim?.at]);

  const answering = ({ id, answer }: AskedQuestion) => (
    <Writing
      label="先写你自己的答案，一句话就好"
      hint={`至少 ${MIN_ANSWER_CHARS} 个字`}
      value={drafts[id]!}
      least={MIN_ANSWER_CHARS}
      most={MAX_ANSWER_CHARS}
      done={answer === null ? "写好了" : "改好了"}
      onChange={(text) => on.onDraft(id, text)}
      onDone={() => on.onAnswer(id, drafts[id]!)}
      onCancel={() => on.onDraft(id, null)}
    />
  );

  const answered = (question: AskedQuestion) => {
    const { id, answer, pushes } = question;
    const grown = branches.filter((b) => b.parentId === id);
    const left = MAX_PUSHES - pushes.length;
    const mine = pushing?.id === id ? pushing.status : null;
    return (
      <div className="reply">
        <p className="answer own">{answer}</p>
        <button type="button" className="quiet" onClick={() => on.onDraft(id, answer)}>
          改答案
        </button>
        {pushes.length > 0 && (
          <ul className="pushes">
            {pushes.map(({ kind, text, at }) => (
              <li key={at}>
                <span>{PUSH_NAMES[kind]}</span>
                <p>{text}</p>
              </li>
            ))}
          </ul>
        )}
        {left > 0 && (
          <div role="group" aria-label={`推我一把，还能推 ${left} 次`} className="kinds">
            <span className="hint">推我一把，还能推 {left} 次</span>
            {(Object.keys(PUSH_NAMES) as PushKind[]).map((kind) => (
              <button key={kind} type="button" disabled={mine?.kind === "finding"} onClick={() => on.onPush(id, kind)}>
                {PUSH_NAMES[kind]}
                <span>{WHEN[kind]}</span>
              </button>
            ))}
          </div>
        )}
        <div role="status" className="status" data-kind={mine?.kind}>
          {mine?.text && <p>{mine.text}</p>}
        </div>
        <button type="button" className="button primary" onClick={() => on.onFork(question)}>
          开枝试写
        </button>
        {grown.length > 0 && (
          <p className="grown">
            <span className="hint">已经开了</span>
            {grown.map((b) => (
              <button key={b.id} type="button" className="quiet own" onClick={() => on.onOpen(b.id)}>
                {b.title}
              </button>
            ))}
            <button type="button" className="quiet" onClick={() => on.onConverge(id)}>
              收拢
            </button>
          </p>
        )}
      </div>
    );
  };

  const show = (asked: AskedQuestion) => {
    const { id, question, quotes, marble, type, status, answer } = asked;
    return (
      <li key={id} data-id={id} className="question" data-marble={marble ?? undefined}>
        <Marble marble={marble} />
        <p className={type === "own" ? "own" : undefined}>{question}</p>
        {quotes.length > 0 && (
          <ul>
            {quotes.map((quote, i) => (
              <li key={i}>
                <button type="button" className="quote" aria-pressed={focusId === `${id}#${i}`} onClick={() => on.onFocus(`${id}#${i}`, quote, marble)}>
                  <span>出处：{titleOf(quote.chapterId)}</span>
                  <q>{quote.text}</q>
                </button>
              </li>
            ))}
          </ul>
        )}
        {drafts[id] !== undefined ? (
          answering(asked)
        ) : answer !== null ? (
          answered(asked)
        ) : (
          <div className="row">
            <button type="button" className="small" onClick={() => on.onDraft(id, "")}>
              答一句
            </button>
            {status === "open" && (
              <button type="button" className="quiet" onClick={() => on.onSkip(id)}>
                跳过
              </button>
            )}
          </div>
        )}
      </li>
    );
  };

  return (
    <>
      <button type="button" className="button primary find" onClick={on.onFind} disabled={finding || scope.tooLong}>
        找三个问题
      </button>
      <p className="hint">{scope.text}</p>
      {picker}

      {drafts[OWN] === undefined ? (
        <button type="button" className="quiet ask" onClick={() => on.onDraft(OWN, "")}>
          我自己有个问题
        </button>
      ) : (
        <Writing
          label="写下你自己的问题"
          hint="之后一样先答一句"
          value={drafts[OWN]}
          least={1}
          most={MAX_OWN_QUESTION}
          done="记下来"
          onChange={(text) => on.onDraft(OWN, text)}
          onDone={() => on.onOwn(drafts[OWN]!)}
          onCancel={() => on.onDraft(OWN, null)}
        />
      )}

      <div role="status" className="status" data-kind={status.kind}>
        {finding && (
          <span className="rolling">
            <Marble marble={null} />
            <Marble marble={null} />
            <Marble marble={null} />
          </span>
        )}
        {status.text && <p>{status.text}</p>}
      </div>

      {current.length > 0 && (
        <ol ref={list} className="questions">
          {current.map(show)}
        </ol>
      )}
      {droppedNote && <p className="hint">{droppedNote}</p>}
      {earlier.length > 0 && (
        <details>
          <summary>以前没答的和跳过的（{earlier.length}）</summary>
          <ol className="questions">{earlier.map(show)}</ol>
        </details>
      )}
    </>
  );
}
