import { CHECKING_MODEL, DEFAULT_MODEL, READING_MODEL } from "../config.ts";
import { UsageError } from "../errors.ts";
import { anthropicProvider } from "./anthropic.ts";
import type { Provider } from "./complete.ts";
import { openaiCompatibleProvider } from "./openai-compatible.ts";

type Preset = { label: string; baseURL: string; keyName: string; model: string };

/** 只需要密钥就能用的服务商。地址和模型名以各家官方文档为准，2026-12-26 核对过 */
const PRESETS = new Map<string, Preset>([
  // https://api-docs.deepseek.com/
  ["deepseek", { label: "DeepSeek", baseURL: "https://api.deepseek.com", keyName: "DEEPSEEK_API_KEY", model: "deepseek-v4-pro" }],
  // https://help.aliyun.com/zh/model-studio/compatibility-of-openai-with-dashscope
  [
    "qwen",
    {
      label: "通义千问",
      baseURL: "https://dashscope.aliyuncs.com/compatible-mode/v1",
      keyName: "DASHSCOPE_API_KEY",
      model: "qwen4-max",
    },
  ],
]);
const CUSTOM_KEY_NAME = "AI_API_KEY";
const LOCAL_HOSTS = ["localhost", "127.0.0.1", "[::1]"];

export type ServiceOptions = { service?: string; model?: string; baseURL?: string };

/** 给页面列出可选的服务商。只说密钥有没有设置，不带出密钥。Claude 可能用登录代替密钥，所以总是可选 */
export type ServiceInfo = { id: string; label: string; model: string; keyName: string; ready: boolean };
export function listServices(env: NodeJS.ProcessEnv = process.env): ServiceInfo[] {
  const presets = [...PRESETS].map(([id, { label, model, keyName }]) => ({ id, label, model, keyName, ready: !!env[keyName] }));
  return [{ id: "claude", label: "Claude", model: DEFAULT_MODEL, keyName: "ANTHROPIC_API_KEY", ready: true }, ...presets];
}

function parseAddress(address: string): { baseURL: string; local: boolean } {
  if (!URL.canParse(address)) throw new UsageError(`服务商的地址要写完整，例如 https://api.deepseek.com，现在是：${address}`);
  const { protocol, hostname } = new URL(address);
  const local = LOCAL_HOSTS.includes(hostname);
  if (protocol !== "https:" && !(protocol === "http:" && local))
    throw new UsageError("地址要用 https 开头，否则稿子和密钥在路上会被别人看到。只有本机地址可以用 http。");
  return { baseURL: address, local };
}

/** 要做的事：找问题和改原句用最好的模型，影响检查用中等的，逐章整理资料用便宜的。只有 Claude 会分开选 */
export type Purpose = "think" | "check" | "read";
const MODELS: Record<Purpose, string> = { think: DEFAULT_MODEL, check: CHECKING_MODEL, read: READING_MODEL };

/** 按选项决定稿子发给哪家、用哪个模型。选项不对或没有密钥时直接说明，不会发送任何内容 */
export function chooseService(
  { service, model, baseURL }: ServiceOptions,
  env: NodeJS.ProcessEnv = process.env,
  purpose: Purpose = "think",
): { provider: Provider; model: string } {
  if (service === "claude" || (!service && !baseURL)) {
    if (baseURL) throw new UsageError("--base-url 不能和 --service claude 一起用。");
    const chosen = model ?? MODELS[purpose];
    return { provider: anthropicProvider({ model: chosen }), model: chosen };
  }

  const preset = service ? PRESETS.get(service) : undefined;
  if (service && !preset)
    throw new UsageError(`不认识「${service}」。可以选 claude、${[...PRESETS.keys()].join("、")}；其他服务商请用 --base-url 和 --model。`);

  const address = parseAddress(baseURL ?? preset!.baseURL);
  const chosen = model ?? preset?.model;
  if (!chosen) throw new UsageError("用 --base-url 时，还要用 --model 写明模型名称，名称以服务商的文档为准。");

  const keyName = preset?.keyName ?? CUSTOM_KEY_NAME;
  const apiKey = env[keyName] || (address.local ? "local" : undefined);
  if (!apiKey) throw new UsageError(`还没有设置密钥。请把它放进环境变量 ${keyName}，设置方法见 README。`);

  const label = address.local ? "这台电脑" : (preset?.label ?? "自选服务商");
  return { provider: openaiCompatibleProvider({ label, baseURL: address.baseURL, apiKey, keyName, model: chosen }), model: chosen };
}
