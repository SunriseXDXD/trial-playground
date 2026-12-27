// 双击启动时先运行这个：检查 Node 的版本，第一次用时下载零件，然后启动工具。
// Node 太旧时也要能读懂这个文件，所以它是 JavaScript，不用新语法。
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const [major, minor] = process.versions.node.split(".").map(Number);

if (major < 22 || (major === 22 && minor < 18)) {
  console.error(`这台电脑上的 Node.js 是 ${process.versions.node}，太旧了，要 22.18 或更新的。请到 https://nodejs.org 下载 LTS 版，装好后再启动一次。`);
  process.exit(1);
}

const { needsInstall } = await import("../src/server/ready.ts");
if (needsInstall(root)) {
  console.log("第一次启动，或者刚更新过，要先下载工具用到的零件。需要联网，通常几分钟，以后就不用了。\n");
  const { status } = spawnSync("npm ci --include=dev --no-audit --no-fund", { cwd: root, shell: true, stdio: "inherit" });
  if (status !== 0) {
    console.error("\n没有下载完。请检查网络，再启动一次。如果工具正开着，先把它的窗口关掉。");
    process.exit(1);
  }
}
await import("../src/server/main.ts");
