import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { Recording } from "../src/book.ts";
import { MAX_READER_CHARS, MAX_READING_CHARS, READING_QUESTIONS } from "../src/config.ts";
import { type Chapter, composeCard, countChars } from "../src/text.ts";
import type { Card, Reading } from "../src/tree.ts";
import { Dialog, timeOf } from "./dialogs.tsx";

/** 整本书的试读记录，几个地方都要看和加 */
export const Readers = createContext<{
  readings: Reading[];
  cards: Card[];
  /** 主稿或一条枝叫什么 */
  nameOf: (branch: string) => string;
  onCard: (branch: string) => void;
  /** 记一条，或者改以前记的 */
  onRecord: (branch: string, reading?: Reading) => void;
}>(null!);

const WANTS: Record<Reading["wantsMore"], string> = { yes: "想看下一章", no: "不想看下一章", unsure: "没说清" };
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
const titlesOf = ({ titles }: Card) => titles.map((title) => `「${title}」`).join("");

/** 朋友读过这一份以后说了什么 */
export function ReadingList({ branch }: { branch: string }) {
  const { readings, cards, onCard, onRecord } = useContext(Readers);
  const mine = readings.filter((r) => r.branchId === branch);
  return (
    <div className="readings">
      {mine.length === 0 && <p className="hint">还没有朋友的回复。</p>}
      <ul>
        {mine.map((reading) => {
          const { id, reader, stoppedAt, heroWants, wantsMore, words, commit, at } = reading;
          const card = cards.find((c) => c.commit === commit && c.branchId === branch);
          return (
            <li key={id}>
              <p>
                <strong>{reader}</strong>，{wantsMore === "unsure" ? "想不想看下一章，没说清" : WANTS[wantsMore]}
                <button type="button" className="quiet" aria-label={`改${reader}的试读记录`} onClick={() => onRecord(branch, reading)}>
                  改
                </button>
              </p>
              {stoppedAt && <p>想停下来的地方：{stoppedAt}</p>}
              {heroWants && <p>主角最想要的：{heroWants}</p>}
              {words && <p>还说：{words}</p>}
              <p className="hint">{card ? `读的是 ${timeOf(card.at)} 发出去的${titlesOf(card)}` : `读的是 ${timeOf(at)} 的样子`}</p>
            </li>
          );
        })}
      </ul>
      <div className="row">
        <button type="button" className="small" onClick={() => onCard(branch)}>
          做试读卡
        </button>
        <button type="button" className="quiet" onClick={() => onRecord(branch)}>
          记一条试读
        </button>
      </div>
    </div>
  );
}

/** 选「读者反应」时，挑出依据的是哪几条。刚记下的自动选上 */
export function PickReadings({ branch, onCount }: { branch: string; onCount: (count: number) => void }) {
  const { readings, nameOf, onRecord } = useContext(Readers);
  const seen = useRef(new Set(readings.map((r) => r.id)));
  const [picked, setPicked] = useState<string[]>([]);
  useEffect(() => {
    const fresh = readings.filter((r) => !seen.current.has(r.id)).map((r) => r.id);
    if (fresh.length === 0) return;
    for (const id of fresh) seen.current.add(id);
    setPicked((old) => [...old, ...fresh]);
  }, [readings]);
  useEffect(() => onCount(picked.length), [picked.length]);

  // 这条枝自己的排在前面
  const listed = [...readings.filter((r) => r.branchId === branch), ...readings.filter((r) => r.branchId !== branch)];
  return (
    <fieldset className="heard">
      <legend className="hint">依据哪几条试读记录？</legend>
      {listed.length === 0 && <p>还没有试读记录，先记一条。</p>}
      {listed.map(({ id, reader, branchId, wantsMore, stoppedAt, heroWants, words }) => (
        <label key={id}>
          <input
            type="checkbox"
            name="reading"
            value={id}
            checked={picked.includes(id)}
            onChange={({ target }) => setPicked((old) => (target.checked ? [...old, id] : old.filter((i) => i !== id)))}
          />
          <span>
            {reader}，{branchId !== branch && `读的是${nameOf(branchId)}，`}
            {[wantsMore !== "unsure" && WANTS[wantsMore], words || stoppedAt || heroWants].filter(Boolean).join("，")}
          </span>
        </label>
      ))}
      <button type="button" className="quiet" onClick={() => onRecord(branch)}>
        记一条试读
      </button>
    </fieldset>
  );
}

type MakeProps = {
  bookName: string;
  branch: string;
  /** 正在看的章节 */
  currentId: string;
  load: (branch: string) => Promise<{ chapters: Chapter[]; suggested: string[] }>;
  /** 复制出去之后，记下发的是哪一份 */
  onCopied: (branch: string, chapterIds: string[]) => Promise<void>;
  onClose: () => void;
};

/** 做试读卡：选几章，复制一段能直接发给朋友的文字 */
export function MakeCard({ bookName, branch, currentId, load, onCopied, onClose }: MakeProps) {
  const [chapters, setChapters] = useState<Chapter[] | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [status, setStatus] = useState("");
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    load(branch).then(
      ({ chapters, suggested }) => {
        const written = chapters.filter((c) => c.text.trim() !== "");
        const one = written.find((c) => c.id === currentId) ?? written.at(-1);
        setChapters(written);
        setPicked(suggested.length > 0 ? suggested : one ? [one.id] : []);
      },
      (error) => setStatus(messageOf(error)),
    );
  }, []);
  const chosen = chapters?.filter((c) => picked.includes(c.id)) ?? [];
  const card = useMemo(() => (chosen.length > 0 ? composeCard(bookName, chosen) : ""), [chapters, picked]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(card).catch(() => {
        // 浏览器不让直接复制时，换老办法
        box.current!.select();
        if (!document.execCommand("copy")) throw new Error("浏览器不让复制。请在上面的文字里按 Ctrl+A 全选，再按 Ctrl+C。");
      });
      await onCopied(branch, chosen.map((c) => c.id));
      setStatus("复制好了，可以去发给朋友。收到回复后，点「记一条试读」填进来。");
    } catch (error) {
      setStatus(messageOf(error));
    }
  };
  return (
    <Dialog title="做试读卡" onClose={onClose}>
      <p>选几章给朋友看。复制之后由你自己发，工具不会替你发给任何人。</p>
      {chapters?.length === 0 && <p>还没有写好的章节。</p>}
      <div className="chosen" role="group" aria-label="给朋友看哪几章">
        {chapters?.map(({ id, title, text }) => (
          <label key={id}>
            <input
              type="checkbox"
              checked={picked.includes(id)}
              onChange={({ target }) => setPicked((old) => (target.checked ? [...old, id] : old.filter((i) => i !== id)))}
            />
            <span className="own">{title || "没有章名"}</span>
            <span className="hint">{countChars(text)} 字</span>
          </label>
        ))}
      </div>
      <label className="field">
        <span>发给朋友的文字</span>
        <textarea ref={box} readOnly rows={8} value={card} />
      </label>
      <p role="status">{status}</p>
      <div className="actions">
        <button type="button" className="button primary" disabled={card === ""} onClick={copy}>
          复制
        </button>
        <button type="button" className="button" onClick={onClose}>
          关闭
        </button>
      </div>
    </Dialog>
  );
}

type RecordProps = { branch: string; reading?: Reading; onDone: (recording: Recording) => Promise<void>; onClose: () => void };

/** 记一条试读，或者改以前记的 */
export function Record({ branch, reading, onDone, onClose }: RecordProps) {
  const { cards, nameOf } = useContext(Readers);
  const [problem, setProblem] = useState("");
  const mine = cards.filter((c) => c.branchId === branch).toReversed();
  const said = (name: "stoppedAt" | "heroWants" | "words", label: string) => (
    <label className="field">
      <span>{label}</span>
      <textarea name={name} rows={2} maxLength={MAX_READING_CHARS} defaultValue={reading?.[name]} />
    </label>
  );
  return (
    <Dialog title={reading ? `改${reading.reader}的试读记录` : "记一条试读"} onClose={onClose}>
      <p>朋友读的是{nameOf(branch)}。照他们的原话记就好，没回答的可以空着。</p>
      <form
        className="fields"
        onSubmit={async (event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          const text = (name: string) => String(data.get(name) ?? "");
          try {
            await onDone({
              ...{ branch, readingId: reading?.id, cardId: text("card") || undefined, wantsMore: text("wantsMore") as Reading["wantsMore"] },
              ...{ reader: text("reader"), stoppedAt: text("stoppedAt"), heroWants: text("heroWants"), words: text("words") },
            });
          } catch (error) {
            setProblem(messageOf(error));
          }
        }}
      >
        <label className="field">
          <span>代号，不要写真名和联系方式</span>
          <input name="reader" required maxLength={MAX_READER_CHARS} pattern=".*\S.*" autoComplete="off" autoFocus defaultValue={reading?.reader} />
        </label>
        {mine.length > 0 && (
          <label className="field">
            <span>读的是哪一份</span>
            <select name="card" defaultValue={reading ? (mine.find((c) => c.commit === reading.commit)?.id ?? "") : mine[0]!.id}>
              {mine.map((card) => (
                <option key={card.id} value={card.id}>
                  {timeOf(card.at)} 发出去的{titlesOf(card)}
                </option>
              ))}
              <option value="">{reading ? "和原来记的一样" : "不是试读卡，是现在的样子"}</option>
            </select>
          </label>
        )}
        {said("stoppedAt", READING_QUESTIONS[0])}
        {said("heroWants", READING_QUESTIONS[1])}
        <fieldset className="basis">
          <legend className="hint">{READING_QUESTIONS[2]}</legend>
          {(Object.keys(WANTS) as Reading["wantsMore"][]).map((key) => (
            <label key={key}>
              <input type="radio" name="wantsMore" value={key} required defaultChecked={reading?.wantsMore === key} />
              {{ yes: "想看", no: "不想看", unsure: WANTS.unsure }[key]}
            </label>
          ))}
        </fieldset>
        {said("words", "还说了什么")}
        {problem && <p role="alert">{problem}</p>}
        <div className="actions">
          <button type="submit" className="button primary">
            {reading ? "改好了" : "记下来"}
          </button>
          <button type="button" className="button" onClick={onClose}>
            取消
          </button>
        </div>
      </form>
    </Dialog>
  );
}
