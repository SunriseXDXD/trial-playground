import { randomUUID } from "node:crypto";
import fs from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { type AiReply, complete, type Provider } from "./ai/complete.ts";
import { buildMergeRequest, buildReadRequest, buildReviseRequest } from "./ai/prompts.ts";
import { MAX_REVISE_CHAPTERS } from "./config.ts";
import { UsageError } from "./errors.ts";
import { carryExtract, checkExtract, type Extract, joinExtracts, renameExtract, splitLong } from "./extract.ts";
import { candidateChapters, checkRevisions, Edit, reanchor, replaceIn } from "./revise.ts";
import { MergeAnswer, ReadAnswer, ReviseAnswer } from "./schema.ts";
import {
  addCorrection,
  type Change,
  type Character,
  composeStory,
  Correction,
  describeChange,
  findNames,
  Names,
  namesOf,
  type Story,
  toNames,
} from "./story.ts";
import { archive, type Archive, chaptersAt, hashOf, isBook, listArchives, readChapters, readData, writeChapters, writeData } from "./store.ts";
import { type Chapter, countChars, lastSentence } from "./text.ts";

/** 页面看到的一本书 */
export type BookView = {
  id: string;
  /** 越新的越大。几件事同时进行时，页面靠它丢掉过时的那份 */
  version: number;
  /** 在这台电脑上的位置 */
  folder: string;
  savedAt: string;
  chapters: Chapter[];
  story: Story;
  edits: Edit[];
  /** 作者改了资料、稿子还没跟着看的。started：已经查过几章；chapterIds 是下一次要查的几章，more 是之后还剩几章 */
  pending: { changes: { id: string; text: string }[]; started: boolean; chapterIds: string[]; more: number };
  /** 有几章整理好了，但还没认出各章里的同一个人、同一条伏笔 */
  unmerged: boolean;
  /** 这一次操作调用了几次 AI */
  calls: number;
};
/** tail：写到的最后一句 */
export type BookSummary = { id: string; chapters: number; savedAt: string; tail: string };
export type EditAction = { action: "adopt"; text: string } | { action: "keep" } | { action: "undo" };
/** look：只看看是不是新书，不写入。ask：内容不一样时先问作者 */
export type OpenMode = "look" | "ask" | "update" | "copy";

const ExtractFile: z.ZodType<Extract> = z.object({
  happened: z.string(),
  changed: z.string(),
  characters: z.array(
    z.object({
      name: z.string(),
      aliases: z.array(z.string()),
      facts: z.array(z.object({ attr: z.string(), value: z.string(), quote: z.string() })),
      stateAtEnd: z.string(),
    }),
  ),
  threads: z.array(z.object({ desc: z.string(), action: z.enum(["planted", "mentioned", "resolved"]), quote: z.string() })),
});

type State = {
  book: string;
  chapters: Chapter[];
  extracts: Map<string, Extract>;
  names: Names | null;
  corrections: Correction[];
  edits: Edit[];
  story: Story;
};

const extractName = (text: string) => `extracts/${hashOf(text)}.json`;
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i;

/** 书名变成文件夹名 */
function folderName(name: string): string {
  const safe = name.replace(/[\\/:*?"<>|\p{Cc}]/gu, "_").replace(/^[.\s]+|[.\s]+$/g, "").slice(0, 60);
  return safe === "" ? "未命名" : RESERVED.test(safe) ? `${safe}_` : safe;
}

/** 改名涉及的每一处。已经列出来的沿用，作者说过保留的不再列 */
function renameEdits(correction: Correction, { chapters, story, edits }: State): Edit[] {
  if (correction.op !== "name") return [];
  const own = edits.filter((e) => e.correctionId === correction.id);
  const settled = own.filter((e) => e.status !== "open");
  const old = [correction.who, ...(correction.former ?? [])].filter((name) => name !== correction.to);
  const others = story.characters.filter((c) => c.key !== correction.who).flatMap(namesOf);
  return [
    ...settled,
    ...chapters.flatMap(({ id, text }) =>
      findNames(text, old, [correction.to, ...others]).flatMap((start): Edit[] => {
        const inside = settled.some((e) => e.chapterId === id && start >= e.start && start < e.start + e.current.length);
        if (inside) return [];
        const current = [...old].sort((a, b) => b.length - a.length).find((name) => text.startsWith(name, start))!;
        const known = own.find((e) => e.status === "open" && e.chapterId === id && e.start === start && e.current === current);
        if (known) return [{ ...known, suggestion: correction.to }];
        return [
          {
            id: randomUUID(),
            correctionId: correction.id,
            chapterId: id,
            start,
            original: current,
            current,
            suggestion: correction.to,
            reason: "名字改了",
            status: "open",
          },
        ];
      }),
    ),
  ];
}

/** 这几处修改被别的改动盖掉了：改名的重新找，其余的要重新查那一章 */
function requeue(state: State, chapterId: string, lost: string[]): void {
  state.corrections = state.corrections.map((c) =>
    lost.includes(c.id) && c.op !== "name" && c.review !== "none"
      ? { ...c, review: "pending", checked: c.checked.filter((id) => id !== chapterId) }
      : c,
  );
}
function refreshRenames(state: State): void {
  for (const correction of state.corrections)
    if (correction.op === "name")
      state.edits = [...state.edits.filter((e) => e.correctionId !== correction.id), ...renameEdits(correction, state)];
}

/** 出现了归并时没见过的名字或伏笔。只有一章时没有可归并的 */
function needsMerge({ extracts, names }: Pick<State, "extracts" | "names">): boolean {
  const known = new Set([...(names?.characters ?? []), ...(names?.threads ?? [])].flatMap((group) => group.also));
  return (
    extracts.size > 1 &&
    [...extracts.values()].some(({ characters, threads }) => characters.some((c) => !known.has(c.name)) || threads.some((t) => !known.has(t.desc)))
  );
}

/** 还有哪几章没查 */
const remaining = (correction: Correction, { story, chapters }: State) =>
  correction.review === "pending" ? candidateChapters(correction, story, chapters).filter((id) => !correction.checked.includes(id)) : [];

/** 存在本机的书。同一时间只做一件会改动文件的事 */
export function openLibrary(root: string) {
  let last: Promise<unknown> = Promise.resolve();
  let version = 0;
  function exclusive<T>(work: () => Promise<T>): Promise<T> {
    const result = last.then(work);
    last = result.catch(() => {});
    return result;
  }

  function locate(id: string): string {
    // 只认书架上真有的名字，不能用编号去读别的文件夹
    const known = fs.existsSync(root) && fs.readdirSync(root).includes(id);
    if (!known || !isBook(join(root, id))) throw new UsageError("找不到这本书。它可能被移走或改名了。");
    return join(root, id);
  }

  function compose(state: Omit<State, "story">): Story {
    return composeStory(state.chapters, state.extracts, state.names, state.corrections);
  }

  function load(id: string): State {
    const book = locate(id);
    const chapters = readChapters(book);
    const extracts = new Map<string, Extract>();
    for (const chapter of chapters) {
      const extract = readData<Extract | null>(book, extractName(chapter.text), ExtractFile, null);
      if (extract) extracts.set(chapter.id, extract);
    }
    const base = {
      book,
      chapters,
      extracts,
      names: readData<Names | null>(book, "names.json", Names, null),
      corrections: readData(book, "corrections.json", z.array(Correction), []),
      edits: readData(book, "edits.json", z.array(Edit), []),
    };
    const state: State = { ...base, story: compose(base) };

    // 稿子可能从别处变过：恢复了存档，或者作者直接改了文件
    const byChapter = Map.groupBy(state.edits, (e) => e.chapterId);
    let moved = false;
    state.edits = [...byChapter].flatMap(([chapterId, edits]) => {
      const result = reanchor(chapters.find((c) => c.id === chapterId)?.text, edits);
      requeue(state, chapterId, result.lost);
      moved ||= result.edits.some((e, i) => e !== edits[i]) || result.lost.length > 0;
      return result.edits;
    });
    if (moved) refreshRenames(state);
    return state;
  }

  function save({ book, corrections, edits }: State): void {
    writeData(book, "corrections.json", corrections, { backup: true });
    writeData(book, "edits.json", edits);
  }

  async function show(id: string, calls = 0): Promise<BookView> {
    const state = load(id);
    const { book, chapters, story, edits, corrections } = state;
    const open = corrections.map((c) => ({ correction: c, left: remaining(c, state) })).filter(({ left }) => left.length > 0);
    const left = [...new Set(open.flatMap((o) => o.left))];
    const [latest] = await listArchives(book, 1);
    version = Math.max(version + 1, Date.now());
    return {
      id,
      version,
      folder: book,
      savedAt: latest!.at,
      chapters,
      story,
      edits,
      pending: {
        changes: open.map(({ correction }) => ({ id: correction.id, text: describeChange(correction, story) })),
        started: open.some(({ correction }) => correction.checked.length > 0),
        chapterIds: left.slice(0, MAX_REVISE_CHAPTERS),
        more: Math.max(left.length - MAX_REVISE_CHAPTERS, 0),
      },
      unmerged: needsMerge(state),
      calls,
    };
  }

  /**
   * 改同一章里的几处，同时让这一章的其他几处和整理结果跟上。
   * carry：正文变了以后，这一章的整理结果怎么跟着变
   */
  function rewrite(
    state: State,
    chapterId: string,
    targets: { id: string; text: string }[],
    status: Edit["status"],
    carry: (extract: Extract, before: string, after: string) => Extract,
  ): void {
    const index = state.chapters.findIndex((c) => c.id === chapterId);
    const chapter = state.chapters[index]!;
    let after = chapter.text;
    let here = state.edits.filter((e) => e.chapterId === chapterId);
    for (const { id, text } of targets) {
      const result = replaceIn(after, here, id, text);
      after = result.text;
      here = result.edits.map((e) => (e.id === id ? { ...e, status } : e));
      requeue(state, chapterId, result.lost);
    }
    const extract = state.extracts.get(chapterId);
    if (extract) {
      const carried = carry(extract, chapter.text, after);
      state.extracts.set(chapterId, carried);
      writeData(state.book, extractName(after), carried);
    }
    state.chapters = state.chapters.with(index, { ...chapter, text: after });
    state.edits = [...state.edits.filter((e) => e.chapterId !== chapterId), ...here];
  }
  /** 改一处 */
  function rewriteOne(state: State, edit: Edit, text: string, status: Edit["status"]): void {
    const span = { start: edit.start, end: edit.start + edit.current.length };
    rewrite(state, edit.chapterId, [{ id: edit.id, text }], status, (extract, before, after) =>
      carryExtract(extract, before, after, span, text.length),
    );
    refreshRenames(state);
  }

  /** 先把现在的样子存档，再改稿子，改完再存一次 */
  async function change(state: State, message: string, work: () => void): Promise<void> {
    await archive(state.book, "改动之前");
    work();
    writeChapters(state.book, state.chapters);
    save(state);
    await archive(state.book, message);
  }

  const about = (state: State, correctionId: string) => {
    const correction = state.corrections.find((c) => c.id === correctionId);
    return correction ? describeChange(correction, state.story) : "改了一句";
  };
  const callsOf = (replies: AiReply[]) => replies.length;

  return {
    root,

    async list(): Promise<BookSummary[]> {
      if (!fs.existsSync(root)) return [];
      const ids = fs.readdirSync(root).filter((id) => isBook(join(root, id)));
      const books = await Promise.all(
        ids.map(async (id) => {
          const chapters = readChapters(join(root, id));
          const [latest] = await listArchives(join(root, id), 1);
          const written = chapters.findLast((c) => c.text.trim() !== "");
          return { id, chapters: chapters.length, savedAt: latest!.at, tail: lastSentence(written?.text ?? "") };
        }),
      );
      return books.sort((a, b) => b.savedAt.localeCompare(a.savedAt));
    },

    view: (id: string) => exclusive(() => show(id)),

    /** 打开一份稿子。同名的书已经在、内容又不一样时，先问作者，不擅自处理 */
    create: (name: string, chapters: Chapter[], mode: OpenMode = "ask") =>
      exclusive(async (): Promise<{ id: string; state: "new" | "same" | "different" | "updated" }> => {
        let id = folderName(name);
        if (fs.existsSync(join(root, id))) {
          const book = join(root, id);
          const old = isBook(book) ? readChapters(book) : [];
          // 分章的方式和空行不同不要紧，字都一样就是同一份
          const plain = (all: Chapter[]) => all.map((c) => c.title + c.text).join("").replace(/\s/g, "");
          if (plain(old) === plain(chapters)) return { id, state: "same" };
          if ((mode === "ask" || mode === "look") && old.length > 0) return { id, state: "different" };
          if (mode === "update" && old.length > 0) {
            await archive(book, "改动之前");
            // 标题一样的还是同一章，它的资料和修改才对得上
            let next = Math.max(...old.map((c) => Number(c.id.slice(1))));
            const free = [...old];
            const updated = chapters.map((chapter) => {
              const at = free.findIndex((c) => c.title === chapter.title);
              return { ...chapter, id: at < 0 ? `c${++next}` : free.splice(at, 1)[0]!.id };
            });
            writeChapters(book, updated);
            await archive(book, "用新的文件更新稿子");
            return { id, state: "updated" };
          }
          const base = id;
          for (let n = 2; fs.existsSync(join(root, id)); n++) id = `${base}（${n}）`;
        }
        if (mode === "look") return { id, state: "new" };
        writeChapters(join(root, id), chapters);
        await archive(join(root, id), "打开稿子");
        return { id, state: "new" };
      }),

    /** 整理一章。没改过的章节用以前的结果，不再问 AI */
    async read(id: string, chapterId: string, provider: Provider): Promise<BookView> {
      const { book, chapters, extracts } = await exclusive(async () => load(id));
      const chapter = chapters.find((c) => c.id === chapterId);
      if (!chapter) throw new UsageError("找不到这一章。");
      if (extracts.has(chapterId)) return exclusive(() => show(id));

      const parts = splitLong(chapter.text);
      const read = await Promise.all(
        parts.map(async (text, i) => {
          const part = parts.length > 1 ? `的第 ${i + 1} 部分，共 ${parts.length} 部分` : "";
          const { value, replies } = await complete(provider, buildReadRequest({ ...chapter, text }, part), ReadAnswer);
          return { extract: checkExtract(value, text), calls: callsOf(replies) };
        }),
      );
      return exclusive(async () => {
        writeData(book, extractName(chapter.text), joinExtracts(read.map((r) => r.extract)));
        return show(id, read.reduce((sum, r) => sum + r.calls, 0));
      });
    },

    /** 认出各章里指同一个人、同一条伏笔的不同说法。没有新的说法就不用问 AI */
    async merge(id: string, provider: Provider): Promise<BookView> {
      const state = await exclusive(async () => load(id));
      const { book, extracts, names } = state;
      if (!needsMerge(state)) return exclusive(() => show(id));
      const { value, replies } = await complete(provider, buildMergeRequest(extracts, names), MergeAnswer);
      return exclusive(async () => {
        const merged = toNames(value, extracts);
        // AI 漏掉的也记下来，免得下次又当成新的
        const listed = new Set([...merged.characters, ...merged.threads].flatMap((group) => group.also));
        for (const { characters, threads } of extracts.values()) {
          for (const { name } of characters) if (!listed.has(name)) listed.add(name) && merged.characters.push({ name, also: [name] });
          for (const { desc } of threads) if (!listed.has(desc)) listed.add(desc) && merged.threads.push({ desc, also: [desc] });
        }
        writeData(book, "names.json", merged);
        return show(id, callsOf(replies));
      });
    },

    /** 记下作者对故事资料的一处修改。不动稿子，也不调用 AI */
    correct: (id: string, next: Change) =>
      exclusive(async () => {
        const state = load(id);
        const taken = (name: string, key?: string) => state.story.characters.find((c: Character) => c.key !== key && namesOf(c).includes(name));
        if (next.op === "name" && taken(next.to, next.who)) throw new UsageError(`已经有一个人物叫「${next.to}」了。`);
        const back = state.corrections.some((c) => c.op === "character" && next.op === "character" && c.who === next.who);
        if (next.op === "character" && next.to === "added" && !back && taken(next.who))
          throw new UsageError(`已经有一个人物叫「${next.who}」了。`);

        // 改名看稿子里有没有用上新名字，其余看有没有采用过
        const adopted = (cid: string) => {
          const old = state.corrections.find((c) => c.id === cid)!;
          if (old.op !== "name") return state.edits.some((e) => e.correctionId === cid && e.status === "adopted");
          const used = [old.to, ...(old.former ?? [])].filter((name) => name !== old.who);
          return state.chapters.some(({ text }) => used.some((name) => text.includes(name)));
        };
        const result = addCorrection(state.corrections, next, { id: randomUUID(), at: new Date().toISOString(), adopted });
        state.corrections = result.corrections;
        // 又改了一次名：上一次改过的几处要重新列出来
        const again = next.op === "name";
        state.edits = state.edits.filter((e) => e.correctionId !== result.replaced || (e.status === "adopted" && !again));
        state.story = compose(state);
        refreshRenames(state);
        save(state);
        return show(id);
      }),

    /** 作者说这处修改不影响稿子 */
    dismiss: (id: string, correctionId: string) =>
      exclusive(async () => {
        const state = load(id);
        state.corrections = state.corrections.map((c) => (c.id === correctionId ? { ...c, review: "done" } : c));
        save(state);
        return show(id);
      }),

    /** 查一章，找出要跟着资料改的句子。只列出来，不改稿子 */
    async revise(id: string, chapterId: string, provider: Provider): Promise<BookView> {
      const before = await exclusive(async () => load(id));
      const chapter = before.chapters.find((c) => c.id === chapterId);
      const asked = before.corrections.filter((c) => remaining(c, before).includes(chapterId));
      if (!chapter || asked.length === 0) return exclusive(() => show(id));

      const lines = asked.map((correction) => {
        const line = describeChange(correction, before.story);
        const character = correction.op === "fact" && before.story.characters.find((c) => c.key === correction.who);
        const also = character ? namesOf(character).filter((name) => name !== character.name) : [];
        return also.length > 0 ? `${line}（稿子里也叫：${also.join("、")}）` : line;
      });
      const changes = asked.map((c) => {
        const written = c.op === "fact" ? c.to!.value : c.op === "thread" ? c.to!.desc : c.op === "plot" ? c.to : "";
        return { id: c.id, added: countChars(written) };
      });
      const found: Omit<Edit, "id">[] = [];
      let calls = 0;
      let offset = 0;
      for (const text of splitLong(chapter.text)) {
        offset = chapter.text.indexOf(text, offset);
        const part = { ...chapter, text };
        const { value, replies } = await complete(provider, buildReviseRequest(part, lines), ReviseAnswer);
        found.push(...checkRevisions(value.items, part, offset, changes));
        calls += callsOf(replies);
        offset += text.length;
      }

      return exclusive(async () => {
        const state = load(id);
        // 等 AI 的时候，作者可能又改了资料或稿子：资料变了的不算数，句子挪了位置的重新找
        const still = asked.filter((a) => state.corrections.some((c) => c.id === a.id && describeChange(c, before.story) === describeChange(a, before.story)));
        const usable = found.filter((e) => still.some((c) => c.id === e.correctionId)).map((e) => ({ ...e, id: randomUUID() }));
        const { edits, lost } = reanchor(state.chapters.find((c) => c.id === chapterId)?.text, usable);
        const checked = still.filter((c) => !lost.includes(c.id)).map((c) => c.id);
        state.corrections = state.corrections.map((c) => (checked.includes(c.id) ? { ...c, checked: [...c.checked, chapterId] } : c));
        state.edits.push(...edits);
        save(state);
        return show(id, calls);
      });
    },

    /** 作者对一处改法的决定 */
    settleEdit: (id: string, editId: string, decision: EditAction) =>
      exclusive(async () => {
        const state = load(id);
        const edit = state.edits.find((e) => e.id === editId);
        if (!edit) throw new UsageError("这一处已经变了。请看看最新的稿子，再决定要不要改。");
        const what = about(state, edit.correctionId);
        if (decision.action === "adopt") {
          if (edit.status === "adopted") return show(id);
          await change(state, `按故事资料改稿子：${what}`, () => rewriteOne(state, edit, decision.text, "adopted"));
        } else if (decision.action === "undo" && edit.status === "adopted") {
          await change(state, `撤回一处改动：${what}`, () => rewriteOne(state, edit, edit.original, "open"));
        } else {
          const status = decision.action === "keep" ? ("kept" as const) : ("open" as const);
          if (edit.status !== "adopted") state.edits = state.edits.map((e) => (e === edit ? { ...e, status } : e));
          save(state);
        }
        return show(id);
      }),

    /** 改名的几处一起采用。只换名字，不含别的改动 */
    adoptAll: (id: string, correctionId: string) =>
      exclusive(async () => {
        const state = load(id);
        const correction = state.corrections.find((c) => c.id === correctionId);
        if (correction?.op !== "name") throw new UsageError("只有改名可以一起采用，其他改动要一处一处看。");
        await change(state, `按故事资料改稿子：${about(state, correctionId)}`, () => {
          const old = [correction.who, ...(correction.former ?? [])].filter((name) => name !== correction.to);
          const open = state.edits.filter((e) => e.correctionId === correctionId && e.status === "open");
          for (const [chapterId, edits] of Map.groupBy(open, (e) => e.chapterId)) {
            const targets = edits.map(({ id }) => ({ id, text: correction.to }));
            rewrite(state, chapterId, targets, "adopted", (extract, _, after) => renameExtract(extract, after, old, correction.to));
          }
          refreshRenames(state);
        });
        return show(id);
      }),

    archives: (id: string): Promise<Archive[]> => exclusive(async () => listArchives(locate(id))),

    /** 回到以前的某次存档。现在的样子先存档，恢复之后还能再换回来 */
    restore: (id: string, archiveId: string) =>
      exclusive(async () => {
        const book = locate(id);
        const target = (await listArchives(book)).find((a) => a.id === archiveId);
        if (!target) throw new UsageError("找不到这次存档。");
        const chapters = await chaptersAt(book, archiveId);
        await archive(book, "改动之前");
        writeChapters(book, chapters);
        const time = new Date(target.at).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
        await archive(book, `恢复到 ${time} 的存档`);
        save(load(id));
        return show(id);
      }),

    exportText: (id: string): Promise<string> =>
      exclusive(async () => readChapters(locate(id)).map(({ title, text }) => `${title}\n\n${text}\n`).join("\n")),
  };
}
export type Library = ReturnType<typeof openLibrary>;
