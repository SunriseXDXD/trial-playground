import type { Written } from "../src/book.ts";
import { type Chapter, fingerprint } from "../src/text.ts";

/** 动笔之后多久存一次，毫秒。不等停笔，一直写也会存；加上写硬盘的时间，最多丢 2 秒 */
export const SAVE_AFTER = 1500;
const RETRY_AFTER = 3000;

export type ArchiveKind = "auto" | "manual";
type Send = (written: Written[], archive?: ArchiveKind) => Promise<void>;

/** 保管作者写了、还没存到硬盘上的字。没存上就一直留着，过一会儿再试 */
export function createSaver(send: Send, onProblem: (problem: string | null) => void) {
  const drafts = new Map<string, Written>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let sending: Promise<unknown> = Promise.resolve();

  async function push(archive?: ArchiveKind): Promise<void> {
    clearTimeout(timer);
    timer = undefined;
    const written = [...drafts.values()];
    if (written.length === 0 && !archive) return;
    try {
      await send(written, archive);
    } catch (error) {
      onProblem(error instanceof Error ? error.message : String(error));
      if (drafts.size > 0) timer ??= setTimeout(later, RETRY_AFTER);
      throw error;
    }
    for (const sent of written) {
      const now = drafts.get(sent.id);
      if (now === sent) drafts.delete(sent.id);
      else if (now) drafts.set(sent.id, { ...now, was: fingerprint(sent) }); // 存的时候又写了几个字
    }
    onProblem(null);
  }
  /** 一次只存一份，后写的不会被先写的盖掉 */
  function queue(archive?: ArchiveKind): Promise<void> {
    const result = sending.then(() => push(archive));
    sending = result.catch(() => {});
    return result;
  }
  const later = () => void queue().catch(() => {});

  return {
    /** 作者改了一章。before 是硬盘上的样子 */
    write({ id, title, text }: Chapter, before: Chapter): void {
      const next = { id, title, text, was: drafts.get(id)?.was ?? fingerprint(before) };
      if (fingerprint(next) === next.was) drafts.delete(id);
      else drafts.set(id, next);
      timer ??= setTimeout(later, SAVE_AFTER);
    },
    draft: (id: string): Chapter | undefined => drafts.get(id),
    pending: (): Written[] => [...drafts.values()],
    /** 马上存完。存不上会报错 */
    flush: queue,
  };
}
export type Saver = ReturnType<typeof createSaver>;
