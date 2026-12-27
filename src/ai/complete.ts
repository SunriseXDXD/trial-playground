import { z } from "zod";

export type AiRequest = {
  /** 任务名。mock 用它决定返回哪份固定数据 */
  task: string;
  system: string;
  user: string;
  /** 要求 AI 遵守的输出格式 */
  schema: z.ZodType;
  /** 符合格式的例子，给不能严格限定格式的服务商用 */
  example: unknown;
  /** 作者点了「停下」 */
  signal?: AbortSignal;
};
export type AiReply = { text: string; model: string; inputTokens: number; outputTokens: number };

export type Provider = {
  /** 稿子会发到哪里，给作者看 */
  destination: string;
  send(request: AiRequest): Promise<AiReply>;
};

/** 可以直接给作者看的失败说明 */
export class AiError extends Error {}

function check<T>(text: string, answer: z.ZodType<T>): { value: T } | { problem: string } {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { problem: "不是合法的 JSON" };
  }
  const result = answer.safeParse(json);
  return result.success ? { value: result.data } : { problem: z.prettifyError(result.error) };
}

/** 调用 AI 并核对回答的结构。不合格时带上错误信息重试一次，再不合格就放弃。 */
export async function complete<T>(
  provider: Provider,
  request: AiRequest,
  answer: z.ZodType<T>,
): Promise<{ value: T; replies: AiReply[] }> {
  const first = await provider.send(request);
  const firstCheck = check(first.text, answer);
  if ("value" in firstCheck) return { value: firstCheck.value, replies: [first] };

  request.signal?.throwIfAborted();
  const user = `${request.user}\n\n你上一次的输出没有通过检查，请按要求重新输出。问题是：\n${firstCheck.problem}`;
  const second = await provider.send({ ...request, user });
  const secondCheck = check(second.text, answer);
  if ("value" in secondCheck) return { value: secondCheck.value, replies: [first, second] };

  throw new AiError("AI 两次的回答格式都不对");
}
