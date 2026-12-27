import { useMemo } from "react";
import { type DiffPart, diffParagraphs, type Passage } from "../src/diff.ts";
import { type Fold, foldSame } from "./passages.ts";

const Parts = ({ parts }: { parts: DiffPart[] }) =>
  parts.map(({ kind, text }, i) => (kind === "same" ? text : kind === "added" ? <ins key={i}>{text}</ins> : <del key={i}>{text}</del>));

const Folded = ({ texts }: Fold) => (
  <details className="fold">
    <summary>没变的 {texts.length} 段</summary>
    {texts.map((text, i) => (
      <p key={i}>{text}</p>
    ))}
  </details>
);

function useFolded(before: string, after: string) {
  return useMemo(() => foldSame(diffParagraphs(before, after)), [before, after]);
}

/** 一章从 before 改成 after，变了哪几段。before 或 after 为空：整章是新加的，或者整章删掉了 */
export function Changes({ before, after }: { before: string; after: string }) {
  return (
    <div className="passages">
      {useFolded(before, after).map((p, i) => {
        if (p.kind === "fold") return <Folded key={i} {...p} />;
        if (p.kind === "changed")
          return (
            <p key={i} data-kind="changed">
              <Parts parts={p.parts} />
            </p>
          );
        const Tag = { same: "span", added: "ins", removed: "del" }[p.kind] as "span";
        return (
          <p key={i} data-kind={p.kind}>
            <Tag>{p.text}</Tag>
          </p>
        );
      })}
    </div>
  );
}

/** 并排的一栏。两份都还在，没有谁删了谁，所以只标出这一份独有的字，不划掉 */
const cell = (p: Passage, side: "removed" | "added") => {
  if (p.kind === "same") return p.text;
  const parts = p.kind === "changed" ? p.parts : [p];
  return parts.map(({ kind, text }, i) => (kind === "same" ? text : kind === side && <mark key={i}>{text}</mark>));
};

/** 同一章的两份并排，一段对一段。left 独有的标在左边，right 独有的标在右边 */
export function Beside({ left, right }: { left: string; right: string }) {
  return (
    <div className="passages beside">
      {useFolded(left, right).map((p, i) =>
        p.kind === "fold" ? (
          <Folded key={i} {...p} />
        ) : (
          <div key={i} data-kind={p.kind}>
            <p>{cell(p, "removed")}</p>
            <p>{cell(p, "added")}</p>
          </div>
        ),
      )}
    </div>
  );
}
