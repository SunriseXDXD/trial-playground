import Anthropic from "@anthropic-ai/sdk";
import { CHECKING_MODEL, DEFAULT_MODEL, READING_MODEL } from "../config.ts";
import { UsageError } from "../errors.ts";
import type { Purpose, SavedKeys, ServiceId } from "../settings.ts";
import { anthropicProvider } from "./anthropic.ts";
import type { Provider } from "./complete.ts";
import { openaiCompatibleProvider } from "./openai-compatible.ts";

type Preset = { label: string; baseURL: string; keyName: string; model: string };

/** 只需要密钥就能用的服务商。地址和模型名以各家官方文档为准，2026-12-26 核对过 */
const PRESETS = new Map<ServiceId, Preset>([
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
const CLAUDE = "https://api.anthropic.com";
const CUSTOM_KEY_NAME = "AI_API_KEY";
const LOCAL_HOSTS = ["localhost", "127.0.0.1", "[::1]"];

export type ServiceOptions = { service?: string; model?: string; baseURL?: string };

export type ServiceInfo = {
  id: ServiceId;
  label: string;
  /** 每件事默认用的模型。自选服务商没有默认的 */
  models: Record<Purpose, string> | null;
  keyName: string;
  /** 密钥是在设置里填的，还是从环境变量来的。只说有没有，不带出密钥 */
  key: "saved" | "env" | null;
  /** 可以用了。Claude 可能用登录代替密钥，所以总是可选；本机模型不需要密钥 */
  ready: boolean;
};

/** 设置里的密钥只给填它时的那个地址用 */
const savedFor = (saved: SavedKeys, id: ServiceId, address: string): string | undefined => {
  const found = saved[id];
  return found && URL.canParse(address) && new URL(address).host === found.host ? found.key : undefined;
};

/** 给页面列出可选的服务商。custom 是作者自己填的地址，没填就是空的 */
export function listServices(env: NodeJS.ProcessEnv = process.env, saved: SavedKeys = {}, custom = ""): ServiceInfo[] {
  const info = (id: ServiceId, label: string, address: string, keyName: string, models: ServiceInfo["models"]): ServiceInfo => {
    const key = savedFor(saved, id, address) ? "saved" : env[keyName] ? "env" : null;
    return { id, label, models, keyName, key, ready: key !== null };
  };
  return [
    { ...info("claude", "Claude", CLAUDE, "ANTHROPIC_API_KEY", MODELS), ready: true },
    ...[...PRESETS].map(([id, { label, baseURL, keyName, model }]) => info(id, label, baseURL, keyName, { think: model, check: model, read: model })),
    { ...info("custom", "其他服务商或本机模型", custom, CUSTOM_KEY_NAME, null), ...(custom === "" ? { ready: false } : isLocal(custom) ? { ready: true } : {}) },
  ];
}

/** 一家服务商的地址是哪台服务器。填密钥时用来记住它是给谁的 */
export function hostOf(id: ServiceId, custom: string): string {
  if (id === "custom" && custom === "") throw new UsageError("先填好地址和模型名称并保存，再填密钥，才知道密钥是给哪家的。");
  return new URL(id === "claude" ? CLAUDE : (PRESETS.get(id)?.baseURL ?? custom)).host;
}
const isLocal = (address: string) => LOCAL_HOSTS.includes(new URL(address).hostname);

export function parseAddress(address: string): { baseURL: string; local: boolean } {
  if (!URL.canParse(address)) throw new UsageError(`服务商的地址要写完整，例如 https://api.deepseek.com，现在是：${address}`);
  const { protocol } = new URL(address);
  const local = isLocal(address);
  if (protocol !== "https:" && !(protocol === "http:" && local))
    throw new UsageError("地址要用 https 开头，否则稿子和密钥在路上会被别人看到。只有本机地址可以用 http。");
  return { baseURL: address, local };
}

/** 找问题和改原句用最好的模型，影响检查用中等的，逐章整理资料用便宜的。默认只有 Claude 会分开选 */
const MODELS: Record<Purpose, string> = { think: DEFAULT_MODEL, check: CHECKING_MODEL, read: READING_MODEL };

/**
 * 按选项决定稿子发给哪家、用哪个模型。选项不对或没有密钥时直接说明，不会发送任何内容。
 * saved 是设置页里填的密钥，优先于环境变量。命令行没有设置页，不传它
 */
export function chooseService(
  { service, model, baseURL }: ServiceOptions,
  env: NodeJS.ProcessEnv = process.env,
  purpose: Purpose = "think",
  saved?: SavedKeys,
): { provider: Provider; model: string } {
  if (service === "claude" || (!service && !baseURL)) {
    if (baseURL) throw new UsageError("--base-url 不能和 --service claude 一起用。");
    const chosen = model ?? MODELS[purpose];
    const apiKey = saved && savedFor(saved, "claude", CLAUDE);
    // 设置里填的密钥只发给 Anthropic 自己的地址，不理会环境变量里另外指定的
    const client = apiKey ? new Anthropic({ apiKey, baseURL: CLAUDE }) : undefined;
    return { provider: anthropicProvider({ model: chosen, client, keyPlace: saved && "可以在「设置」里填密钥" }), model: chosen };
  }

  const preset = service ? PRESETS.get(service as ServiceId) : undefined;
  if (service && !preset)
    throw new UsageError(`不认识「${service}」。可以选 claude、${[...PRESETS.keys()].join("、")}；其他服务商请用 --base-url 和 --model。`);

  const address = parseAddress(baseURL ?? preset!.baseURL);
  const chosen = model ?? preset?.model;
  if (!chosen) throw new UsageError("用 --base-url 时，还要用 --model 写明模型名称，名称以服务商的文档为准。");

  const keyName = preset?.keyName ?? CUSTOM_KEY_NAME;
  const own = saved && savedFor(saved, preset ? (service as ServiceId) : "custom", address.baseURL);
  const apiKey = own ?? (env[keyName] || (address.local ? "local" : undefined));
  if (!apiKey) throw new UsageError(saved ? "还没有这家的密钥。请在「设置」里填好。" : `还没有设置密钥。请把它放进环境变量 ${keyName}，设置方法见 README。`);
  const keyPlace = own ? "「设置」里填的密钥" : `环境变量 ${keyName}`;

  const label = address.local ? "这台电脑" : (preset?.label ?? "自选服务商");
  return { provider: openaiCompatibleProvider({ label, baseURL: address.baseURL, apiKey, keyPlace, model: chosen }), model: chosen };
}
