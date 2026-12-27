import { useState } from "react";
import { MAX_ANSWER_CHARS } from "../src/config.ts";
import type { Basis, BranchView, Why } from "../src/tree.ts";
import { Dialog } from "./dialogs.tsx";

export const BASIS_NAMES: Record<Basis, string> = { reader: "读者反应", self: "我自己的判断" };

/** 去留的理由，写给以后的自己看 */
export const whyOf = ({ reason, basis }: BranchView) => reason && `${BASIS_NAMES[basis!]}，${reason}`.replace(/([^。！？!?…])$/, "$1。");

/** 表单里填好的理由和依据 */
export function readWhy(form: HTMLFormElement): Why {
  const data = new FormData(form);
  return { basis: data.get("basis") as Basis, reason: String(data.get("reason")) };
}

/** 填理由和依据的两栏。两栏都要填，浏览器会提醒 */
export function WhyFields({ ask, reason, onReason }: { ask: string; reason?: string; onReason?: (reason: string) => void }) {
  const [basis, setBasis] = useState<Basis | null>(null);
  return (
    <>
      <fieldset className="basis">
        <legend className="hint">依据是什么？</legend>
        {(Object.keys(BASIS_NAMES) as Basis[]).map((key) => (
          <label key={key}>
            <input type="radio" name="basis" value={key} required onChange={() => setBasis(key)} />
            {BASIS_NAMES[key]}
          </label>
        ))}
      </fieldset>
      <label className="field">
        <span>{basis === "reader" ? "谁看了，怎么说的？只写代号，不写真名" : ask}</span>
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
        <WhyFields ask={ask} />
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
