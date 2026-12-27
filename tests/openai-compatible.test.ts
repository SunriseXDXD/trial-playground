import { describe, expect, test, vi } from "vitest";
import { openaiCompatibleProvider } from "../src/ai/openai-compatible.ts";
import { GapQuestions } from "../src/schema.ts";

const request = { task: "gaps", system: "系统提示", user: "稿子", schema: GapQuestions, example: { items: [{ question: "例子？" }] } };
const settings = { label: "DeepSeek", baseURL: "https://api.deepseek.com", apiKey: "test-key", keyPlace: "环境变量 DEEPSEEK_API_KEY", model: "deepseek-v4-pro" };

/** 不联网：用真实的 SDK，只把最底层的网络请求换成写好的回应 */
function replying(respond: () => Response) {
  const sent: { url: string; body: any; headers: Headers }[] = [];
  const provider = openaiCompatibleProvider({
    ...settings,
    maxRetries: 0,
    fetch: async (url, init) => {
      sent.push({ url: String(url), body: JSON.parse(String(init?.body)), headers: new Headers(init?.headers) });
      return respond();
    },
  });
  return { provider, sent };
}

function streamed(deltas: object[], finish = "stop") {
  const chunk = (choices: object[], usage: object | null = null) =>
    `data: ${JSON.stringify({ id: "1", object: "chat.completion.chunk", created: 1, model: "deepseek-v4-pro", choices, usage })}\n\n`;
  const body = [
    ...deltas.map((delta) => chunk([{ index: 0, delta, finish_reason: null }])),
    chunk([{ index: 0, delta: {}, finish_reason: finish }]),
    chunk([], { prompt_tokens: 120, completion_tokens: 45, total_tokens: 165 }),
    "data: [DONE]\n\n",
  ].join("");
  return () => new Response(body, { headers: { "content-type": "text/event-stream" } });
}

const failing = (status: number) => () => Response.json({ error: { message: "原始报错 test-key", type: "x" } }, { status });

describe("兼容 OpenAI 接口的服务商", () => {
  test("拼好分段收到的文字，思考过程不混进回答", async () => {
    const { provider } = replying(streamed([{ role: "assistant", content: null, reasoning_content: "想一想" }, { content: '{"items"' }, { content: ":[]}" }]));
    expect(await provider.send(request)).toEqual({ text: '{"items":[]}', model: "deepseek-v4-pro", inputTokens: 120, outputTokens: 45 });
  });

  test("作者点了停下，就断开连接", async () => {
    const stop = new AbortController();
    let link: AbortSignal | null | undefined;
    const hanging = (_: unknown, init?: RequestInit) => {
      link = init?.signal;
      setTimeout(() => stop.abort());
      return new Promise<Response>((_, fail) => link?.addEventListener("abort", () => fail(link!.reason), { once: true }));
    };
    await expect(openaiCompatibleProvider({ ...settings, maxRetries: 0, fetch: hanging }).send({ ...request, signal: stop.signal })).rejects.toThrow();
    expect(link!.aborted).toBe(true);
  });

  test("发到指定的地址和模型，要求返回 JSON，并在提示词里写明格式和例子", async () => {
    const { provider, sent } = replying(streamed([{ content: "{}" }]));
    await provider.send(request);
    const { url, body, headers } = sent[0]!;
    expect(url).toBe("https://api.deepseek.com/chat/completions");
    expect(headers.get("authorization")).toBe("Bearer test-key");
    expect(body).toMatchObject({ model: "deepseek-v4-pro", response_format: { type: "json_object" }, stream: true });
    expect(body.messages[0].role).toBe("system");
    expect(body.messages[0].content).toMatch(/^系统提示[\s\S]*JSON/);
    expect(body.messages[0].content).toContain('"too_easy"');
    expect(body.messages[0].content).toContain('{"items":[{"question":"例子？"}]}');
    expect(body.messages[1]).toEqual({ role: "user", content: "稿子" });
  });

  test("电脑上为 OpenAI 设置的密钥、组织和自定义请求头，不带给这家服务商", async () => {
    vi.stubEnv("OPENAI_ORG_ID", "org-private");
    vi.stubEnv("OPENAI_PROJECT_ID", "proj-private");
    vi.stubEnv("OPENAI_API_KEY", "sk-private");
    vi.stubEnv("OPENAI_ADMIN_KEY", "admin-private");
    vi.stubEnv("OPENAI_CUSTOM_HEADERS", "X-Gateway-Token: token-private");
    const { provider, sent } = replying(streamed([{ content: "{}" }]));
    await provider.send(request);
    vi.unstubAllEnvs();
    expect(Object.fromEntries(sent[0]!.headers)).toEqual({
      accept: "text/event-stream",
      authorization: "Bearer test-key",
      "content-type": "application/json",
    });
  });

  test("回答外面包了一层 ```json 也能读", async () => {
    const { provider } = replying(streamed([{ content: '```json\n{"items":[]}\n```\n' }]));
    expect((await provider.send(request)).text).toBe('{"items":[]}');
  });

  test("内容被拦下时说清楚，不当成好回答", async () => {
    const { provider } = replying(streamed([{ content: '{"items":[' }], "content_filter"));
    await expect(provider.send(request)).rejects.toThrow(/拒绝/);
  });

  test.each([
    [400, /400.*原始报错/],
    [401, /DEEPSEEK_API_KEY/],
    [402, /余额/],
    [404, /deepseek-v4-pro/],
    [429, /稍等/],
    [503, /503/],
  ])("接口报 %i 时给出看得懂的说明，不带出密钥", async (status, message) => {
    const { provider } = replying(failing(status));
    const error = await provider.send(request).catch((e: Error) => e);
    expect((error as Error).message).toMatch(message);
    expect((error as Error).message).not.toContain("test-key");
  });

  test("断网时说明连不上", async () => {
    const { provider } = replying(() => {
      throw new TypeError("fetch failed");
    });
    await expect(provider.send(request)).rejects.toThrow(/连不上/);
  });
});
