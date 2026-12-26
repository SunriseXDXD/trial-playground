import { spawn } from "node:child_process";
import { buildServer } from "./server.ts";

const PORT = 5210;

/** 用默认浏览器打开。打不开也没关系，地址会显示在命令窗口里 */
function openBrowser(url: string): void {
  const [command, args] =
    process.platform === "win32"
      ? (["cmd", ["/c", "start", "", url]] as const)
      : ([process.platform === "darwin" ? "open" : "xdg-open", [url]] as const);
  spawn(command, args, { stdio: "ignore", detached: true })
    .on("error", () => {})
    .unref();
}

async function listen(port: number): Promise<string> {
  return buildServer().listen({ host: "127.0.0.1", port });
}

const url = await listen(PORT).catch((error: NodeJS.ErrnoException) => {
  if (error.code !== "EADDRINUSE") throw error;
  return listen(0); // 默认端口被占用时，让系统挑一个空的
});
console.log(`工具已打开：${url}\n写作时不要关掉这个窗口。用完按 Ctrl+C 退出。`);
if (!process.argv.includes("--no-open")) openBrowser(url);
