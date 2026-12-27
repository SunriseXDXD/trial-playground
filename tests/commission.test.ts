import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { type AiRequest, complete, type Provider } from "../src/ai/complete.ts";
import { mockProvider } from "../src/ai/mock.ts";
import { appendDraft, draftAnswer, interviewAnswer, pickAsks, tidyDraft } from "../src/commission.ts";
import { MAIN } from "../src/config.ts";
import { NotYetError } from "../src/errors.ts";
import { summarize, type Usage } from "../src/log.ts";
import { chapters, useShelf } from "./helpers.ts";

const REAL = "林岚把那封没有寄信人的信塞进钢琴底板的缝里";
const ask = (text: string, quote = REAL, chapterId = "c1") => ({ text, quote: { chapterId, text: quote } });
const point = (text: string, by: "author" | "ai" = "author") => ({ text, by });

describe("AI 问清楚了没有", () => {
  const first = { round: 1, enough: false, left: false, asked: [] };
  const check = (answer: object, now: Partial<typeof first> & { asked?: string[] } = {}) => interviewAnswer(chapters, { ...first, ...now }).safeParse({ questions: [], points: [], ...answer });

  test("第一轮一定要问，不能直接列要点", () => {
    expect(check({ points: [point("林岚去找信")] }).success).toBe(false);
    expect(check({}).success).toBe(false);
    expect(check({ questions: [ask("信还在不在？")] }).success).toBe(true);
  });

  test("还有问题要问，就不能同时列要点", () => {
    const both = { questions: [ask("信还在不在？")], points: [point("林岚去找信")] };
    expect(check(both, { round: 2 }).success).toBe(false);
    expect(check({ points: both.points }, { round: 2 }).success).toBe(true);
    expect(check({}, { round: 2 }).success).toBe(false);
  });

  test("作者说不用再问，就要列出要点，不能再问", () => {
    expect(check({ questions: [ask("信还在不在？")] }, { round: 3, enough: true }).success).toBe(false);
    expect(check({ points: [point("信不见了", "ai")] }, { round: 3, enough: true, left: true }).success).toBe(true);
  });

  test("作者说过「你来定」，要点里就要标明哪些是 AI 定的", () => {
    expect(check({ points: [point("信不见了")] }, { round: 2, left: true }).success).toBe(false);
    expect(check({ points: [point("信不见了", "ai")] }, { round: 2, left: true }).success).toBe(true);
  });

  test("问题要有出处、是一句问话、没有问过；都不合格就算没问", () => {
    const candidates = [ask("信还在不在？"), ask("这句话是编的吗？", "稿子里没有这句话"), ask("说清楚信在哪里。"), ask("那封信还在不在呢？"), ask("长".repeat(61) + "？")];
    expect(pickAsks(candidates, chapters, ["那封信还在不在？"])).toEqual([]);
    expect(pickAsks(candidates, chapters, []).map((q) => q.text)).toEqual(["信还在不在？"]);
    expect(check({ questions: candidates.slice(1, 3) }).success).toBe(false);
  });
});

describe("AI 写好的草稿", () => {
  test("不能是空的", () => {
    expect(draftAnswer.safeParse({ paragraphs: [] }).success).toBe(false);
    expect(draftAnswer.safeParse({ paragraphs: ["　　", "\n"] }).success).toBe(false);
    expect(draftAnswer.safeParse({ paragraphs: ["她去摸那条缝。"] }).success).toBe(true);
  });

  test("去掉缩进和空行；开头照抄的原文不要", () => {
    const text = "　　第一段写过的话在这里。\n\n　　最后一段写过的话。";
    expect(tidyDraft(["　　最后一段写过的话。", "　　新的一段。\n\n　　又一段。 "], text)).toBe("新的一段。\n又一段。");
  });

  test("接在一章末尾，缩进和空行跟着原来的写法", () => {
    const put = (text: string, before = "") => appendDraft([{ id: "c1", title: "", text: before }, { id: "c2", title: "", text }], "c2", "甲。\n乙。");
    expect(put("　　原来的。\n\n　　第二段。\n")).toBe("　　原来的。\n\n　　第二段。\n\n　　甲。\n\n　　乙。");
    expect(put("原来的。\n第二段。")).toBe("原来的。\n第二段。\n甲。\n乙。");
    // 新的一章还没有字，跟着前一章
    expect(put("　　", "　　前一章。\n　　还是前一章。")).toBe("　　甲。\n　　乙。");
  });
});

describe("让 AI 写", () => {
  const { shelf, write, textOf } = useShelf();
  const book = async () => (await shelf.library.create("潮汐钟", chapters)).id;
  const order = { branch: MAIN, chapterId: "c3", wish: "写她考完试回到家", length: 500 };
  const start = (id: string, more: Partial<typeof order> = {}, provider: Provider = mockProvider()) => shelf.library.commission(id, { ...order, ...more }, provider);
  const latest = (view: Awaited<ReturnType<typeof start>>) => view.commissions.at(-1)!;
  /** 每个问题都答一句 */
  const answerAll = async (id: string, provider: Provider = mockProvider()) => {
    const now = latest(await shelf.library.view(id));
    const answers = Object.fromEntries(now.rounds.at(-1)!.map((q) => [q.id, "信不见了"]));
    return shelf.library.reply(id, { commissionId: now.id, answers, enough: false }, provider);
  };
  const ready = async (id: string, more: Partial<typeof order> = {}) => {
    await start(id, more);
    return latest(await answerAll(id));
  };
  const branchFor = (id: string) => shelf.library.fork(id, { branch: MAIN, title: "信不见了", chapterId: "c3" });
  /** 记下每次发给 AI 的内容 */
  const spy = (answer?: (request: AiRequest) => object | Promise<object>): Provider & { sent: AiRequest[] } => {
    const sent: AiRequest[] = [];
    return {
      ...mockProvider(),
      sent,
      send: async (request) => {
        sent.push(request);
        return answer ? { text: JSON.stringify(await answer(request)), model: "m", inputTokens: 0, outputTokens: 0 } : mockProvider().send(request);
      },
    };
  };

  test("先问，每个问题都有出处；稿子不变", async () => {
    const id = await book();
    const provider = spy();
    const view = await start(id, {}, provider);
    const { status, rounds, points, drafts } = latest(view);
    expect({ status, points, drafts }).toEqual({ status: "asking", points: [], drafts: [] });
    expect(rounds).toHaveLength(1);
    expect(rounds[0]!.length).toBeGreaterThan(0);
    for (const { quote, answer, left } of rounds[0]!) {
      expect(chapters.find((c) => c.id === quote.chapterId)!.text.slice(quote.start, quote.end)).toBe(quote.text);
      expect({ answer, left }).toEqual({ answer: null, left: false });
    }
    expect(provider.sent[0]!.user).toContain("写她考完试回到家");
    expect(view.chapters).toEqual(chapters);
    expect(view.calls).toBe(1);
  });

  test("没问清楚就不能写：还没答的不行，还没有要点的也不行", async () => {
    const id = await book();
    const { id: commissionId, rounds } = latest(await start(id));
    const provider = spy();
    await expect(shelf.library.draft(id, commissionId, provider)).rejects.toThrow(NotYetError);
    await expect(shelf.library.reply(id, { commissionId, answers: {}, enough: false }, provider)).rejects.toThrow(`还有 ${rounds[0]!.length} 个问题没答`);
    await expect(shelf.library.reply(id, { commissionId, answers: Object.fromEntries(rounds[0]!.map((q) => [q.id, " 。"])), enough: false }, provider)).rejects.toThrow(NotYetError);
    // 第一轮不能跳过
    await expect(shelf.library.reply(id, { commissionId, answers: {}, enough: true }, provider)).rejects.toThrow(NotYetError);
    expect(provider.sent).toEqual([]);
  });

  test("答完还有不清楚的，接着问；清楚了才列要点", async () => {
    const id = await book();
    const { id: commissionId } = latest(await start(id));
    const more = spy(() => ({ questions: [ask("她先告诉谁？")], points: [] }));
    const second = latest(await answerAll(id, more));
    expect(second.status).toBe("asking");
    expect(second.rounds).toHaveLength(2);
    expect(more.sent[0]!.user).toContain("信不见了");
    await expect(shelf.library.draft(id, commissionId, mockProvider())).rejects.toThrow(NotYetError);

    const third = latest(await answerAll(id));
    expect(third.status).toBe("ready");
    expect(third.points.length).toBeGreaterThan(0);
  });

  test("「你来定」也算答了，要点里标明是 AI 定的", async () => {
    const id = await book();
    const { id: commissionId, rounds } = latest(await start(id));
    const provider = spy();
    const { points, rounds: after } = latest(
      await shelf.library.reply(id, { commissionId, answers: Object.fromEntries(rounds[0]!.map((q) => [q.id, null])), enough: false }, provider),
    );
    expect(after[0]!.every((q) => q.left && q.answer === null)).toBe(true);
    expect(provider.sent[0]!.user).toContain("你来定");
    expect(points.some((p) => p.by === "ai")).toBe(true);
  });

  test("第二轮起可以说不用再问，剩下的由 AI 定", async () => {
    const id = await book();
    const { id: commissionId } = latest(await start(id));
    await answerAll(id, spy(() => ({ questions: [ask("她先告诉谁？")], points: [] })));
    const provider = spy(() => ({ questions: [], points: [point("她谁也没告诉", "ai")] }));
    const done = latest(await shelf.library.reply(id, { commissionId, answers: {}, enough: true }, provider));
    expect(done).toMatchObject({ status: "ready", points: [{ by: "ai" }] });
    expect(provider.sent[0]!.user).toContain("不用再问");
  });

  test("AI 出错时，写下的回答还在，可以接着来", async () => {
    const id = await book();
    await start(id);
    const broken = { ...mockProvider(), send: () => Promise.reject(new Error("断网了")) };
    await expect(answerAll(id, broken)).rejects.toThrow("断网了");
    const saved = latest(await shelf.library.view(id));
    expect(saved.rounds[0]!.every((q) => q.answer === "信不见了")).toBe(true);
    const again = await shelf.library.reply(id, { commissionId: saved.id, answers: {}, enough: false }, mockProvider());
    expect(latest(again).status).toBe("ready");
  });

  test("写好先放在一边，稿子一个字不变；照要点写，读到那一章为止", async () => {
    const id = await book();
    const { id: commissionId, points } = await ready(id, { chapterId: "c2" });
    const provider = spy();
    const view = await shelf.library.draft(id, commissionId, provider);
    const { status, drafts } = latest(view);
    expect(status).toBe("drafted");
    expect(drafts).toHaveLength(1);
    expect(drafts[0]!.text).not.toBe("");
    expect(view.chapters).toEqual(chapters);
    for (const { text } of points) expect(provider.sent[0]!.user).toContain(text);
    expect(provider.sent[0]!.user).not.toContain("她弹完一首曲子");
  });

  test("要点能改：没动的保留来源，改过的算作者的；重写的另存一份，以前的还在", async () => {
    const id = await book();
    const { id: commissionId, points } = await ready(id);
    await shelf.library.draft(id, commissionId, mockProvider());
    const changed = latest(await shelf.library.setPoints(id, commissionId, [points[0]!.text, "  停在她关上琴盖的时候  ", ""]));
    expect(changed).toMatchObject({ status: "ready", points: [points[0], point("停在她关上琴盖的时候")] });
    const provider = spy();
    const { drafts, status } = latest(await shelf.library.draft(id, commissionId, provider));
    expect(provider.sent[0]!.user).toContain("停在她关上琴盖的时候");
    expect(status).toBe("drafted");
    expect(drafts).toHaveLength(2);
    await expect(shelf.library.setPoints(id, commissionId, [" "])).rejects.toThrow("至少");
  });

  test("停下：马上停，不留草稿，要点还在，能接着写", async () => {
    const id = await book();
    const { id: commissionId } = await ready(id);
    let signal: AbortSignal | undefined;
    const slow = spy((request) => {
      signal = request.signal;
      return new Promise<object>(() => {});
    });
    const writing = shelf.library.draft(id, commissionId, slow);
    while (!signal) await new Promise((done) => setTimeout(done, 5));
    // 正在写的时候不能再来一次，也不能改要点
    await expect(shelf.library.draft(id, commissionId, mockProvider())).rejects.toThrow(NotYetError);
    await expect(shelf.library.setPoints(id, commissionId, ["别的"])).rejects.toThrow(NotYetError);
    shelf.library.halt(commissionId);
    const stopped = await writing;
    expect(latest(stopped)).toMatchObject({ status: "ready", drafts: [] });
    expect(stopped.calls).toBe(1); // 可能已经计费，所以也算一次
    expect(signal.aborted).toBe(true);
    expect(latest(await shelf.library.draft(id, commissionId, mockProvider())).status).toBe("drafted");
  });

  test("只能放进枝条，主稿不行；放进去之前先存档", async () => {
    const id = await book();
    const { id: commissionId } = await ready(id);
    const { drafts } = latest(await shelf.library.draft(id, commissionId, mockProvider()));
    const using = (branch: string) => shelf.library.useDraft(id, { branch, commissionId, draftId: drafts[0]!.id });
    await expect(using(MAIN)).rejects.toThrow(NotYetError);
    expect(await textOf(id, "c3")).toBe(chapters[2]!.text);

    const { branch } = await branchFor(id);
    const view = await using(branch);
    const text = view.chapters.find((c) => c.id === "c3")!.text;
    expect(text.startsWith(chapters[2]!.text.trimEnd())).toBe(true);
    for (const line of drafts[0]!.text.split("\n")) expect(text).toContain(line);
    expect(latest(view)).toMatchObject({ status: "used", drafts: [{ usedIn: branch }] });
    expect(view.branches[0]!.written).toBeGreaterThan(0);
    expect((await shelf.library.archives(id))[0]!.message).toBe("采用 AI 写的草稿");
    await expect(using(branch)).rejects.toThrow("已经放进");

    await shelf.library.open(id, MAIN);
    expect(await textOf(id, "c3")).toBe(chapters[2]!.text);
  });

  test("在枝条上请 AI 写的，不能放进不相干的枝条", async () => {
    const id = await book();
    const { branch } = await branchFor(id);
    const { id: commissionId } = await ready(id, { branch });
    const { drafts } = latest(await shelf.library.draft(id, commissionId, mockProvider()));
    await shelf.library.open(id, MAIN);
    await expect(shelf.library.draft(id, commissionId, mockProvider())).rejects.toThrow("另一条枝");
    const { branch: other } = await branchFor(id);
    await expect(shelf.library.useDraft(id, { branch: other, commissionId, draftId: drafts[0]!.id })).rejects.toThrow("另一条枝");
  });

  test("不用的草稿收起来，不删；新开始一次，没写完的那次也收起来", async () => {
    const id = await book();
    const { id: commissionId } = await ready(id);
    await shelf.library.draft(id, commissionId, mockProvider());
    const dropped = latest(await shelf.library.dropCommission(id, commissionId));
    expect(dropped.status).toBe("dropped");
    expect(dropped.drafts).toHaveLength(1);
    await start(id);
    const { commissions } = await start(id);
    expect(commissions.map((c) => c.status)).toEqual(["dropped", "dropped", "asking"]);
  });

  test("采用后，作者照样能接着写；以前存的书没有这一项，照样能打开", async () => {
    const id = await book();
    expect((await shelf.library.view(id)).commissions).toEqual([]);
    const { id: commissionId } = await ready(id);
    const { drafts } = latest(await shelf.library.draft(id, commissionId, mockProvider()));
    const { branch } = await branchFor(id);
    await shelf.library.useDraft(id, { branch, commissionId, draftId: drafts[0]!.id });
    await write(id, { c3: `${await textOf(id, "c3")}\n我接着写。` });
    expect(await textOf(id, "c3")).toContain("我接着写。");
  });

  test("新加的一章还没有字，也能请 AI 写开头", async () => {
    const id = await book();
    const { branch } = await branchFor(id);
    const { chapters: now } = await shelf.library.arrange(id, branch, { action: "add", after: "c3" });
    const fresh = now.at(-1)!.id;
    const { id: commissionId } = await ready(id, { branch, chapterId: fresh });
    const provider = spy();
    const { drafts } = latest(await shelf.library.draft(id, commissionId, provider));
    expect(provider.sent[0]!.user).toContain("的开头，这一章还没有字");
    await shelf.library.useDraft(id, { branch, commissionId, draftId: drafts[0]!.id });
    expect((await textOf(id, fresh))!.replace(/[\u3000 ]/g, "").replace(/\n+/g, "\n")).toBe(drafts[0]!.text.replace(/[\u3000 ]/g, ""));
    expect(await textOf(id, "c3")).toBe(chapters[2]!.text);
  });

  test("提问、列要点和写草稿时，都带上作者定的写作风格", async () => {
    const id = await book();
    const provider = spy();
    const style = "全用短句，不写心理。";
    const { id: commissionId, rounds } = latest(await shelf.library.commission(id, order, provider, style));
    const answers = Object.fromEntries(rounds[0]!.map((q) => [q.id, "信不见了"]));
    await shelf.library.reply(id, { commissionId, answers, enough: false }, provider, style);
    await shelf.library.draft(id, commissionId, provider, style);
    expect(provider.sent.map((r) => r.task)).toEqual(["interview", "interview", "draft"]);
    for (const { system } of provider.sent) expect(system).toContain(style);
  });

  test("字数和要求有上限", async () => {
    const id = await book();
    await expect(start(id, { length: 9000 })).rejects.toThrow("最多");
    await expect(start(id, { wish: "长".repeat(501) })).rejects.toThrow("最多");
  });

  test("使用记录只记编号和字数", async () => {
    const id = await book();
    const { id: commissionId, points } = await ready(id);
    const { drafts } = latest(await shelf.library.draft(id, commissionId, mockProvider()));
    const { branch } = await branchFor(id);
    await shelf.library.useDraft(id, { branch, commissionId, draftId: drafts[0]!.id });
    const log = readFileSync(join(shelf.root, id, "data/log.jsonl"), "utf8");
    const events = log.trim().split("\n").map((line) => JSON.parse(line));
    expect(events).toMatchObject([
      { type: "commissioned", branch: MAIN, commissionId },
      { type: "drafted", commissionId, chars: expect.any(Number) },
      { type: "forked", branch },
      { type: "placed", branch, commissionId, chars: expect.any(Number) },
    ]);
    for (const text of ["写她考完试回到家", "信不见了", points[0]!.text, drafts[0]!.text.slice(0, 8)]) expect(log).not.toContain(text);
  });
});

test("算问题带来多少字时，AI 写的不算", () => {
  const at = "2026-12-27T00:00:00.000Z";
  const events: Usage[] = [
    { at, type: "asked", branch: MAIN, questionIds: ["q"] },
    { at, type: "forked", branch: "b", questionId: "q" },
    { at, type: "placed", branch: "b", commissionId: "x", chars: 300 },
    { at, type: "wrote", branch: "b", chars: 900, added: 400 },
  ];
  expect(summarize([events]).addedPerQuestion).toEqual({ q: 100 });
});

test("停下之后，不再重试", async () => {
  const stop = new AbortController();
  let sent = 0;
  const provider: Provider = {
    destination: "",
    send: async () => {
      sent++;
      stop.abort();
      return { text: "不是 JSON", model: "", inputTokens: 0, outputTokens: 0 };
    },
  };
  const request: AiRequest = { task: "draft", system: "", user: "", schema: draftAnswer, example: {}, signal: stop.signal };
  await expect(complete(provider, request, draftAnswer)).rejects.toThrow();
  expect(sent).toBe(1);
});
