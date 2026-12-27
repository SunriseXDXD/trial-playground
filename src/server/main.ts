import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { UsageError } from "../errors.ts";
import { HOST, listenOn, runningAt } from "./ready.ts";
import { buildServer } from "./server.ts";

// 固定从这几个里挑：再次双击时找得到已经开着的那个，浏览器也记得住日间夜间这些选择
const PORTS = Array.from({ length: 10 }, (_, i) => 5210 + i);
const ROOT = fileURLToPath(new URL("../../", import.meta.url));

/** 用默认浏览器打开。打不开也没关系，地址会显示在命令窗口里 */
function openBrowser(url: string): void {
  if (process.argv.includes("--no-open")) return;
  const [command, args] =
    process.platform === "win32"
      ? (["cmd", ["/c", "start", "", url]] as const)
      : ([process.platform === "darwin" ? "open" : "xdg-open", [url]] as const);
  spawn(command, args, { stdio: "ignore", detached: true })
    .on("error", () => {})
    .unref();
}

/** 生成页面。放在另一个进程里做，做完就把内存还回去 */
function buildPage(): void {
  const { status } = spawnSync(process.execPath, ["node_modules/vite/bin/vite.js", "build", "--logLevel", "warn"], { cwd: ROOT, stdio: "inherit" });
  if (status !== 0) throw new UsageError("页面没有生成好，原因在上面。");
}

async function start(): Promise<void> {
  const server = buildServer();
  const settings = await server.inject({ url: "/api/settings", headers: { host: HOST } });
  const { folder } = settings.json().books;
  const running = await runningAt(PORTS, folder);
  if (running) {
    const url = `http://${HOST}:${running}`;
    console.log(`工具已经开着，在另一个命令窗口里：${url}\n要重新启动的话，先关掉那个窗口。`);
    return openBrowser(url);
  }

  buildPage();
  const url = await listenOn(server, PORTS);
  console.log(`工具已打开：${url}\n写作时不要关掉这个窗口。用完按 Ctrl+C，或者直接关掉窗口。`);
  openBrowser(url);
}

await start().catch((error: unknown) => {
  if (!(error instanceof UsageError)) throw error;
  console.error(error.message);
  process.exitCode = 1;
});
