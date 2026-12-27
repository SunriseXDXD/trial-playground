import OpenAI from "openai";
import { z } from "zod";
import { AiError, type AiRequest, type Provider } from "./complete.ts";

export type CompatibleSettings = {
  /** 服务商的名字，给使用者看 */
  label: string;
  baseURL: string;
  apiKey: string;
  /** 密钥填在哪里，报错时用来提示 */
  keyPlace: string;
  model: string;
} & Pick<ConstructorParameters<typeof OpenAI>[0] & object, "fetch" | "maxRetries">;

function explain(error: unknown, { label, apiKey, keyPlace, model }: CompatibleSettings): AiError {
  const as = (message: string) => new AiError(message, { cause: error });
  if (error instanceof OpenAI.APIConnectionError) return as(`连不上${label}，请检查网络和地址`);
  if (!(error instanceof OpenAI.APIError)) throw error;
  if (error.status === 401) return as(`${label}不认这个密钥，请检查${keyPlace}`);
  if (error.status === 402) return as(`${label}的账户余额不足`);
  if (error.status === 404) return as(`${label}没有「${model}」这个模型，或者地址不对`);
  if (error.status === 429) return as(`${label}说调用太频繁或额度用完了，稍等一会儿再试`);
  // 有的服务商会把收到的密钥原样写在报错里
  return as(`${label}返回错误 ${error.status ?? ""}：${error.message.replaceAll(apiKey, "（密钥）")}`);
}

/** 这类接口只保证返回 JSON，不保证符合格式，所以在提示词里写明格式并给出例子 */
const describeFormat = ({ schema, example }: AiRequest) =>
  `输出一个 JSON 对象，必须符合这个 JSON Schema：\n${JSON.stringify(z.toJSONSchema(schema))}\n\n例子（只说明格式，不要照抄内容）：\n${JSON.stringify(example)}`;

const withoutFence = (text: string) => text.trim().replace(/^```(?:json)?\s*|\s*```$/g, "");

/** DeepSeek、通义千问、Kimi、本机的 Ollama 等兼容 OpenAI Chat Completions 接口的服务商 */
export function openaiCompatibleProvider(settings: CompatibleSettings): Provider {
  const { label, baseURL, apiKey, model, fetch = globalThis.fetch, maxRetries } = settings;
  // SDK 会自动带上电脑里为 OpenAI 设置的组织信息和自定义请求头，里面可能有别处的凭据，不能发给这家服务商。
  // 所以请求头只留必需的这几项，其余一律不发。
  const headers = { authorization: `Bearer ${apiKey}`, "content-type": "application/json", accept: "text/event-stream" };
  const client = new OpenAI({ baseURL, apiKey, maxRetries, fetch: (url, init) => fetch(url, { ...init, headers }) });

  return {
    destination: `${label}（${new URL(baseURL).host}）`,
    async send(request) {
      const reply = { text: "", model, inputTokens: 0, outputTokens: 0 };
      try {
        // 边生成边接收：思考时间长的模型，一次性等结果容易超时
        const chunks = await client.chat.completions.create(
          {
            model,
            messages: [
              { role: "system", content: `${request.system}\n\n${describeFormat(request)}` },
              { role: "user", content: request.user },
            ],
            response_format: { type: "json_object" },
            stream: true,
            stream_options: { include_usage: true },
          },
          { signal: request.signal },
        );
        for await (const chunk of chunks) {
          const choice = chunk.choices?.[0];
          reply.text += choice?.delta?.content ?? "";
          reply.model = chunk.model || reply.model;
          reply.inputTokens = chunk.usage?.prompt_tokens ?? reply.inputTokens;
          reply.outputTokens = chunk.usage?.completion_tokens ?? reply.outputTokens;
          if (choice?.finish_reason === "content_filter") throw new AiError(`${label}拒绝回答这段稿子`);
        }
      } catch (error) {
        throw error instanceof AiError ? error : explain(error, settings);
      }
      return { ...reply, text: withoutFence(reply.text) };
    },
  };
}
