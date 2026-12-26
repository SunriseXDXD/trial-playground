import { once } from "node:events";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import { AiError } from "../ai/complete.ts";
import { UsageError } from "../errors.ts";

const OPTIONS_HELP = `
  --mock           用演示数据，不联网、不花钱
  --service 名称   选 AI 服务商：claude（默认）、deepseek、qwen（通义千问）
  --model 名称     换一个模型
  --base-url 地址  用其他兼容 OpenAI 接口的服务商，要同时写 --model
  --yes            同意发送，不再询问`;

/** 读命令行选项；写错选项或文件个数不对时，显示用法 */
export function readOptions(usage: string, fileCount: number) {
  try {
    const { values, positionals } = parseArgs({
      allowPositionals: true,
      options: {
        mock: { type: "boolean", default: false },
        service: { type: "string" },
        model: { type: "string" },
        "base-url": { type: "string" },
        yes: { type: "boolean", default: false },
      },
    });
    if (positionals.length === fileCount) {
      const { mock, yes, service, model, "base-url": baseURL } = values;
      return { files: positionals, mock, yes, chosen: { service, model, baseURL } };
    }
  } catch {
    // 不认识的选项，同样显示用法
  }
  throw new UsageError(`用法：${usage} [选项]${OPTIONS_HELP}`);
}

/** 发送稿子之前先征得同意 */
export async function confirmSend(notice: string, alreadyAgreed: boolean): Promise<void> {
  console.log(notice);
  if (alreadyAgreed) return;
  if (!process.stdin.isTTY) throw new UsageError("没有得到同意，什么都没有发送。确认要发送的话，在命令最后加上 --yes。");
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  // 按 Ctrl+C 或关掉输入，都当作不同意
  const closed = once(prompt, "close").then(() => "");
  const reply = await Promise.race([prompt.question("同意发送吗？输入 y 继续，直接回车取消：").catch(() => ""), closed]);
  prompt.close();
  if (!/^(y|yes|是)$/i.test(reply.trim())) throw new UsageError("已取消，什么都没有发送。");
}

/** 运行命令，把失败变成看得懂的一句话 */
export async function runCommand(command: () => Promise<void>): Promise<void> {
  try {
    await command();
  } catch (error) {
    process.exitCode = 1;
    if (error instanceof AiError) console.error(`这次没成功，稿子没有受影响。原因：${error.message}。`);
    else if (error instanceof UsageError || error instanceof RangeError) console.error(error.message);
    else throw error;
  }
}
