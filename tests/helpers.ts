import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach } from "vitest";
import { mockProvider } from "../src/ai/mock.ts";
import { type Library, openLibrary } from "../src/book.ts";
import { openManuscript } from "../src/manuscript.ts";
import { type Chapter, fingerprint } from "../src/text.ts";

/** 测试稿，三章 */
export const chapters = openManuscript("潮汐钟.txt", readFileSync(new URL("../fixtures/潮汐钟.txt", import.meta.url)));

/** 每个测试一个新的书架，放在临时文件夹里 */
export function useShelf() {
  const shelf = {} as { root: string; library: Library };
  beforeEach(() => {
    shelf.root = mkdtempSync(join(tmpdir(), "试错 娱乐场-"));
    shelf.library = openLibrary(shelf.root);
  });
  afterEach(() => rmSync(shelf.root, { recursive: true, force: true }));

  /** 像页面那样存几章：was 是动笔之前看到的样子 */
  const write = async (id: string, changed: Record<string, string>, archive?: "auto" | "manual") => {
    const view = await shelf.library.view(id);
    const written = Object.entries(changed).map(([chapterId, text]) => {
      const before = view.chapters.find((c) => c.id === chapterId)!;
      return { ...before, text, was: fingerprint(before) };
    });
    return shelf.library.write(id, { branch: view.branch, chapters: written, archive });
  };
  const readAll = async (id: string) => {
    for (const chapter of (await shelf.library.view(id)).chapters) await shelf.library.read(id, chapter.id, mockProvider());
    return shelf.library.merge(id, mockProvider());
  };
  const textOf = async (id: string, chapterId = "c1") => (await shelf.library.view(id)).chapters.find((c: Chapter) => c.id === chapterId)?.text;
  return { shelf, write, readAll, textOf };
}
