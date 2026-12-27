import { createHash } from "node:crypto";
import fs from "node:fs";
import { dirname, join } from "node:path";
import git from "isomorphic-git";
import type { z } from "zod";
import { UsageError } from "./errors.ts";
import type { Chapter } from "./text.ts";

/*
 * 一本书在硬盘上的样子：
 *   manuscript/  只放正文，每次改动都存档，随时能找回以前的样子
 *   data/        故事资料、作者的修改、稿子里要跟着改的地方
 */
const AUTHOR = { name: "作者", email: "author@localhost" };
const BACKUPS = 20;

export const hashOf = (text: string) => createHash("sha256").update(text).digest("hex");
const manuscript = (book: string) => join(book, "manuscript");
const chapterFile = (id: string) => `chapters/${id}.md`;

/** 先写临时文件再改名，中途断电也不会留下写了一半的文件 */
export function writeFile(path: string, content: string): void {
  fs.mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, content);
  for (let attempt = 1; ; attempt++) {
    try {
      return fs.renameSync(temporary, path);
    } catch (error) {
      // Windows 上杀毒软件或网盘可能正占着文件，稍等再试
      if (attempt === 5 || !["EPERM", "EBUSY", "EACCES"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 40 * attempt);
    }
  }
}

export const isBook = (book: string) => fs.existsSync(join(manuscript(book), "order.json"));

function parseChapter(id: string, file: string): Chapter {
  const content = file.replaceAll("\r\n", "\n");
  const line = content.indexOf("\n");
  const title = (line < 0 ? content : content.slice(0, line)).replace(/^\uFEFF?#\s*/, "");
  return { id, title, text: line < 0 ? "" : content.slice(line + 1).replace(/\n$/, "") };
}

export function readChapters(book: string): Chapter[] {
  const dir = manuscript(book);
  const order = JSON.parse(fs.readFileSync(join(dir, "order.json"), "utf8")) as string[];
  return order.map((id) => parseChapter(id, fs.readFileSync(join(dir, chapterFile(id)), "utf8")));
}

/** 写正文。只写有变化的章节。before 是现在硬盘上的，已经读过就传进来，不用再读一遍 */
export function writeChapters(book: string, chapters: Chapter[], before = isBook(book) ? readChapters(book) : []): void {
  const dir = manuscript(book);
  const old = new Map(before.map((c) => [c.id, c]));
  for (const { id, title, text } of chapters) {
    const was = old.get(id);
    if (was?.title !== title || was.text !== text) writeFile(join(dir, chapterFile(id)), `# ${title}\n${text}\n`);
    old.delete(id);
  }
  const order = (all: Chapter[]) => JSON.stringify(all.map((c) => c.id));
  if (before.length === 0 || order(before) !== order(chapters)) writeFile(join(dir, "order.json"), order(chapters));
  for (const id of old.keys()) fs.rmSync(join(dir, chapterFile(id)));
}

/** 存档。没有改动时不产生空存档。from：采用枝条时，内容还来自哪条线 */
export async function archive(book: string, message: string, from?: string): Promise<void> {
  const at = { fs, dir: manuscript(book) };
  if (!fs.existsSync(join(at.dir, ".git"))) await git.init({ ...at, defaultBranch: "main" });

  // 逐个比较内容，不靠文件时间判断：同一秒里换一个字，时间和大小都不变
  const saved = await snapshot(book);
  const chapters = fs.readdirSync(join(at.dir, "chapters")).filter((name) => name.endsWith(".md"));
  const files = ["order.json", ...chapters.map((name) => `chapters/${name}`)].map((path) => {
    const content = fs.readFileSync(join(at.dir, path));
    return { path, content, oid: blobId(content) };
  });
  if (files.length === saved.size && files.every(({ path, oid }) => saved.get(path) === oid)) return;
  for (const { path, content, oid } of files) if (saved.get(path) !== oid) await git.writeBlob({ ...at, blob: content });

  // 直接用现在的文件拼出这次存档，不经过 git 的暂存区：切换枝条之后它就过时了，用它可能存错
  const entry = (path: string, oid: string) => ({ mode: "100644", path, oid, type: "blob" as const });
  const [order, ...rest] = files;
  const folder = await git.writeTree({ ...at, tree: rest.map(({ path, oid }) => entry(path.slice("chapters/".length), oid)) });
  const tree = await git.writeTree({ ...at, tree: [{ mode: "040000", path: "chapters", oid: folder, type: "tree" }, entry(order!.path, order!.oid)] });
  const parent = from ? await Promise.all(["HEAD", from].map((ref) => git.resolveRef({ ...at, ref }))) : undefined;
  await git.commit({ ...at, message, author: AUTHOR, tree, ...(parent && { parent }) });
}

/** 两条线最后一次内容相同的存档：刚分开的时候，或者上次采用的时候 */
export async function lastShared(book: string, a: string, b: string): Promise<string> {
  const at = { fs, dir: manuscript(book) };
  const oids = await Promise.all([a, b].map((ref) => git.resolveRef({ ...at, ref })));
  const [shared] = (await git.findMergeBase({ ...at, oids })) as string[];
  return shared!;
}

/** 和存档里用同一种算法给内容编号，内容一样编号就一样 */
const blobId = (content: Uint8Array) => createHash("sha1").update(`blob ${content.length}\0`).update(content).digest("hex");

/** 某次存档里有哪些文件，各是什么内容。还没有存过档时是空的 */
async function snapshot(book: string, ref = "HEAD"): Promise<Map<string, string>> {
  const at = { fs, dir: manuscript(book) };
  const saved = new Map<string, string>();
  const collect = async (oid: string, prefix: string): Promise<void> => {
    for (const { path, type, oid: child } of (await git.readTree({ ...at, oid })).tree)
      if (type === "tree") await collect(child, `${prefix}${path}/`);
      else saved.set(prefix + path, child);
  };
  let oid: string;
  try {
    oid = await git.resolveRef({ ...at, ref });
  } catch (error) {
    if (error instanceof git.Errors.NotFoundError) return saved;
    throw error;
  }
  await collect(oid, "");
  return saved;
}

/** 一条线最后一次存档的编号 */
export const headOf = (book: string, ref: string): Promise<string> => git.resolveRef({ fs, dir: manuscript(book), ref });

/** 从现在的存档分出一条新线，返回分出来的那次存档 */
export async function fork(book: string, ref: string): Promise<string> {
  const at = { fs, dir: manuscript(book) };
  const oid = await git.resolveRef({ ...at, ref: "HEAD" });
  await git.writeRef({ ...at, ref, value: oid });
  return oid;
}

/** 换到另一条线：文件变成它最后一次存档的样子。中途断了再做一遍，结果一样。之前要先存档 */
export async function checkout(book: string, ref: string): Promise<void> {
  const at = { fs, dir: manuscript(book) };
  const files = await snapshot(book, ref);
  for (const [path, oid] of files) {
    const file = join(at.dir, path);
    if (fs.existsSync(file) && blobId(fs.readFileSync(file)) === oid) continue;
    writeFile(file, new TextDecoder("utf-8", { ignoreBOM: true }).decode((await git.readBlob({ ...at, oid })).blob));
  }
  for (const name of fs.readdirSync(join(at.dir, "chapters"))) if (!files.has(`chapters/${name}`)) fs.rmSync(join(at.dir, "chapters", name));
  await git.writeRef({ ...at, ref: "HEAD", value: ref, symbolic: true, force: true });
}

/** 稿子的文件最后是什么时候写的 */
export function savedAt(book: string): string {
  const dir = manuscript(book);
  const files = ["order.json", ...fs.readdirSync(join(dir, "chapters")).map((name) => `chapters/${name}`)];
  return new Date(Math.max(...files.map((file) => fs.statSync(join(dir, file)).mtimeMs))).toISOString();
}

export type Archive = { id: string; at: string; message: string };

/** 这条线自己的存档，新的在前。采用过的枝条，它的存档仍然留在那条枝上，不混进来 */
export async function listArchives(book: string, depth = 200): Promise<Archive[]> {
  const at = { fs, dir: manuscript(book) };
  const archives: Archive[] = [];
  let id: string | undefined = await git.resolveRef({ ...at, ref: "HEAD" });
  while (id && archives.length < depth) {
    const { commit }: Awaited<ReturnType<typeof git.readCommit>> = await git.readCommit({ ...at, oid: id });
    archives.push({ id, at: new Date(commit.committer.timestamp * 1000).toISOString(), message: commit.message.trim() });
    [id] = commit.parent;
  }
  return archives;
}

/** 某次存档里的正文。ref 是存档的编号，或者一条线的名字 */
export async function chaptersAt(book: string, ref: string): Promise<Chapter[]> {
  const at = { fs, dir: manuscript(book) };
  const files = await snapshot(book, ref);
  const read = async (path: string) => new TextDecoder().decode((await git.readBlob({ ...at, oid: files.get(path)! })).blob);
  const order = JSON.parse(await read("order.json")) as string[];
  return Promise.all(order.map(async (id) => parseChapter(id, await read(chapterFile(id)))));
}

/** 读一份资料。没有就用 initial；读得出但内容坏了，要说清楚是哪个文件，不能悄悄当成没有 */
export function readData<T>(book: string, name: string, schema: z.ZodType<T>, initial: T): T {
  const path = join(book, "data", name);
  if (!fs.existsSync(path)) return initial;
  try {
    return schema.parse(JSON.parse(fs.readFileSync(path, "utf8")));
  } catch (cause) {
    throw new UsageError(`这个文件读不出来：${path}。以前的备份在同一个位置的 backup 文件夹里。`, { cause });
  }
}

/** 去掉一份用完的资料 */
export const dropData = (book: string, name: string) => fs.rmSync(join(book, "data", name), { force: true });

/** 写一份资料。backup：先把旧的留一份，最多留 20 份 */
export function writeData(book: string, name: string, value: unknown, { backup = false } = {}): void {
  const path = join(book, "data", name);
  const content = JSON.stringify(value, null, 1);
  if (backup && fs.existsSync(path)) {
    const old = fs.readFileSync(path, "utf8");
    if (old === content) return;
    const dir = join(book, "data/backup");
    const [stem] = name.split(".");
    writeFile(join(dir, `${stem}-${new Date().toISOString().replace(/[:.]/g, "-")}.json`), old);
    const all = fs.readdirSync(dir).filter((file) => file.startsWith(`${stem}-`)).sort();
    for (const file of all.slice(0, -BACKUPS)) fs.rmSync(join(dir, file));
  }
  writeFile(path, content);
}
