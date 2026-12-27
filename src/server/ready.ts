import fs from "node:fs";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";

// 启动之前的检查。这时候别的零件可能还没下载，所以只用 Node 自带的

export const HOST = "127.0.0.1";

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

/** 同一个工具已经开在哪个端口上：放书的位置一样才算。两份程序同时写同一批书会互相盖掉 */
export async function runningAt(ports: number[], books: string): Promise<number | undefined> {
  const same = await Promise.all(
    ports.map(async (port) => {
      try {
        const response = await fetch(`http://${HOST}:${port}/api/settings`, { signal: AbortSignal.timeout(2000) });
        const reply = (await response.json()) as { books?: { folder?: string } };
        return reply.books?.folder === books;
      } catch {
        return false;
      }
    }),
  );
  return ports.find((_, i) => same[i]);
}

/** 依次试这些端口，用第一个空着的；全被占着就让系统挑一个 */
export async function listenOn(server: FastifyInstance, ports: number[]): Promise<string> {
  for (const port of ports) {
    try {
      return await server.listen({ host: HOST, port });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EADDRINUSE") throw error;
    }
  }
  return server.listen({ host: HOST, port: 0 });
}
