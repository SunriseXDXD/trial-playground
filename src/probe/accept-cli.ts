import { mockProvider } from "../ai/mock.ts";
import { chooseService } from "../ai/services.ts";
import { PLANTED_COUNT, REQUIRED_COUNT, runAcceptance } from "./accept.ts";
import { formatDropped, oneLine } from "./probe.ts";
import { confirmSend, readOptions, runCommand } from "./terminal.ts";

const TIMES = 5;

await runCommand(async () => {
  const { mock, yes, chosen } = readOptions("npm run probe:accept --", 0);
  const { provider, model } = mock ? { provider: mockProvider(), model: "mock" } : chooseService(chosen);
  if (mock) console.log("下面是演示数据，只能说明程序没坏，不能说明问题问得好。");
  else
    await confirmSend(
      `会把测试稿（不是你的稿子）发给 ${provider.destination} 的模型 ${model}，共 ${TIMES} 次，格式不对时最多 ${TIMES * 2} 次，如果收费，由密钥的主人支付。`,
      yes,
    );

  const { passed, runs } = await runAcceptance(provider, TIMES);
  runs.forEach((run, i) => {
    const summary = run.error ? `没成功：${run.error}` : `找到 ${run.found.length}/${PLANTED_COUNT}（${run.found.join("、") || "无"}）`;
    console.log(`\n第 ${i + 1} 次：${summary}`);
    for (const q of run.questions) console.log(`  [${q.type}] ${oneLine(q.question)}`);
    if (run.dropped.length > 0) console.log(`  已丢弃：${formatDropped(run.dropped)}`);
  });
  console.log(`\n${passed ? "通过" : "没通过"}：要求每次至少找到 ${REQUIRED_COUNT} 个埋好的空白。`);
  if (!passed) process.exitCode = 1;
});
