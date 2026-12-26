import { describe, expect, test } from "vitest";
import { chooseService } from "../src/ai/services.ts";

const keys = { DEEPSEEK_API_KEY: "a", DASHSCOPE_API_KEY: "b", AI_API_KEY: "c", ANTHROPIC_API_KEY: "d" };

describe("选择 AI 服务商", () => {
  test("什么都不选时用 Claude", () => {
    const { model, provider } = chooseService({}, keys);
    expect(model).toBe("claude-opus-5-6");
    expect(provider.destination).toContain("Anthropic");
  });

  test.each([
    ["deepseek", "deepseek-v4-pro", "DeepSeek（api.deepseek.com）"],
    ["qwen", "qwen4-max", "通义千问（dashscope.aliyuncs.com）"],
  ])("--service %s", (service, model, destination) => {
    const chosen = chooseService({ service }, keys);
    expect(chosen.model).toBe(model);
    expect(chosen.provider.destination).toBe(destination);
  });

  test("可以换模型，也可以换成自己专属的地址", () => {
    const chosen = chooseService({ service: "qwen", model: "qwen3.7-plus", baseURL: "https://ws1.cn-beijing.maas.aliyuncs.com/compatible-mode/v1" }, keys);
    expect(chosen.model).toBe("qwen3.7-plus");
    expect(chosen.provider.destination).toBe("通义千问（ws1.cn-beijing.maas.aliyuncs.com）");
  });

  test("其他服务商：填地址和模型名", () => {
    const chosen = chooseService({ baseURL: "https://api.moonshot.cn/v1", model: "某个模型" }, keys);
    expect(chosen.provider.destination).toBe("自选服务商（api.moonshot.cn）");
  });

  test("本机运行的模型不需要密钥", () => {
    const chosen = chooseService({ baseURL: "http://localhost:11434/v1", model: "某个模型" }, {});
    expect(chosen.provider.destination).toBe("这台电脑（localhost:11434）");
  });

  test.each([
    [{ service: "deepseek" }, /DEEPSEEK_API_KEY/],
    [{ service: "qwen" }, /DASHSCOPE_API_KEY/],
    [{ baseURL: "https://api.moonshot.cn/v1", model: "m" }, /AI_API_KEY/],
  ])("没有密钥时，说明要设置哪一个：%o", (options, message) => {
    expect(() => chooseService(options, {})).toThrow(message);
  });

  test.each([
    [{ service: "deepseak" }, /deepseek/],
    [{ service: "toString" }, /deepseek/],
    [{ baseURL: "https://api.moonshot.cn/v1" }, /--model/],
    [{ baseURL: "不是地址", model: "m" }, /地址/],
    [{ baseURL: "http://api.example.com/v1", model: "m" }, /https/],
    [{ baseURL: "http://localhost.example.com/v1", model: "m" }, /https/],
    [{ service: "claude", baseURL: "https://x.example.com" }, /--base-url/],
  ])("写错时说明怎么改：%o", (options, message) => {
    expect(() => chooseService(options, keys)).toThrow(message);
  });
});
