import Anthropic from "@anthropic-ai/sdk";
import { describe, expect, test } from "vitest";
import { anthropicProvider } from "../src/ai/anthropic.ts";
import { GapQuestions } from "../src/schema.ts";

const request = { task: "gaps", system: "系统提示", user: "稿子", schema: GapQuestions, example: {} };

/** 不联网：用真实的 SDK，只把最底层的网络请求换成写好的回应 */
function clientReplying(respond: () => Response) {
  const sent: { url: string; body: any; headers: Headers }[] = [];
  const client = new Anthropic({
    apiKey: "test-key",
    baseURL: "https://api.anthropic.com",
    maxRetries: 0,
    fetch: async (url, init) => {
      sent.push({ url: String(url), body: JSON.parse(String(init?.body)), headers: new Headers(init?.headers) });
      return respond();
    },
  });
  return { client, sent };
}

function streamed(text: string, stopReason = "end_turn", model = "claude-opus-5-6") {
  const events = [
    { type: "message_start", message: { id: "msg_1", type: "message", role: "assistant", model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 120, output_tokens: 0 } } },
    { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
    { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } },
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason: stopReason, stop_sequence: null }, usage: { output_tokens: 45 } },
    { type: "message_stop" },
  ];
  const body = events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join("");
  return () => new Response(body, { headers: { "content-type": "text/event-stream" } });
}

const failing = (status: number, type: string) => () =>
  Response.json({ type: "error", error: { type, message: "x" } }, { status });

describe("Claude 服务商", () => {
  test("把提示词、模型和格式要求发出去，拿回文字和用量", async () => {
    const { client, sent } = clientReplying(streamed('{"items":[]}'));
    const reply = await anthropicProvider({ model: "claude-opus-5-6", client }).send(request);

    expect(reply).toEqual({ text: '{"items":[]}', model: "claude-opus-5-6", inputTokens: 120, outputTokens: 45 });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.url).toContain("https://api.anthropic.com/v1/messages");
    expect(sent[0]!.body).toMatchObject({
      model: "claude-opus-5-6",
      system: "系统提示",
      messages: [{ role: "user", content: "稿子" }],
      output_config: { format: { type: "json_schema" } },
    });
  });

  test("作者点了停下，就断开连接", async () => {
    const stop = new AbortController();
    let link: AbortSignal | null | undefined;
    const hanging = (_: unknown, init?: RequestInit) => {
      link = init?.signal;
      setTimeout(() => stop.abort());
      return new Promise<Response>((_, fail) => link?.addEventListener("abort", () => fail(link!.reason), { once: true }));
    };
    await expect(anthropicProvider({ model: "claude-opus-5-6", client: new Anthropic({ apiKey: "test-key", maxRetries: 0, fetch: hanging }) }).send({ ...request, signal: stop.signal })).rejects.toThrow();
    expect(link!.aborted).toBe(true);
  });

  test("格式要求里没有接口不接受的数组长度限制", async () => {
    const { client, sent } = clientReplying(streamed('{"items":[]}'));
    await anthropicProvider({ model: "claude-opus-5-6", client }).send(request);
    const schema = JSON.stringify(sent[0]!.body.output_config.format.schema);
    expect(schema).toContain("\"quotes\"");
    expect(schema).not.toMatch(/"(maxItems|\$schema|oneOf)":/);
  });

  test("说明稿子会发到哪里，用的是真正的地址", () => {
    const { client } = clientReplying(streamed("{}"));
    expect(anthropicProvider({ model: "m", client }).destination).toBe("Anthropic（api.anthropic.com）");
    const proxied = new Anthropic({ apiKey: "k", baseURL: "https://proxy.example.com/v1" });
    expect(anthropicProvider({ model: "m", client: proxied }).destination).toContain("proxy.example.com");
  });

  test("拒绝回答时说清楚，不当成好回答", async () => {
    const { client } = clientReplying(streamed('{"items":[', "refusal"));
    await expect(anthropicProvider({ model: "m", client }).send(request)).rejects.toThrow(/拒绝/);
  });

  test("没按格式写完时交回原文，由上一层重试", async () => {
    const { client } = clientReplying(streamed('{"items":[', "schema_enforcement_failed"));
    const reply = await anthropicProvider({ model: "m", client }).send(request);
    expect(reply.text).toBe('{"items":[');
  });

  test.each([
    [401, "authentication_error", /密钥/],
    [404, "not_found_error", /模型/],
    [429, "rate_limit_error", /稍等/],
    [500, "api_error", /500/],
  ])("接口报 %i 时给出看得懂的说明", async (status, type, message) => {
    const { client } = clientReplying(failing(status, type));
    await expect(anthropicProvider({ model: "m", client }).send(request)).rejects.toThrow(message);
  });

  test("断网时说明连不上", async () => {
    const { client } = clientReplying(() => {
      throw new TypeError("fetch failed");
    });
    await expect(anthropicProvider({ model: "m", client }).send(request)).rejects.toThrow(/连不上/);
  });
});

test("Haiku 没有自动换模型的功能，不带那一项，否则接口会拒绝", async () => {
  const { client, sent } = clientReplying(streamed("{}"));
  await anthropicProvider({ model: "claude-haiku-5-5", client }).send(request);
  await anthropicProvider({ model: "claude-opus-5-6", client }).send(request);
  expect(sent.map(({ body }) => "fallbacks" in body)).toEqual([false, true]);
});
