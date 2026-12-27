import { z } from "zod";
import { complete, type Provider } from "./complete.ts";

const Pong = z.object({ ok: z.boolean() });

/** 试一试密钥和模型能不能用。只发一句固定的话，不发稿子 */
export const ping = (provider: Provider) =>
  complete(provider, { task: "ping", system: "这是一次连接测试。", user: '请回答 {"ok":true}。', schema: Pong, example: { ok: true } }, Pong);
