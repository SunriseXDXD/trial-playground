import { useEffect, useRef, useState } from "react";
import { MAX_ANSWER_CHARS } from "../src/config.ts";
import type { Basis, BranchView, Reading, Why } from "../src/tree.ts";
import { Dialog } from "./dialogs.tsx";
import { PickReadings } from "./Reading.tsx";

export const BASIS_NAMES: Record<Basis, string> = { reader: "读者反应", self: "我自己的判断" };

/** 去留的理由，写给以后的自己看 */
export function whyOf({ reason, basis, readingIds }: BranchView, readings: Reading[]): string | null {
  const names = [...new Set(readings.filter((r) => readingIds.includes(r.id)).map((r) => r.reader))].join("、");
  return reason && `${BASIS_NAMES[basis!]}${names && `（${names}）`}，${reason}`.replace(/([^。！？!?…])$/, "$1。");
}

/** 表单里填好的理由和依据 */
export function readWhy(form: HTMLFormElement): Why {
  const data = new FormData(form);
  return { basis: data.get("basis") as Basis, reason: String(data.get("reason")), readingIds: data.getAll("reading").map(String) };
}

type FieldsProps = { branch: string; ask: string; reason?: string; onReason?: (reason: string) => void };

/** 填理由和依据的几栏。没填完，浏览器会提醒 */
export function WhyFields({ branch, ask, reason, onReason }: FieldsProps) {
  const [basis, setBasis] = useState<Basis | null>(null);
  const [heard, setHeard] = useState(0);
  const reader = useRef<HTMLInputElement>(null);
  useEffect(() => reader.current!.setCustomValidity(basis === "reader" && heard === 0 ? "至少选一条试读记录，或者改选「我自己的判断」。" : ""), [basis, heard]);
  return (
    <>
      <fieldset className="basis">
        <legend className="hint">依据是什么？</legend>
        {(Object.keys(BASIS_NAMES) as Basis[]).map((key) => (
          <label key={key}>
            <input ref={key === "reader" ? reader : undefined} type="radio" name="basis" value={key} required onChange={() => setBasis(key)} />
            {BASIS_NAMES[key]}
          </label>
        ))}
      </fieldset>
      {basis === "reader" && <PickReadings branch={branch} onCount={setHeard} />}
      <label className="field">
        <span>{ask}</span>
        <input
          name="reason"
          className="own"
          required
          maxLength={MAX_ANSWER_CHARS}
          pattern=".*\S.*"
          autoComplete="off"
          defaultValue={reason}
          onChange={({ target }) => onReason?.(target.value)}
        />
      </label>
    </>
  );
}

const PUTTING = {
  parked: { done: "搁置", ask: "为什么先放下？写一句，以后回来看得懂" },
  dead: { done: "留作枯枝", ask: "为什么不用它？写一句，以后回来看得懂" },
};
export type Putting = keyof typeof PUTTING;

type Props = { branch: BranchView; as: Putting; more?: string; onDone: (why: Why) => void; onClose: () => void };

/** 搁置一条枝，或者留作枯枝 */
export function PutAway({ branch, as, more = "", onDone, onClose }: Props) {
  const { done, ask } = PUTTING[as];
  return (
    <Dialog title={`${as === "dead" ? "把" : "搁置"}「${branch.title}」${as === "dead" ? "留作枯枝" : ""}`} onClose={onClose}>
      <p>写的字都留着，随时能打开，也能恢复。{more}</p>
      <form
        className="fields"
        onSubmit={(event) => {
          event.preventDefault();
          onDone(readWhy(event.currentTarget));
        }}
      >
        <WhyFields branch={branch.id} ask={ask} />
        <div className="actions">
          <button type="submit" className="button primary">
            {done}
          </button>
          <button type="button" className="button" onClick={onClose}>
            取消
          </button>
        </div>
      </form>
    </Dialog>
  );
}
