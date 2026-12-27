import type { ReactNode } from "react";
import type { CheckedQuestion } from "../src/questions.ts";
import type { LocatedQuote } from "../src/quotes.ts";
import type { Chapter } from "../src/text.ts";
import { Marble } from "./glass.tsx";

/** marble 为空：以前问过的，或者跳过的 */
export type AskedQuestion = CheckedQuestion & { marble: number | null };
export type Status = { kind: "idle" | "finding" | "note" | "problem"; text: string };

type Props = {
  chapters: Chapter[];
  questions: AskedQuestion[];
  focusId: string | null;
  scope: { text: string; tooLong: boolean };
  status: Status;
  /** 有几个候选没通过检查 */
  droppedNote: string;
  /** 选服务商的那一组控件 */
  picker: ReactNode;
  onFind: () => void;
  onFocus: (id: string, quote: LocatedQuote, marble: number | null) => void;
  onSkip: (question: string) => void;
};

/** 引导：找三个问题，点出处看它在稿子里的位置 */
export function Guide({ chapters, questions, focusId, scope, status, droppedNote, picker, onFind, onFocus, onSkip }: Props) {
  const finding = status.kind === "finding";
  const current = questions.filter((q) => q.marble !== null);
  const earlier = questions.filter((q) => q.marble === null);
  const titleOf = (id: string) => chapters.find((c) => c.id === id)?.title ?? "已经不在稿子里的一章";

  const show = ({ question, quotes, marble }: AskedQuestion) => (
    <li key={question} className="question" data-marble={marble ?? undefined}>
      <Marble marble={marble} />
      <p>{question}</p>
      <ul>
        {quotes.map((quote, i) => {
          const id = `${question}#${i}`;
          return (
            <li key={id}>
              <button type="button" className="quote" aria-pressed={focusId === id} onClick={() => onFocus(id, quote, marble)}>
                <span>出处：{titleOf(quote.chapterId)}</span>
                <q>{quote.text}</q>
              </button>
            </li>
          );
        })}
      </ul>
      {marble !== null && (
        <button type="button" className="quiet" onClick={() => onSkip(question)}>
          跳过
        </button>
      )}
    </li>
  );

  return (
    <>
      <button type="button" className="button primary find" onClick={onFind} disabled={finding || scope.tooLong}>
        找三个问题
      </button>
      <p className="hint">{scope.text}</p>
      {picker}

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

      {current.length > 0 && <ol className="questions">{current.map(show)}</ol>}
      {droppedNote && <p className="hint">{droppedNote}</p>}
      {earlier.length > 0 && (
        <details>
          <summary>之前的问题（{earlier.length}）</summary>
          <ol className="questions">{earlier.map(show)}</ol>
        </details>
      )}
    </>
  );
}
