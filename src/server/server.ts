import { fileURLToPath } from "node:url";
import fastifyStatic from "@fastify/static";
import Fastify from "fastify";
import { z } from "zod";
import { AiError, type Provider } from "../ai/complete.ts";
import { mockProvider } from "../ai/mock.ts";
import { chooseService, listServices, type ServiceOptions } from "../ai/services.ts";
import { UsageError } from "../errors.ts";
import { formatDropped, runProbe } from "../probe/probe.ts";

const PAGE = fileURLToPath(new URL("../../dist/", import.meta.url));
const LOCAL_HOSTS = ["127.0.0.1", "localhost"];

const ServiceChoice = z.object({
  service: z.string().optional(),
  model: z.string().trim().min(1).optional(),
  baseURL: z.string().trim().min(1).optional(),
});
const FindQuestions = z.object({
  /** 从开头到当前章，最后一章是当前章 */
  chapters: z.array(z.object({ id: z.string().min(1), title: z.string(), text: z.string() })).min(1),
  asked: z.array(z.string()),
  service: ServiceChoice,
  /** 作者同意把稿子发到哪里。和实际要发的地方不一样，就不发送 */
  agreedTo: z.string(),
});

type Choose = (options: ServiceOptions) => { provider: Provider; model: string };
type Settings = { env?: NodeJS.ProcessEnv; choose?: Choose };

/** 只给这台电脑上的页面用的服务。不写日志，稿子不落盘。 */
export function buildServer({ env = process.env, choose = (options) => chooseService(options, env) }: Settings = {}) {
  const server = Fastify({ bodyLimit: 20 * 1024 * 1024 });
  const pick: Choose = (options) =>
    options.service === "demo" ? { provider: mockProvider(), model: "演示数据" } : choose(options);

  server.addHook("onRequest", async (request, reply) => {
    // 页面自己也不能连接任何其他服务器
    reply.headers({
      "content-security-policy":
        "default-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
    });
    // 别的网页可以偷偷向本机发请求，或把自己的域名指到本机，所以 Host 和 Origin 都要核对
    const { host = "", origin } = request.headers;
    const local = LOCAL_HOSTS.includes(host.replace(/:\d+$/, ""));
    if (!local || (origin !== undefined && origin !== `http://${host}`))
      return reply.code(403).send({ message: "只接受这个工具自己的页面发来的请求。" });
  });

  server.setErrorHandler((error, _request, reply) => {
    if (error instanceof AiError) return reply.code(502).send({ message: `这次没成功，稿子没有受影响。原因：${error.message}。` });
    if (error instanceof UsageError || error instanceof RangeError) return reply.code(400).send({ message: error.message });
    const status = error instanceof z.ZodError ? 400 : ((error as { statusCode?: number }).statusCode ?? 500);
    if (status < 500) return reply.code(status).send({ message: "页面发来的内容不对。请刷新页面再试。" });
    console.error(error);
    return reply.code(500).send({ message: "工具内部出错了，稿子没有受影响。详细原因在命令窗口里。" });
  });

  server.get("/api/services", async () => ({ services: listServices(env) }));

  server.post("/api/services/check", async (request) => {
    const { provider, model } = pick(ServiceChoice.parse(request.body));
    return { destination: provider.destination, model };
  });

  server.post("/api/questions", async (request, reply) => {
    const { chapters, asked, service, agreedTo } = FindQuestions.parse(request.body);
    const { provider } = pick(service);
    if (agreedTo !== provider.destination)
      return reply.code(409).send({ message: `还没有同意把稿子发给 ${provider.destination}，什么都没有发送。` });

    const { questions, dropped, replies } = await runProbe(chapters, provider, asked);
    const sum = (key: "inputTokens" | "outputTokens") => replies.reduce((total, r) => total + r[key], 0);
    return {
      questions,
      droppedNote: dropped.length > 0 ? `另有 ${dropped.length} 个候选没通过检查，已丢弃：${formatDropped(dropped)}。` : "",
      model: replies.at(-1)!.model,
      calls: replies.length,
      tokens: sum("inputTokens") + sum("outputTokens"),
    };
  });

  server.register(fastifyStatic, { root: PAGE });
  return server;
}
