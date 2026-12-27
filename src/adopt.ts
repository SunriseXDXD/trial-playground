import { NotYetError, UsageError } from "./errors.ts";
import type { Chapter } from "./text.ts";

/*
 * 把一条枝并进上一级。不自动拼接正文：小说合并要看情节，按行拼起来会读不通。
 * 逐章比较三个版本：开枝时、上一级现在、枝条现在。
 */

/** bases：开枝时的样子；以前采用过的话，还有上次采用时枝条的样子 */
export type Versions = { bases: Chapter[][]; up: Chapter[]; mine: Chapter[] };
/** 上一级要变的一章。now 是上一级现在的，mine 是枝条现在的，没有这一章时为空。ask：两边都改过，由作者选 */
export type Step = { id: string; how: "change" | "add" | "remove" | "ask"; now: Chapter | null; mine: Chapter | null };
/** 两边都改过的一章用哪一份 */
export type Choice = { use: "parent" } | { use: "branch" } | { use: "own"; text: string };
/** 和开枝时相比改过的一章。before 为空是新加的，after 为空是删掉的 */
export type Changed = { before: Chapter | null; after: Chapter | null };

const find = (all: Chapter[], id: string) => all.find((c) => c.id === id) ?? null;
const same = (a: Chapter | null, b: Chapter | null) => a?.title === b?.title && a?.text === b?.text;
const idsOf = (all: Chapter[]) => all.map((c) => c.id);

/**
 * 章节的顺序，只留 keep 里的。上一级没动过顺序，就用枝条的；动过就以上一级为准。
 * 另一边多出来的章节，插到它原来的前一章后面。
 */
export function arrange({ bases, up, mine }: Versions, keep: Set<string>): string[] {
  const still = bases.some((base) => idsOf(base).join() === idsOf(up).join());
  const [first, second] = still ? [mine, up] : [up, mine];
  const order = idsOf(first).filter((id) => keep.has(id));
  const others = idsOf(second);
  for (const [i, id] of others.entries()) {
    if (!keep.has(id) || order.includes(id)) continue;
    const before = others.slice(0, i).findLast((other) => order.includes(other));
    order.splice(before === undefined ? 0 : order.indexOf(before) + 1, 0, id);
  }
  return order;
}

/** 采用之后，上一级哪几章会变。不会变的不列 */
export function planAdoption(versions: Versions): Step[] {
  const { bases, up, mine } = versions;
  const all = new Set([up, mine].flatMap(idsOf));
  return arrange(versions, all).flatMap((id): Step[] => {
    const [now, next] = [find(up, id), find(mine, id)];
    if (same(now, next)) return [];
    // 上一级还是老样子，变的只有枝条
    if (bases.some((base) => same(find(base, id), now))) return [{ id, how: !now ? "add" : !next ? "remove" : "change", now, mine: next }];
    if (same(find(bases[0]!, id), next)) return [];
    return [{ id, how: "ask", now, mine: next }];
  });
}

/** 按作者的选择，得出上一级采用之后的样子。taken：正文整章来自枝条的章节 */
export function settle(versions: Versions, choices: Record<string, Choice>): { chapters: Chapter[]; taken: string[] } {
  const { bases, up } = versions;
  const result = new Map(up.map((c) => [c.id, c]));
  const taken: string[] = [];
  for (const { id, how, now, mine } of planAdoption(versions)) {
    const choice = how === "ask" ? choices[id] : { use: "branch" as const };
    if (!choice) throw new NotYetError(`「${(now ?? mine)!.title}」两边都改过，先选用哪一份。`);
    if (choice.use === "parent") continue;
    const text = choice.use === "own" ? choice.text : mine?.text;
    if (text === undefined) {
      result.delete(id);
      continue;
    }
    // 枝条没动过章名，就留着上一级的
    const kept = !mine || (now && mine.title === find(bases[0]!, id)?.title) ? now! : mine;
    result.set(id, { id, title: kept.title, text });
    if (choice.use === "branch") taken.push(id);
  }
  const chapters = arrange(versions, new Set(result.keys())).map((id) => result.get(id)!);
  if (chapters.length === 0) throw new UsageError("这样采用之后，一章都不剩了。请先在枝条或上一级里留下一章。");
  return { chapters, taken };
}

/** 枝条和开枝时相比，改过哪几章。moved：调整过原有章节的顺序 */
export function changedSince(base: Chapter[], mine: Chapter[]): { chapters: Changed[]; moved: boolean } {
  const ids = new Set([base, mine].flatMap(idsOf).filter((id) => !same(find(base, id), find(mine, id))));
  const common = (all: Chapter[]) => idsOf(all).filter((id) => find(base, id) && find(mine, id)).join();
  return {
    chapters: arrange({ bases: [base], up: base, mine }, ids).map((id) => ({ before: find(base, id), after: find(mine, id) })),
    moved: common(base) !== common(mine),
  };
}
