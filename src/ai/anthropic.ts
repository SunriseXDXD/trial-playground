import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { AiError, type Provider } from "./complete.ts";

function explain(error: unknown, { apiKey }: Anthropic, keyPlace: string): AiError {
  const as = (message: string) => new AiError(message, { cause: error });
  if (error instanceof Anthropic.CredentialsError || error instanceof Anthropic.AuthenticationError)
    return as(`没有可用的 Claude 登录或密钥，${keyPlace}`);
  if (error instanceof Anthropic.NotFoundError) return as("这个模型不存在，或者你的账号用不了它");
  if (error instanceof Anthropic.RateLimitError) return as("调用太频繁或额度用完了，稍等一会儿再试");
  if (error instanceof Anthropic.APIConnectionError) return as("连不上 AI 服务商，请检查网络");
  if (error instanceof Anthropic.APIError) {
    const message = apiKey ? error.message.replaceAll(apiKey, "（密钥）") : error.message;
    return as(`AI 服务商返回错误 ${error.status ?? ""}：${message}`);
  }
  throw error;
}

type Settings = {
  model: string;
  /** 不给的话，SDK 会从环境变量或 `ant auth login` 的登录信息里找密钥 */
  client?: Anthropic;
  /** 密钥不对时，告诉作者怎么办 */
  keyPlace?: string;
};

export function anthropicProvider({ model, client = new Anthropic(), keyPlace = "设置方法见 README" }: Settings): Provider {
  // 小说里的犯罪、暴力情节可能被安全检查误拦；被拦时由 Anthropic 换自家另一个模型回答。Haiku 没有这项功能
  const retry = model.startsWith("claude-haiku") ? {} : { betas: ["server-side-fallback-2026-07-01" as const], fallbacks: "default" as const };
  return {
    destination: `Anthropic（${new URL(client.baseURL).host}）`,
    async send({ system, user, schema, signal }) {
      const { type, schema: jsonSchema } = zodOutputFormat(schema);
      const message = await client.beta.messages
        .stream(
          {
            model,
            max_tokens: 32_000,
            system,
            messages: [{ role: "user", content: user }],
            output_config: { effort: "high", format: { type, schema: jsonSchema } },
            ...retry,
          },
          { signal },
        )
        .finalMessage()
        .catch((error: unknown) => {
          throw explain(error, client, keyPlace);
        });

      if (message.stop_reason === "refusal") throw new AiError("AI 拒绝回答这段稿子");
      return {
        text: message.content.findLast((block) => block.type === "text")?.text ?? "",
        model: message.model,
        inputTokens: message.usage.input_tokens,
        outputTokens: message.usage.output_tokens,
      };
    },
  };
}
