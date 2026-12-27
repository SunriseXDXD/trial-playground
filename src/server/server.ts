import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import fastifyStatic from "@fastify/static";
import Fastify, { type FastifyReply } from "fastify";
import { z } from "zod";
import { AiError, type Provider } from "../ai/complete.ts";
import { ping } from "../ai/ping.ts";
import { chooseService, hostOf, listServices, parseAddress, type ServiceInfo } from "../ai/services.ts";
import { openLibrary } from "../book.ts";
import { MAX_STYLE_CHARS } from "../config.ts";
import { NotYetError, UsageError } from "../errors.ts";
import { formatDropped } from "../probe/probe.ts";
import { configFolder, openSettings, Purpose, ServiceId, type Settings, SettingsChange } from "../settings.ts";
import { Change } from "../story.ts";
import { Basis, PushKind, Reading } from "../tree.ts";

const PAGE = fileURLToPath(new URL("../../dist/", import.meta.url));
const LOCAL_HOSTS = ["127.0.0.1", "localhost"];

/** 作者还没同意发给这一家 */
class NotAgreed extends Error {}

// 编号会用作文件名，标题占一行，所以都限定写法
const ChapterBody = z.object({ id: z.string().regex(/^c\d+$/), title: z.string().regex(/^.*$/), text: z.string() });
const Chapters = z.array(ChapterBody).min(1);
const OnBranch = z.object({ branch: z.string() });
const Save = OnBranch.extend({ chapters: z.array(ChapterBody.extend({ was: z.string() })), archive: z.enum(["auto", "manual"]).optional() });
const Arrange = z.discriminatedUnion("action", [
  OnBranch.extend({ action: z.literal("add"), after: z.string() }),
  OnBranch.extend({ action: z.enum(["up", "down", "join", "remove"]), chapterId: z.string() }),
  OnBranch.extend({ action: z.literal("split"), chapterId: z.string(), at: z.number().int() }),
]);
const Fork = OnBranch.extend({ title: z.string(), chapterId: z.string(), questionId: z.string().optional(), hint: z.string().optional(), ideaId: z.string().optional() });
/** 决定一条枝的去留：理由和依据都要写 */
const Decide = OnBranch.extend({ basis: Basis, reason: z.string(), readingIds: z.array(z.string()).optional() });
const MakeCard = OnBranch.extend({ chapterIds: z.array(z.string()) });
const Record = OnBranch.extend({
  ...{ cardId: z.string().optional(), readingId: z.string().optional() },
  ...{ reader: z.string(), stoppedAt: z.string(), heroWants: z.string(), words: z.string(), wantsMore: Reading.shape.wantsMore },
});
const Adopt = Decide.extend({
  stamp: z.string(),
  choices: z.record(
    z.string(),
    z.discriminatedUnion("use", [z.object({ use: z.literal("parent") }), z.object({ use: z.literal("branch") }), z.object({ use: z.literal("own"), text: z.string() })]),
  ),
});
/** 作者同意把稿子发到哪里。和现在的设置不一样，就不发送 */
const WithAi = z.object({ agreedTo: z.string() });
const Ask = WithAi.extend({ branch: z.string(), chapterId: z.string() });
const Own = OnBranch.extend({ chapterId: z.string(), question: z.string() });
const OnQuestion = z.object({ questionId: z.string() });
const OnCommission = z.object({ commissionId: z.string() });
const WithChapter = WithAi.extend({ chapterId: z.string() });
const OpenBook = z.object({ name: z.string(), chapters: Chapters, mode: z.enum(["look", "ask", "update", "copy"]).optional() });
const SettleEdit = z.object({ editId: z.string() }).and(
  z.discriminatedUnion("action", [
    z.object({ action: z.literal("adopt"), text: z.string().max(10_000) }),
    z.object({ action: z.literal("keep") }),
    z.object({ action: z.literal("undo") }),
  ]),
);

const Export = OnBranch.partial().extend({ format: z.enum(["txt", "docx"]).default("txt") });
const WORD_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/** 让浏览器存成一个文件 */
const download = (reply: FastifyReply, name: string, type: string, content: string | Buffer) =>
  reply.type(type).header("content-disposition", `attachment; filename*=UTF-8''${encodeURIComponent(name)}`).send(content);

/** 设置页看到的样子。没有密钥，只说每家有没有 */
export type SettingsView = Pick<Settings, "service" | "custom" | "editor" | "aiWrites" | "style"> & {
  /** 作者改过的模型 */
  models: Settings["models"];
  services: ServiceInfo[];
  /** 书放在哪里。fixed：由环境变量指定，设置里改不了 */
  books: { folder: string; fixed: boolean };
};
/** 测试连接的结果，每个用到的模型一条。problem 为空就是能用 */
export type TestResult = { destination: string; results: { model: string; problem: string | null }[] };

type Options = {
  env?: NodeJS.ProcessEnv;
  /** 按要做的事选服务商和模型。默认照设置来 */
  choose?: (purpose: Purpose) => { provider: Provider; model: string };
  /** 设置和密钥放在哪个文件夹 */
  config?: string;
  /** 书放在哪个文件夹。默认照环境变量和设置来 */
  books?: string;
};

/** 书默认放在用户文件夹下的“试错娱乐场”里。不放“文档”，那里常会自动同步到网盘 */
const DEFAULT_BOOKS = join(homedir(), "试错娱乐场");

/** 只给这台电脑上的页面用的服务。不写日志。 */
export function buildServer({ env = process.env, config = configFolder(env), books, ...options }: Options = {}) {
  const server = Fastify({ bodyLimit: 20 * 1024 * 1024 });
  const settings = openSettings(config);
  const bySettings = (purpose: Purpose) => {
    const { service, custom, models } = settings.read();
    if (service === "custom" && custom.baseURL === "") throw new UsageError("还没有填写服务商的地址和模型名称。请在「设置」里填写。");
    const chosen = service === "custom" ? custom : { service, model: models[service]?.[purpose] || undefined };
    return chooseService(chosen, env, purpose, settings.keys());
  };
  const { choose = bySettings } = options;
  const fixed = env.TRIAL_PLAYGROUND_BOOKS;
  const chosen = settings.read().books;
  const library = openLibrary(books ?? (fixed || chosen || DEFAULT_BOOKS), { settled: !books && !fixed && chosen !== null });
  const present = (): SettingsView => {
    const { service, custom, models, editor, aiWrites, style } = settings.read();
    const services = listServices(env, settings.keys(), custom.baseURL);
    return { service, custom, models, editor, aiWrites, style, services, books: { folder: library.root, fixed: !!fixed } };
  };
  /** 作者同意过，才拿得到能发送稿子的服务商 */
  const agreed = ({ agreedTo }: z.infer<typeof WithAi>, purpose: Purpose): Provider => {
    const { provider } = choose(purpose);
    if (agreedTo !== provider.destination) throw new NotAgreed(`稿子会发给 ${provider.destination}。还没有得到你的同意，没有发送任何内容。`);
    return provider;
  };
  /** 作者允许过 AI 写，才拿得到能写的服务商 */
  const allowed = (ai: z.infer<typeof WithAi>): Provider => {
    if (!settings.read().aiWrites) throw new NotYetError("你还没有允许 AI 写。请在「让 AI 写」里打开。");
    return agreed(ai, "think");
  };

  server.addHook("onRequest", async (request, reply) => {
    // 页面自己也不能连接任何其他服务器
    reply.headers({
      "content-security-policy":
        "default-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
      "cross-origin-resource-policy": "same-origin",
    });
    // 别的网页可以偷偷向本机发请求，或把自己的域名指到本机，所以 Host 和 Origin 都要核对
    const { host = "", origin } = request.headers;
    const local = LOCAL_HOSTS.includes(host.replace(/:\d+$/, ""));
    if (!local || (origin !== undefined && origin !== `http://${host}`))
      return reply.code(403).send({ message: "这个请求不是从工具的页面发来的，没有处理。" });
  });

  server.setErrorHandler((error, _request, reply) => {
    if (error instanceof NotAgreed || error instanceof NotYetError) return reply.code(409).send({ message: error.message });
    if (error instanceof AiError) return reply.code(502).send({ message: `这次没成功，稿子没有受影响。原因：${error.message}。` });
    if (error instanceof UsageError || error instanceof RangeError) return reply.code(400).send({ message: error.message });
    const status = error instanceof z.ZodError ? 400 : ((error as { statusCode?: number }).statusCode ?? 500);
    if (status < 500) return reply.code(status).send({ message: "页面出了点问题。请刷新后再试。" });
    console.error(error);
    return reply.code(500).send({ message: "出错了，稿子没有受影响。详细原因在命令窗口里。" });
  });

  // 只问清楚会发给谁，不发送
  server.post("/api/services/check", async ({ body }) => {
    const { provider, model } = choose(z.object({ purpose: Purpose }).parse(body).purpose);
    return { destination: provider.destination, model };
  });

  server.get("/api/settings", async () => present());
  server.post("/api/settings", async ({ body }) => {
    const change = SettingsChange.parse(body);
    if (change.custom) {
      parseAddress(change.custom.baseURL);
      if (change.custom.model === "") throw new UsageError("请填写模型名称，以服务商的文档为准。");
    }
    if (change.style && change.style.length > MAX_STYLE_CHARS) throw new UsageError(`写作风格最多 ${MAX_STYLE_CHARS} 个字。`);
    settings.change(change);
    return present();
  });
  server.post("/api/settings/key", async ({ body }) => {
    const { service, key } = z.object({ service: ServiceId, key: z.string().nullable() }).parse(body);
    settings.saveKey(service, key, key === null ? "" : hostOf(service, settings.read().custom.baseURL));
    return present();
  });
  server.post("/api/settings/test", async (): Promise<TestResult> => {
    const used = new Map(Purpose.options.map((purpose) => choose(purpose)).map(({ provider, model }) => [model, provider]));
    const results = await Promise.all(
      [...used].map(async ([model, provider]) => {
        const problem = await ping(provider).then(
          () => null,
          (error: unknown) => {
            if (error instanceof AiError) return error.message;
            throw error;
          },
        );
        return { model, problem };
      }),
    );
    return { destination: [...used.values()][0]!.destination, results };
  });
  server.post("/api/settings/books", async ({ body }) => {
    const { folder, bring } = z.object({ folder: z.string(), bring: z.boolean() }).parse(body);
    if (fixed) throw new UsageError("这个位置由环境变量 TRIAL_PLAYGROUND_BOOKS 指定。要更换，请修改这个变量。");
    const before = library.root;
    const brought = await library.relocate(folder, bring, (books) => settings.change({ books }));
    return { before, brought, settings: present() };
  });
  server.get("/api/settings/log", async (_request, reply) =>
    download(reply, `使用记录 ${new Date().toLocaleDateString("sv")}.jsonl`, "application/x-ndjson; charset=utf-8", await library.usage()),
  );

  type Book = { Params: { id: string } };
  server.get("/api/books", async () => ({ folder: library.root, books: await library.list() }));
  server.post("/api/books", async (request) => {
    const { name, chapters, mode } = OpenBook.parse(request.body);
    return library.create(name, chapters, mode);
  });
  server.get<Book>("/api/books/:id", async ({ params }) => library.view(params.id));

  server.post<Book>("/api/books/:id/save", async ({ params, body }) => library.write(params.id, Save.parse(body)));
  server.post<Book>("/api/books/:id/arrange", async ({ params, body }) => {
    const { branch, ...how } = Arrange.parse(body);
    return library.arrange(params.id, branch, how);
  });
  server.post<Book>("/api/books/:id/branches", async ({ params, body }) => library.fork(params.id, Fork.parse(body)));
  server.post<Book>("/api/books/:id/branches/open", async ({ params, body }) => library.open(params.id, OnBranch.parse(body).branch));

  server.get<Book>("/api/books/:id/branches/compare", async ({ params, query }) => library.compare(params.id, OnBranch.parse(query).branch));
  server.post<Book>("/api/books/:id/branches/adopt", async ({ params, body }) => library.adopt(params.id, Adopt.parse(body)));
  server.post<Book>("/api/books/:id/branches/park", async ({ params, body }) => {
    const { branch, ...why } = Decide.parse(body);
    return library.park(params.id, branch, why);
  });
  server.post<Book>("/api/books/:id/branches/wither", async ({ params, body }) => {
    const { branch, ...why } = Decide.parse(body);
    return library.wither(params.id, branch, why);
  });
  server.post<Book>("/api/books/:id/branches/unpark", async ({ params, body }) => library.unpark(params.id, OnBranch.parse(body).branch));

  server.get<Book>("/api/books/:id/cards", async ({ params, query }) => library.cardFor(params.id, OnBranch.parse(query).branch));
  server.post<Book>("/api/books/:id/cards", async ({ params, body }) => library.makeCard(params.id, MakeCard.parse(body)));
  server.post<Book>("/api/books/:id/readings", async ({ params, body }) => library.recordReading(params.id, Record.parse(body)));

  server.post<Book>("/api/books/:id/questions/own", async ({ params, body }) => library.ownQuestion(params.id, Own.parse(body)));
  server.post<Book>("/api/books/:id/questions/answer", async ({ params, body }) => {
    const { questionId, answer } = OnQuestion.extend({ answer: z.string() }).parse(body);
    return library.answer(params.id, questionId, answer);
  });
  server.post<Book>("/api/books/:id/questions/skip", async ({ params, body }) => library.skip(params.id, OnQuestion.parse(body).questionId));

  server.post<Book>("/api/books/:id/ideas/skip", async ({ params, body }) => library.skipIdea(params.id, z.object({ ideaId: z.string() }).parse(body).ideaId));

  server.post<Book>("/api/books/:id/commissions/points", async ({ params, body }) => {
    const { commissionId, points } = OnCommission.extend({ points: z.array(z.string()) }).parse(body);
    return library.setPoints(params.id, commissionId, points);
  });
  server.post<Book>("/api/books/:id/commissions/stop", async ({ body }) => {
    library.halt(OnCommission.parse(body).commissionId);
    return {};
  });
  server.post<Book>("/api/books/:id/commissions/use", async ({ params, body }) =>
    library.useDraft(params.id, OnCommission.extend({ branch: z.string(), draftId: z.string() }).parse(body)),
  );
  server.post<Book>("/api/books/:id/commissions/drop", async ({ params, body }) => library.dropCommission(params.id, OnCommission.parse(body).commissionId));

  // 下面十个会调用 AI。前三个是请 AI 写一段，要作者先允许过；没问清楚时，library.draft 不写
  server.post<Book>("/api/books/:id/commissions", async ({ params, body }) => {
    const { agreedTo, ...order } = Ask.extend({ wish: z.string(), length: z.number().int() }).parse(body);
    return library.commission(params.id, order, allowed({ agreedTo }), settings.read().style);
  });
  server.post<Book>("/api/books/:id/commissions/reply", async ({ params, body }) => {
    const { agreedTo, ...replying } = WithAi.extend({ commissionId: z.string(), answers: z.record(z.string(), z.string().nullable()), enough: z.boolean() }).parse(body);
    return library.reply(params.id, replying, allowed({ agreedTo }), settings.read().style);
  });
  server.post<Book>("/api/books/:id/commissions/draft", async ({ params, body }) => {
    const { commissionId, ...ai } = WithAi.extend({ commissionId: z.string() }).parse(body);
    return library.draft(params.id, commissionId, allowed(ai), settings.read().style);
  });
  server.post<Book>("/api/books/:id/questions", async ({ params, body }) => {
    const { branch, chapterId, ...ai } = Ask.parse(body);
    const { view, dropped } = await library.ask(params.id, { branch, chapterId }, agreed(ai, "think"));
    return { view, droppedNote: dropped.length > 0 ? `另有 ${dropped.length} 个问题没通过检查，没有显示：${formatDropped(dropped)}。` : "" };
  });
  // 作者点了就给，不用先答。这是“作者先答，AI 后说”的例外
  server.post<Book>("/api/books/:id/ideas", async ({ params, body }) => {
    const { branch, chapterId, ...ai } = Ask.parse(body);
    return library.inspire(params.id, { branch, chapterId }, agreed(ai, "think"));
  });
  server.post<Book>("/api/books/:id/questions/push", async ({ params, body }) => {
    const { questionId, kind, ...ai } = WithAi.extend({ questionId: z.string(), kind: PushKind }).parse(body);
    return library.push(params.id, questionId, kind, () => agreed(ai, "think"));
  });
  server.post<Book>("/api/books/:id/branches/impact", async ({ params, body }) => {
    const { branch, stamp, chapterId, ...ai } = WithChapter.extend({ branch: z.string(), stamp: z.string() }).parse(body);
    return library.impact(params.id, { branch, stamp, chapterId }, agreed(ai, "check"));
  });
  server.post<Book>("/api/books/:id/read", async ({ params, body }) => {
    const { chapterId, ...ai } = WithChapter.parse(body);
    return library.read(params.id, chapterId, agreed(ai, "read"));
  });
  server.post<Book>("/api/books/:id/merge", async ({ params, body }) => library.merge(params.id, agreed(WithAi.parse(body), "read")));
  server.post<Book>("/api/books/:id/revise", async ({ params, body }) => {
    const { chapterId, ...ai } = WithChapter.parse(body);
    return library.revise(params.id, chapterId, agreed(ai, "think"));
  });

  server.post<Book>("/api/books/:id/corrections", async ({ params, body }) => library.correct(params.id, Change.parse(body)));
  server.post<Book>("/api/books/:id/dismiss", async ({ params, body }) =>
    library.dismiss(params.id, z.object({ correctionId: z.string() }).parse(body).correctionId),
  );
  server.post<Book>("/api/books/:id/edits", async ({ params, body }) => {
    const { editId, ...decision } = SettleEdit.parse(body);
    return library.settleEdit(params.id, editId, decision);
  });
  server.post<Book>("/api/books/:id/edits/all", async ({ params, body }) =>
    library.adoptAll(params.id, z.object({ correctionId: z.string() }).parse(body).correctionId),
  );

  server.get<Book>("/api/books/:id/archives", async ({ params }) => ({ archives: await library.archives(params.id) }));
  server.post<Book>("/api/books/:id/restore", async ({ params, body }) =>
    library.restore(params.id, z.object({ archiveId: z.string() }).parse(body).archiveId),
  );
  server.get<Book>("/api/books/:id/export", async ({ params, query }, reply) => {
    const { branch, format } = Export.parse(query);
    if (format === "docx") {
      const { name, file } = await library.exportWord(params.id, branch);
      return download(reply, name, WORD_TYPE, Buffer.from(file));
    }
    const { name, text } = await library.exportText(params.id, branch);
    return download(reply, name, "text/plain; charset=utf-8", text);
  });

  server.register(fastifyStatic, { root: PAGE });
  return server;
}
