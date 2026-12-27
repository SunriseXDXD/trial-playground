export type DiffPart = { kind: "same" | "added" | "removed"; text: string };

/** 逐字比较两句话。只用来比较一句或一段，长文会很慢 */
export function diffChars(before: string, after: string): DiffPart[] {
  const [a, b] = [[...before], [...after]];
  // common[i][j]：a 从 i 起、b 从 j 起，最多有几个字能对上
  const common = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      common[i]![j] = a[i] === b[j] ? common[i + 1]![j + 1]! + 1 : Math.max(common[i + 1]![j]!, common[i]![j + 1]!);

  const parts: DiffPart[] = [];
  const push = (kind: DiffPart["kind"], char: string) => {
    const last = parts.at(-1);
    if (last?.kind === kind) last.text += char;
    else parts.push({ kind, text: char });
  };
  let [i, j] = [0, 0];
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      push("same", a[i]!);
      i++;
      j++;
    } else if (j === b.length || (i < a.length && common[i + 1]![j]! >= common[i]![j + 1]!)) push("removed", a[i++]!);
    else push("added", b[j++]!);
  }
  return parts;
}

/** 新加了多少字，不算空白和标点 */
export function addedChars(before: string, after: string): number {
  const added = diffChars(before, after).filter((part) => part.kind === "added");
  return [...added.map((part) => part.text).join("").replace(/[\p{P}\p{S}\s]/gu, "")].length;
}
