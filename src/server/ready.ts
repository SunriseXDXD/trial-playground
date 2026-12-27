import fs from "node:fs";
import { join } from "node:path";

// 启动之前的检查。这时候别的零件可能还没下载，所以只用 Node 自带的

type Lock = { packages: Record<string, { version?: string; optional?: boolean }> };
const readLock = (path: string): Lock["packages"] => (JSON.parse(fs.readFileSync(path, "utf8")) as Lock).packages;

/** 工具用到的零件没装，或者更新以后版本变了 */
export function needsInstall(root: string): boolean {
  const installed = join(root, "node_modules/.package-lock.json");
  if (!fs.existsSync(installed)) return true;
  const have = readLock(installed);
  // 标着 optional 的有些只给别的系统用，缺了也正常
  return Object.entries(readLock(join(root, "package-lock.json"))).some(
    ([path, { version, optional }]) => path !== "" && !optional && have[path]?.version !== version,
  );
}

/** 这个端口上是不是已经开着同一个工具：放书的位置一样才算 */
export async function runningAt(port: number, books: string): Promise<boolean> {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/settings`, { signal: AbortSignal.timeout(2000) });
    const reply = (await response.json()) as { books?: { folder?: string } };
    return reply.books?.folder === books;
  } catch {
    return false;
  }
}
