// 双击启动时先运行这个：检查 Node 的版本，第一次用时下载零件，然后启动工具。
// Node 太旧时也要能读懂这个文件，所以它是 JavaScript，不用新语法。
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const [major, minor] = process.versions.node.split(".").map(Number);

if (major < 22 || (major === 22 && minor < 18)) {
  console.error(`需要 Node.js 22.18 或更新的版本，这台电脑上是 ${process.versions.node}。请到 https://nodejs.org 下载 LTS 版，装好后重新启动。`);
  process.exit(1);
}

const { needsInstall } = await import("../src/server/ready.ts");
if (needsInstall(root)) {
  console.log("正在下载运行需要的文件，通常几分钟，请保持联网。只在第一次启动和更新后下载。\n");
  const { status } = spawnSync("npm ci --include=dev --no-audit --no-fund", { cwd: root, shell: true, stdio: "inherit" });
  if (status !== 0) {
    console.error("\n下载没有完成。请检查网络，然后重新启动。如果工具正开着，请先关掉它的窗口。");
    process.exit(1);
  }
}
await import("../src/server/main.ts");
