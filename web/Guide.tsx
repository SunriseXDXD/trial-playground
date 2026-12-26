import type { ServiceInfo, ServiceOptions } from "../src/ai/services.ts";
import type { CheckedQuestion } from "../src/questions.ts";
import type { Chapter } from "../src/text.ts";
import { Glass, Marble } from "./glass.tsx";

/** marble 为空：以前问过的，或者跳过的 */
export type AskedQuestion = CheckedQuestion & { marble: number | null };
export type Focus = { question: string; quote: number; at: number };
export type Status = { kind: "idle" | "finding" | "note" | "problem"; text: string };

type Props = {
  chapters: Chapter[];
  questions: AskedQuestion[];
  focus: Focus | null;
  scope: { text: string; tooLong: boolean };
  status: Status;
  /** 有几个候选没通过检查 */
  droppedNote: string;
  services: ServiceInfo[];
  choice: ServiceOptions;
  sample: boolean;
  onChoose: (choice: ServiceOptions) => void;
  onFind: () => void;
  onFocus: (question: string, quote: number) => void;
  onSkip: (question: string) => void;
  onClose: () => void;
};

const CUSTOM = "custom";

export function Guide(props: Props) {
  const { chapters, questions, focus, scope, status, droppedNote, services, choice, sample } = props;
  const { onChoose, onFind, onFocus, onSkip, onClose } = props;
  const finding = status.kind === "finding";
  const current = questions.filter((q) => q.marble !== null);
  const earlier = questions.filter((q) => q.marble === null);
  const titleOf = (id: string) => chapters.find((c) => c.id === id)?.title ?? "";
  const selected = choice.service ?? CUSTOM;

  const show = ({ question, quotes, marble }: AskedQuestion) => (
    <li key={question} className="question" data-marble={marble ?? undefined}>
      <Marble marble={marble} />
      <p>{question}</p>
      <ul>
        {quotes.map((quote, i) => (
          <li key={`${quote.chapterId}-${quote.start}`}>
            <button
              type="button"
              className="quote"
              aria-pressed={focus?.question === question && focus.quote === i}
              onClick={() => onFocus(question, i)}
            >
              <span>出处：{titleOf(quote.chapterId)}</span>
              <q>{quote.text}</q>
            </button>
          </li>
        ))}
      </ul>
      {marble !== null && (
        <button type="button" className="quiet" onClick={() => onSkip(question)}>
          跳过
        </button>
      )}
    </li>
  );

  return (
    <Glass className="panel guide" role="complementary" aria-label="引导">
      <div className="scroll">
        <header>
          <h2>引导</h2>
          <button type="button" className="quiet" onClick={onClose}>
            收起
          </button>
        </header>

        <button type="button" className="button primary find" onClick={onFind} disabled={finding || scope.tooLong}>
          找三个问题
        </button>
        <p className="hint">{scope.text}</p>

        <label className="field">
          <span>交给谁读</span>
          <select
            value={selected}
            disabled={finding}
            onChange={({ target }) => onChoose(target.value === CUSTOM ? { baseURL: "", model: "" } : { service: target.value })}
          >
            {sample && <option value="demo">演示数据（不联网）</option>}
            {services.map(({ id, label, ready }) => (
              <option key={id} value={id}>
                {label}
                {ready ? "" : "（还没有密钥）"}
              </option>
            ))}
            <option value={CUSTOM}>其他服务商或本机模型</option>
          </select>
        </label>
        {selected === CUSTOM && (
          <>
            <label className="field">
              <span>地址</span>
              <input
                type="url"
                placeholder="https://api.moonshot.cn/v1"
                value={choice.baseURL ?? ""}
                onChange={({ target }) => onChoose({ ...choice, baseURL: target.value })}
              />
            </label>
            <label className="field">
              <span>模型名称</span>
              <input value={choice.model ?? ""} onChange={({ target }) => onChoose({ ...choice, model: target.value })} />
            </label>
            <p className="hint">名称以服务商的文档为准。密钥放在环境变量 AI_API_KEY 里，本机模型不需要。</p>
          </>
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

        {current.length > 0 && <ol className="questions">{current.map(show)}</ol>}
        {droppedNote && <p className="hint">{droppedNote}</p>}
        {earlier.length > 0 && (
          <details>
            <summary>之前的问题（{earlier.length}）</summary>
            <ol className="questions">{earlier.map(show)}</ol>
          </details>
        )}
      </div>
    </Glass>
  );
}
