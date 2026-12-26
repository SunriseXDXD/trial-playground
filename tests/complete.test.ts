import { describe, expect, test } from "vitest";
import { z } from "zod";
import { AiError, complete, type AiRequest, type Provider } from "../src/ai/complete.ts";

const answer = z.object({ n: z.number() });
const request = { task: "test", system: "系统", user: "用户", schema: answer, example: { n: 1 } };

/** 依次给出指定回答的服务商，并记下收到的请求 */
function scripted(...texts: string[]) {
  const received: AiRequest[] = [];
  const provider: Provider = {
    destination: "测试",
    send: async (r) => {
      received.push(r);
      return { text: texts.shift()!, model: "m", inputTokens: 10, outputTokens: 1 };
    },
  };
  return { provider, received };
}

describe("调用 AI", () => {
  test("合格的回答直接返回", async () => {
    const { provider, received } = scripted('{"n":1}');
    const { value, replies } = await complete(provider, request, answer);
    expect(value).toEqual({ n: 1 });
    expect(replies).toHaveLength(1);
    expect(received).toHaveLength(1);
  });

  test.each(["这不是 JSON", '{"n":"一"}', '{"n":1'])("第一次不合格（%s），带上错误信息重试一次", async (bad) => {
    const { provider, received } = scripted(bad, '{"n":2}');
    const { value, replies } = await complete(provider, request, answer);
    expect(value).toEqual({ n: 2 });
    expect(replies).toHaveLength(2);
    expect(received[1]!.user).toMatch(/^用户\n[\s\S]*没有通过检查/);
  });

  test("两次都不合格就停下，不再重试", async () => {
    const { provider, received } = scripted("坏", "还是坏", '{"n":3}');
    await expect(complete(provider, request, answer)).rejects.toThrow(AiError);
    expect(received).toHaveLength(2);
  });

  test("服务商报错时直接停下，不当成格式问题重试", async () => {
    let calls = 0;
    const provider: Provider = {
      destination: "测试",
      send: async () => {
        calls++;
        throw new AiError("连不上");
      },
    };
    await expect(complete(provider, request, answer)).rejects.toThrow("连不上");
    expect(calls).toBe(1);
  });
});
