import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { UsageError } from "./errors.ts";
import { writeFile } from "./store.ts";

/*
 * 设置和密钥放在用户配置文件夹里，不和书放在一起：书的文件夹会被复制、备份、发给别人。
 *   settings.json  设置，没有密钥
 *   keys.json      密钥，只有自己能读
 */
export const ServiceId = z.enum(["claude", "deepseek", "qwen", "custom"]);
export type ServiceId = z.infer<typeof ServiceId>;
export const Purpose = z.enum(["think", "check", "read"]);
/** 要做的事：找问题和改原句、影响检查、整理资料 */
export type Purpose = z.infer<typeof Purpose>;

const Models = z.partialRecord(ServiceId, z.partialRecord(Purpose, z.string().trim()));
const Custom = z.object({ baseURL: z.string().trim(), model: z.string().trim() });
/** 正文的字号和行距 */
export const Editor = z.object({ size: z.number().int().min(15).max(28), leading: z.number().min(1.4).max(2.8) });
export const Settings = z.looseObject({
  /** 书放在哪里。没有就是默认的位置 */
  books: z.string().nullable().default(null),
  service: ServiceId.default("claude"),
  /** 自己填的服务商 */
  custom: Custom.default({ baseURL: "", model: "" }),
  /** 作者改过的模型。没改的用默认的 */
  models: Models.default({}),
  editor: Editor.default({ size: 19, leading: 2 }),
});
export type Settings = z.infer<typeof Settings>;
export const SettingsChange = z.object({ service: ServiceId, custom: Custom, models: Models, editor: Editor }).partial();
type SettingsChange = z.infer<typeof SettingsChange>;

/** 每个密钥记着是给哪个地址用的，换了地址就不能再用，免得发给别家 */
const Keys = z.partialRecord(ServiceId, z.object({ key: z.string(), host: z.string() }));
export type SavedKeys = z.infer<typeof Keys>;

/** 各系统放用户配置的地方 */
export function configFolder(env: NodeJS.ProcessEnv): string {
  if (env.TRIAL_PLAYGROUND_CONFIG) return env.TRIAL_PLAYGROUND_CONFIG;
  const base =
    process.platform === "win32"
      ? env.APPDATA || join(homedir(), "AppData/Roaming")
      : process.platform === "darwin"
        ? join(homedir(), "Library/Application Support")
        : env.XDG_CONFIG_HOME || join(homedir(), ".config");
  return join(base, "trial-playground");
}

/** 去掉别人的权限，只留自己的 */
function keepPrivate(path: string): void {
  if (process.platform !== "win32") return fs.chmodSync(path, 0o600);
  const run = (name: string, args: string[]) =>
    execFileSync(join(process.env.SystemRoot ?? "C:\\Windows", "System32", name), args, { encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
  const [sid] = run("whoami.exe", ["/user", "/fo", "csv", "/nh"]).match(/S-1-[\d-]+/)!;
  run("icacls.exe", [path, "/inheritance:r", "/grant:r", `*${sid}:F`]);
}
/** 先把权限收紧，再写内容 */
function writePrivate(path: string, content: string): void {
  const temporary = `${path}.${process.pid}.tmp`;
  try {
    fs.rmSync(temporary, { force: true });
    fs.writeFileSync(temporary, "", { mode: 0o600 });
    keepPrivate(temporary);
    fs.writeFileSync(temporary, content);
    fs.renameSync(temporary, path);
  } catch (cause) {
    fs.rmSync(temporary, { force: true });
    throw new UsageError("没能把密钥存成只有你能读的文件，所以没有保存。可以改用环境变量，方法见 README。", { cause });
  }
}

export function openSettings(folder: string) {
  const [file, keyFile] = [join(folder, "settings.json"), join(folder, "keys.json")];
  const read = (): Settings => {
    if (!fs.existsSync(file)) return Settings.parse({});
    try {
      return Settings.parse(JSON.parse(fs.readFileSync(file, "utf8")));
    } catch (cause) {
      throw new UsageError(`设置文件读不出来：${file}。书和密钥都没有动。把这个文件删掉，就会回到默认设置，再重新选书的存放位置。`, { cause });
    }
  };
  /** 读不出来就当没有，重新填一次就好 */
  const keys = (): SavedKeys => {
    try {
      return Keys.parse(JSON.parse(fs.readFileSync(keyFile, "utf8")));
    } catch {
      return {};
    }
  };
  return {
    folder,
    read,
    keys,
    change(change: SettingsChange & { books?: string }): void {
      writeFile(file, JSON.stringify({ ...read(), ...change }, null, 1));
    },
    /** 存一个密钥，key 为空就是删掉。host 是它要发去的地址 */
    saveKey(service: ServiceId, key: string | null, host = ""): void {
      const { [service]: _, ...others } = keys();
      if (key === null) {
        if (_) writePrivate(keyFile, JSON.stringify(others));
        return;
      }
      const text = key.trim();
      if (!/^[\x21-\x7e]{1,1000}$/.test(text)) throw new UsageError("这不像一个密钥。密钥是一串英文字母、数字和符号，中间没有空格，请重新复制一次。");
      fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
      writePrivate(keyFile, JSON.stringify({ ...others, [service]: { key: text, host } }));
    },
  };
}
export type SettingsFile = ReturnType<typeof openSettings>;
