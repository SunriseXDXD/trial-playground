import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { chooseService, listServices } from "../src/ai/services.ts";
import { configFolder, openSettings } from "../src/settings.ts";

let dir: string;
beforeEach(() => (dir = join(mkdtempSync(join(tmpdir(), "设 置-")), "里面还没有建")));
afterEach(() => rmSync(join(dir, ".."), { recursive: true, force: true }));
const secret = "sk-only-for-this-test";

describe("设置", () => {
  test("第一次用是默认设置，改一项不影响别的，重新打开还在", () => {
    const settings = openSettings(dir);
    expect(settings.read()).toMatchObject({ books: null, service: "claude", editor: { size: 19, leading: 2 } });
    settings.change({ service: "deepseek" });
    settings.change({ editor: { size: 22, leading: 2.4 } });
    settings.change({ models: { claude: { read: "某个模型" } } });
    expect(openSettings(dir).read()).toMatchObject({ service: "deepseek", editor: { size: 22, leading: 2.4 }, models: { claude: { read: "某个模型" } } });
  });

  test("文件坏了要说清楚是哪一个，不能悄悄换回默认的存放位置", () => {
    openSettings(dir).change({ books: "D:/小说" });
    writeFileSync(join(dir, "settings.json"), "{坏了");
    expect(() => openSettings(dir).read()).toThrow(/settings\.json/);
  });

  test("以后的版本多出来的设置，存的时候不丢", () => {
    openSettings(dir).change({ service: "qwen" });
    const path = join(dir, "settings.json");
    writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, "utf8")), 新的一项: 1 }));
    openSettings(dir).change({ service: "claude" });
    expect(JSON.parse(readFileSync(path, "utf8"))).toMatchObject({ 新的一项: 1, service: "claude" });
  });

  test("不放在书的文件夹里，可以用环境变量换地方", () => {
    expect(configFolder({ TRIAL_PLAYGROUND_CONFIG: "X:/别处" })).toBe("X:/别处");
    expect(configFolder({})).not.toContain("试错娱乐场");
  });
});

describe("密钥", () => {
  test("单独一个文件，设置文件里没有；删掉以后就没有了", () => {
    const settings = openSettings(dir);
    settings.saveKey("deepseek", secret, "api.deepseek.com");
    settings.change({ service: "deepseek" });
    expect(readFileSync(join(dir, "settings.json"), "utf8")).not.toContain(secret);
    expect(openSettings(dir).keys()).toEqual({ deepseek: { key: secret, host: "api.deepseek.com" } });
    settings.saveKey("deepseek", null);
    expect(settings.keys()).toEqual({});
    expect(readdirSync(dir).filter((name) => readFileSync(join(dir, name), "utf8").includes(secret))).toEqual([]);
  });

  test("只有自己能读", () => {
    openSettings(dir).saveKey("qwen", secret, "dashscope.aliyuncs.com");
    const path = join(dir, "keys.json");
    if (process.platform === "win32") {
      const lines = execFileSync("icacls", [path], { encoding: "utf8" }).split("\n").filter((line) => /:\(/.test(line));
      expect(lines).toHaveLength(1); // 只剩自己这一条，也没有从上一级继承来的
      expect(lines[0]).not.toContain("(I)");
    } else expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(existsSync(path)).toBe(true);
  });

  test.each(["", "   ", "sk-中文", "sk a", `${"x".repeat(1001)}`])("不像密钥的不存：%j", (key) => {
    expect(() => openSettings(dir).saveKey("qwen", key, "x")).toThrow("密钥");
    expect(existsSync(join(dir, "keys.json"))).toBe(false);
  });
});

describe("用设置里的密钥", () => {
  const saved = { deepseek: { key: secret, host: "api.deepseek.com" }, custom: { key: secret, host: "api.moonshot.cn" } };
  const choose = (options: object, env = {}) => chooseService(options, env, "think", saved);

  test("设置里填的优先于环境变量", () => {
    expect(choose({ service: "deepseek" }).model).toBe("deepseek-v4-pro");
    expect(listServices({ DEEPSEEK_API_KEY: "另一个" }, saved).find((s) => s.id === "deepseek")).toMatchObject({ key: "saved", ready: true });
    expect(listServices({ DASHSCOPE_API_KEY: "x" }, saved).find((s) => s.id === "qwen")).toMatchObject({ key: "env", ready: true });
    expect(JSON.stringify(listServices({}, saved))).not.toContain(secret);
  });

  test("自选服务商的密钥只发给填它时的那个地址，换了地址要重新填", () => {
    expect(choose({ baseURL: "https://api.moonshot.cn/v1", model: "m" }).provider.destination).toContain("moonshot");
    expect(() => choose({ baseURL: "https://api.example.com/v1", model: "m" })).toThrow("密钥");
    expect(() => choose({ service: "deepseek", baseURL: "https://api.example.com/v1" })).toThrow("密钥");
  });
});
