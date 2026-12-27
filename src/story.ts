import { z } from "zod";
import { MAX_FACT_CHARS } from "./config.ts";
import type { Extract } from "./extract.ts";
import { findNames, namesOf } from "./names.ts";
import { checkQuote, type LocatedQuote } from "./quotes.ts";
import type { MergeAnswer } from "./schema.ts";
import type { Chapter } from "./text.ts";

/** 哪些称呼指同一个人，哪些说法指同一条伏笔 */
export const Names = z.object({
  characters: z.array(z.object({ name: z.string(), also: z.array(z.string()) })),
  threads: z.array(z.object({ desc: z.string(), also: z.array(z.string()) })),
});
export type Names = z.infer<typeof Names>;

const Text = z.string().trim().min(1).max(MAX_FACT_CHARS);
const FactText = z.object({ attr: Text, value: Text });
const ThreadText = z.object({ desc: Text, resolved: z.boolean() });

/** 作者对故事资料的一处修改。was 为空是新加，to 为空是删掉。who 是这个人物最早的名字，改名之后也不变 */
export const Change = z.discriminatedUnion("op", [
  z.object({ op: z.literal("character"), who: Text, to: z.enum(["added", "removed"]) }),
  z.object({ op: z.literal("name"), who: Text, to: Text }),
  z.object({ op: z.literal("fact"), who: Text, was: FactText.nullable(), to: FactText.nullable() }),
  z.object({ op: z.literal("plot"), chapterId: z.string(), field: z.enum(["happened", "changed"]), was: z.string(), to: Text }),
  z.object({ op: z.literal("thread"), was: ThreadText.nullable(), to: ThreadText.nullable() }),
]);
export type Change = z.infer<typeof Change>;

/**
 * 稿子要不要跟着改。
 * none：不影响稿子；pending：还有章节没查；done：查完了，或者作者说不用改
 */
const Review = z.enum(["none", "pending", "done"]);
export const Correction = Change.and(
  z.object({
    id: z.string(),
    at: z.string(),
    review: Review,
    /** 已经查过的章节 */
    checked: z.array(z.string()),
    /** 作者说过稿子不用跟着改。哪条枝上都算 */
    dismissed: z.boolean().optional(),
    /** 只有改名用：中间用过的名字 */
    former: z.array(z.string()).optional(),
  }),
);
export type Correction = z.infer<typeof Correction>;

type FactText = z.infer<typeof FactText>;
type ThreadText = z.infer<typeof ThreadText>;
export type Fact = FactText & { quotes: LocatedQuote[]; mine: boolean; was: FactText | null };
export type Character = {
  key: string;
  name: string;
  aliases: string[];
  /** 改名之前用过的名字，稿子里可能还没改过来 */
  former: string[];
  facts: Fact[];
  /** 最后一次出现时的处境 */
  last: { chapterId: string; state: string } | null;
  mine: boolean;
};
export type Plot = {
  chapterId: string;
  title: string;
  happened: string;
  changed: string;
  read: boolean;
  mine: { happened: boolean; changed: boolean };
};
export type Thread = ThreadText & {
  steps: { action: "planted" | "mentioned" | "resolved"; quote: LocatedQuote }[];
  mine: boolean;
  was: ThreadText | null;
};
export type Story = {
  characters: Character[];
  plots: Plot[];
  threads: Thread[];
  /** 删掉的，随时能放回来 */
  removed: { label: string; undo: Change }[];
  /** 还没整理过的章节。空的不算 */
  unread: string[];
};

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** 把 AI 按编号归并的结果，换成按称呼归并。这样重新整理某一章之后仍然能用 */
export function toNames(answer: MergeAnswer, extracts: Map<string, Extract>): Names {
  const named = new Map<string, string>();
  for (const [chapterId, { characters, threads }] of extracts) {
    characters.forEach(({ name }, i) => named.set(`${chapterId}#c${i}`, name));
    threads.forEach(({ desc }, i) => named.set(`${chapterId}#t${i}`, desc));
  }
  const taken = new Set<string>();
  const collect = (refs: string[]) => {
    const also = [...new Set(refs.flatMap((ref) => named.get(ref) ?? []))].filter((name) => !taken.has(name));
    for (const name of also) taken.add(name);
    return also;
  };
  // 主要的叫法必须是稿子里整理出来的，不用 AI 另起的
  const characters = answer.characters.flatMap(({ name, refs }) => {
    const also = collect(refs);
    return also.length > 0 ? [{ name: also.includes(name) ? name : also[0]!, also }] : [];
  });
  taken.clear();
  const threads = answer.threads.flatMap(({ desc, refs }) => {
    const also = collect(refs);
    return also.length > 0 ? [{ desc: also.includes(desc) ? desc : also[0]!, also }] : [];
  });
  return { characters, threads };
}

/** 各章的整理结果合起来，再依次套上作者的修改。作者改过的，AI 怎么重新整理都不会盖掉 */
export function composeStory(chapters: Chapter[], extracts: Map<string, Extract>, names: Names | null, corrections: Correction[]): Story {
  const characters: Character[] = [];
  const threads: Thread[] = [];
  const renames = corrections.filter((c) => c.op === "name");
  const keyOf = (name: string) => renames.find((r) => r.to === name || r.former?.includes(name))?.who ?? name;

  const find = (name: string) => characters.find((c) => c.key === name) ?? characters.find((c) => c.aliases.includes(name));
  const enter = (key: string): Character => {
    const character: Character = { key, name: key, aliases: [], former: [], facts: [], last: null, mine: false };
    characters.push(character);
    return character;
  };

  for (const { id, text } of chapters) {
    const extract = extracts.get(id);
    if (!extract) continue;
    const locate = (quote: string): LocatedQuote[] => {
      const found = checkQuote(text, quote);
      return found ? [{ chapterId: id, ...found }] : [];
    };
    for (const { name, aliases, facts, stateAtEnd } of extract.characters) {
      const key = keyOf(names?.characters.find((c) => c.also.includes(name))?.name ?? keyOf(name));
      const known = find(key) ?? aliases.map((alias) => characters.find((c) => c.key === keyOf(alias))).find(Boolean);
      const character = known ?? enter(key);
      character.aliases = [...new Set([...character.aliases, name, ...aliases])].filter((n) => keyOf(n) !== character.key);
      if (stateAtEnd) character.last = { chapterId: id, state: stateAtEnd };
      for (const { attr, value, quote } of facts) {
        const old = character.facts.find((f) => f.attr === attr && f.value === value);
        if (old) old.quotes.push(...locate(quote));
        else character.facts.push({ attr, value, quotes: locate(quote), mine: false, was: null });
      }
    }
    for (const { desc, action, quote } of extract.threads) {
      const main = names?.threads.find((t) => t.also.includes(desc))?.desc ?? desc;
      let thread = threads.find((t) => t.desc === main);
      if (!thread) threads.push((thread = { desc: main, resolved: false, steps: [], mine: false, was: null }));
      thread.resolved = action === "resolved";
      thread.steps.push(...locate(quote).map((located) => ({ action, quote: located })));
    }
  }
  const plots: Plot[] = chapters.map(({ id, title }) => {
    const extract = extracts.get(id);
    return {
      chapterId: id,
      title,
      happened: extract?.happened ?? "",
      changed: extract?.changed ?? "",
      read: !!extract,
      mine: { happened: false, changed: false },
    };
  });

  const removed: Story["removed"] = [];
  const nameOf = (key: string) => renames.find((r) => r.who === key)?.to ?? find(key)?.name ?? key;
  for (const correction of corrections) {
    if (correction.op === "character") {
      const { who, to } = correction;
      const character = find(who);
      if (to === "added") (character ?? enter(who)).mine = true;
      else {
        if (character) characters.splice(characters.indexOf(character), 1);
        removed.push({ label: `人物：${nameOf(who)}`, undo: { op: "character", who, to: "added" } });
      }
    } else if (correction.op === "name") {
      const character = find(correction.who);
      if (!character) continue;
      Object.assign(character, { name: correction.to, former: [correction.who, ...(correction.former ?? [])], mine: true });
    } else if (correction.op === "fact") {
      const { who, was, to } = correction;
      const character = find(who);
      if (!to) {
        const at = character?.facts.findIndex((f) => f.attr === was!.attr && f.value === was!.value) ?? -1;
        if (at >= 0) character!.facts.splice(at, 1);
        removed.push({ label: `${nameOf(who)}的${was!.attr}：${was!.value}`, undo: { op: "fact", who, was: null, to: was } });
        continue;
      }
      const facts = (character ?? enter(who)).facts;
      const alike = facts.filter((f) => f.attr === (was ?? to).attr);
      const fact =
        facts.find((f) => was && f.attr === was.attr && f.value === was.value) ??
        facts.find((f) => f.attr === to.attr && f.value === to.value) ??
        (was && alike.length === 1 ? alike[0] : undefined);
      if (fact) Object.assign(fact, to, { mine: true, was: fact.was ?? was });
      else facts.push({ ...to, quotes: [], mine: true, was });
    } else if (correction.op === "plot") {
      const plot = plots.find((p) => p.chapterId === correction.chapterId);
      if (!plot) continue;
      plot[correction.field] = correction.to;
      plot.mine[correction.field] = true;
    } else {
      const { was, to } = correction;
      const thread = threads.find((t) => t.desc === (was ?? to)!.desc);
      if (!to) {
        if (thread) threads.splice(threads.indexOf(thread), 1);
        removed.push({ label: `伏笔：${was!.desc}`, undo: { op: "thread", was: null, to: was } });
      } else if (thread) Object.assign(thread, to, { mine: true, was: thread.was ?? was });
      else threads.push({ ...to, steps: [], mine: true, was });
    }
  }

  // 改了名的人，AI 写的梗概和处境里也换成新名字
  for (const { key, name, former } of characters) {
    const old = [key, ...former].filter((n) => n !== name);
    if (old.length === 0) continue;
    const others = [name, ...characters.filter((c) => c.key !== key).flatMap(namesOf)];
    const rename = (text: string) =>
      findNames(text, old, others).reduceRight((result, start) => {
        const was = [...old].sort((a, b) => b.length - a.length).find((n) => text.startsWith(n, start))!;
        return result.slice(0, start) + name + result.slice(start + was.length);
      }, text);
    for (const plot of plots) for (const field of ["happened", "changed"] as const) if (!plot.mine[field]) plot[field] = rename(plot[field]);
    for (const { last } of characters) if (last) last.state = rename(last.state);
  }
  const unread = chapters.filter((c) => !extracts.has(c.id) && c.text.trim() !== "").map((c) => c.id);
  return { characters, plots, threads, removed, unread };
}

/** 故事资料写成文字，找问题时给 AI 看。出处已经不在稿子里的不写，免得它照着旧内容提问 */
export function storyText({ characters, plots, threads }: Story, fresh: Set<string>): string {
  const where = ({ chapterId, text }: LocatedQuote) => `${chapterId}「${text.replace(/\s+/g, "")}」`;
  const section = (title: string, lines: string[]) => (lines.length > 0 ? [`${title}：`, ...lines.map((line) => `- ${line}`)] : []);
  const about = (character: Character) => {
    const { name, facts, last } = character;
    const also = namesOf(character).filter((n) => n !== name);
    const known = facts.filter((f) => f.mine || f.quotes.length > 0);
    return [
      also.length > 0 ? `${name}（也叫：${also.join("、")}）` : name,
      known.map((f) => [`${f.attr}：${f.value}`, ...(f.mine ? [] : f.quotes.map(where))].join(" ")).join("；"),
      last ? `最近：${last.state}（${last.chapterId}）` : "",
    ]
      .filter(Boolean)
      .join("。");
  };
  const told = plots.filter((p) => p.happened || p.changed);
  return [
    ...section("人物", characters.map(about)),
    ...section("各章", told.map((p) => `${p.chapterId} ${p.title}${p.read && !fresh.has(p.chapterId) ? "（后来改过，可能不准）" : ""}：${p.happened}${p.changed}`)),
    ...section(
      "伏笔",
      threads
        .filter((t) => t.mine || t.steps.length > 0)
        .map((t) => `${t.desc}（${t.resolved ? "已经交代" : "还没交代"}）${t.steps.map((step) => where(step.quote)).join("、")}`),
    ),
  ].join("\n");
}

/** 内容变了，稿子才可能对不上。只换说法、删掉一条、标记伏笔交代了没有，都不影响稿子。改名由程序找，不用问 AI */
export function reviewOf(change: Change): Correction["review"] {
  if (change.op === "fact") return change.to && change.to.value !== change.was?.value ? "pending" : "none";
  if (change.op === "plot") return "pending";
  if (change.op === "thread") return change.was && change.to && change.was.desc !== change.to.desc ? "pending" : "none";
  return change.op === "name" ? "done" : "none";
}

/** 新的修改如果接着上一处改，就并成一处；改回了原样返回 null，对不上返回 undefined */
function combine(old: Correction, next: Change): Change | null | undefined {
  if (old.op === "character" && next.op === "character" && old.who === next.who) return null;
  if (old.op === "name" && next.op === "name" && old.who === next.who) return next.to === old.who ? null : next;
  if (old.op === "plot" && next.op === "plot" && old.chapterId === next.chapterId && old.field === next.field)
    return next.to === old.was ? null : { ...next, was: old.was };
  if ((old.op === "fact" && next.op === "fact" && old.who === next.who) || (old.op === "thread" && next.op === "thread")) {
    if (old.to === null) return next.was === null && same(old.was, next.to) ? null : undefined; // 删掉的放回来
    if (next.to === null && same(old.was, next.was)) return next; // 刚改完马上删掉，页面给的还是改之前的
    if (!same(old.to, next.was)) return undefined;
    return same(old.was, next.to) ? null : ({ ...next, was: old.was } as Change);
  }
  return undefined;
}

type Added = { corrections: Correction[]; correction: Correction | null; replaced: string | null };

/**
 * 记下作者的一处修改。adopted(id)：这处修改是不是已经带动稿子改过了；改过的不能并，要另记一处。
 * correction 是记下的那一处（改回原样时没有），replaced 是被它取代的那一处。
 */
export function addCorrection(corrections: Correction[], change: Change, meta: { id: string; at: string; adopted: (id: string) => boolean }): Added {
  const { id, at, adopted } = meta;
  for (const [i, old] of [...corrections.entries()].reverse()) {
    const merged = combine(old, change);
    if (merged === undefined) continue;
    const settled = old.op !== "name" && old.op !== "character" && (old.review === "done" || adopted(old.id));
    if (settled) break;
    // 稿子里已经有几处改成了新名字，这时改回原名也要记着，才找得到那几处
    const next = merged ?? (old.op === "name" && adopted(old.id) ? change : null);
    if (!next) return { corrections: corrections.toSpliced(i, 1), correction: null, replaced: old.id };
    const former = old.op === "name" ? { former: [...new Set([...(old.former ?? []), old.to])].filter((n) => n !== change.to) } : {};
    const correction = { ...next, ...former, id: old.id, at, review: reviewOf(next), checked: [] } as Correction;
    return { corrections: corrections.with(i, correction), correction, replaced: old.id };
  }
  const correction = { ...change, id, at, review: reviewOf(change), checked: [] } as Correction;
  return { corrections: [...corrections, correction], correction, replaced: null };
}

/** 一处修改说成一句话，给作者看，也写进给 AI 的要求里 */
export function describeChange(change: Change, story: Story): string {
  const person = (key: string) => story.characters.find((c) => c.key === key)?.name ?? key;
  const turn = (was: string, to: string) => `「${was}」改成「${to}」`;
  switch (change.op) {
    case "character":
      return `${change.to === "added" ? "加上" : "删掉"}人物「${person(change.who)}」`;
    case "name":
      return `人物名字从${turn(change.who, change.to)}`;
    case "fact": {
      const { was, to } = change;
      if (!to) return `删掉${person(change.who)}的${was!.attr}「${was!.value}」`;
      return was ? `${person(change.who)}的${to.attr}从${turn(was.value, to.value)}` : `${person(change.who)}加上一条，${to.attr}是「${to.value}」`;
    }
    case "plot": {
      const title = story.plots.find((p) => p.chapterId === change.chapterId)?.title ?? "";
      return `${title}的${change.field === "happened" ? "经过" : "变化"}从${turn(change.was, change.to)}`;
    }
    case "thread": {
      const { was, to } = change;
      if (!to) return `删掉伏笔「${was!.desc}」`;
      return was ? `伏笔从${turn(was.desc, to.desc)}` : `加上伏笔「${to.desc}」`;
    }
  }
}
