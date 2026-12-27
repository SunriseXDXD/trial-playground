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
function writeFile(path: string, content: string): void {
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

export function readChapters(book: string): Chapter[] {
  const dir = manuscript(book);
  const order = JSON.parse(fs.readFileSync(join(dir, "order.json"), "utf8")) as string[];
  return order.map((id) => {
    const content = fs.readFileSync(join(dir, chapterFile(id)), "utf8").replaceAll("\r\n", "\n");
    const line = content.indexOf("\n");
    const title = (line < 0 ? content : content.slice(0, line)).replace(/^\uFEFF?#\s*/, "");
    return { id, title, text: line < 0 ? "" : content.slice(line + 1).replace(/\n$/, "") };
  });
}

/** 写正文。只写有变化的章节 */
export function writeChapters(book: string, chapters: Chapter[]): void {
  const dir = manuscript(book);
  const old = new Map(isBook(book) ? readChapters(book).map((c) => [c.id, c]) : []);
  for (const { id, title, text } of chapters) {
    const before = old.get(id);
    if (before?.title !== title || before.text !== text) writeFile(join(dir, chapterFile(id)), `# ${title}\n${text}\n`);
    old.delete(id);
  }
  writeFile(join(dir, "order.json"), JSON.stringify(chapters.map((c) => c.id)));
  for (const id of old.keys()) fs.rmSync(join(dir, chapterFile(id)));
}

/** 存档。没有改动时不产生空存档 */
export async function archive(book: string, message: string): Promise<void> {
  const at = { fs, dir: manuscript(book) };
  const isNew = !fs.existsSync(join(at.dir, ".git"));
  if (isNew) await git.init({ ...at, defaultBranch: "main" });

  // 逐个比较内容，不靠文件时间判断：同一秒里换一个字，时间和大小都不变
  const saved = isNew ? new Map<string, string>() : await savedFiles(book);
  const files = fs.readdirSync(join(at.dir, "chapters")).filter((name) => name.endsWith(".md"));
  const changed: string[] = [];
  for (const filepath of ["order.json", ...files.map((name) => `chapters/${name}`)]) {
    if (saved.get(filepath) !== blobId(fs.readFileSync(join(at.dir, filepath)))) changed.push(filepath);
    saved.delete(filepath);
  }
  if (changed.length + saved.size === 0) return;
  if (changed.length > 0) await git.add({ ...at, filepath: changed });
  for (const filepath of saved.keys()) await git.remove({ ...at, filepath });
  await git.commit({ ...at, message, author: AUTHOR });
}

/** 和存档里用同一种算法给内容编号，内容一样编号就一样 */
const blobId = (content: Buffer) => createHash("sha1").update(`blob ${content.length}\0`).update(content).digest("hex");

/** 上次存档里有哪些文件，各是什么内容 */
async function savedFiles(book: string): Promise<Map<string, string>> {
  const at = { fs, dir: manuscript(book) };
  const saved = new Map<string, string>();
  const collect = async (oid: string, prefix: string): Promise<void> => {
    for (const { path, type, oid: child } of (await git.readTree({ ...at, oid })).tree)
      if (type === "tree") await collect(child, `${prefix}${path}/`);
      else saved.set(prefix + path, child);
  };
  await collect(await git.resolveRef({ ...at, ref: "HEAD" }), "");
  return saved;
}

export type Archive = { id: string; at: string; message: string };

export async function listArchives(book: string, depth = 200): Promise<Archive[]> {
  const log = await git.log({ fs, dir: manuscript(book), depth });
  return log.map(({ oid, commit }) => ({
    id: oid,
    at: new Date(commit.committer.timestamp * 1000).toISOString(),
    message: commit.message.trim(),
  }));
}

/** 某次存档里的正文 */
export async function chaptersAt(book: string, oid: string): Promise<Chapter[]> {
  const at = { fs, dir: manuscript(book), oid };
  const read = async (filepath: string) => new TextDecoder().decode((await git.readBlob({ ...at, filepath })).blob);
  const order = JSON.parse(await read("order.json")) as string[];
  return Promise.all(
    order.map(async (id) => {
      const content = await read(chapterFile(id));
      const line = content.indexOf("\n");
      return { id, title: content.slice(0, line).replace(/^\uFEFF?#\s*/, ""), text: content.slice(line + 1).replace(/\r?\n$/, "").replaceAll("\r\n", "\n") };
    }),
  );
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
