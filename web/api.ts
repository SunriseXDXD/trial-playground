import type { Adopting, Arrangement, BookSummary, BookView, Comparison, EditAction, Forking, OpenMode, Ordering, Recording, Replying, Writing } from "../src/book.ts";
import type { SettingsView, TestResult } from "../src/server/server.ts";
import type { Purpose, ServiceId } from "../src/settings.ts";
import type { Archive } from "../src/store.ts";
import type { Change } from "../src/story.ts";
import type { Chapter } from "../src/text.ts";
import type { PushKind, Why } from "../src/tree.ts";

/** 作者同意发到哪里。用哪家、哪个模型，由设置决定 */
export type Ai = { agreedTo: string };

async function call<T>(path: string, body?: object): Promise<T> {
  const init = body && { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) };
  const response = await fetch(`/api${path}`, init).catch(() => {
    throw new Error("工具没有在运行。请重新启动，不用关闭这个页面。");
  });
  const reply = await response.json();
  if (!response.ok) throw new Error(reply.message);
  return reply as T;
}

/** 只问清楚会发给谁，不发送稿子 */
export const checkService = (purpose: Purpose) => call<{ destination: string; model: string }>("/services/check", { purpose });

export const viewSettings = () => call<SettingsView>("/settings");
export const changeSettings = (change: Partial<Pick<SettingsView, "service" | "custom" | "models" | "editor" | "aiWrites" | "style">>) => call<SettingsView>("/settings", change);
/** 存一个密钥。null 是删掉 */
export const saveKey = (service: ServiceId, key: string | null) => call<SettingsView>("/settings/key", { service, key });
export const testConnection = () => call<TestResult>("/settings/test", {});
export type Moved = { before: string; brought: number; settings: SettingsView };
export const moveBooks = (folder: string, bring: boolean) => call<Moved>("/settings/books", { folder, bring });
export const USAGE_URL = "/api/settings/log";

export const listBooks = () => call<{ folder: string; books: BookSummary[] }>("/books");
export const createBook = (name: string, chapters: Chapter[], mode?: OpenMode) =>
  call<{ id: string; state: "new" | "same" | "different" | "updated" }>("/books", { name, chapters, mode });

/** 对一本书做一件事，拿回它最新的样子 */
const pathOf = (id: string, action: string) => `/books/${encodeURIComponent(id)}${action}`;
const on = (id: string, action: string, body?: object) => call<BookView>(pathOf(id, action), body);
export const viewBook = (id: string) => on(id, "");
export const saveBook = (id: string, writing: Writing) => on(id, "/save", writing);
/** 关页面时存。页面没了，这一次也会发完；浏览器只允许发很小的一份 */
export const fitsOnLeave = (body: string) => new Blob([body]).size < 60_000;
export const saveOnLeave = (id: string, body: string) =>
  void fetch(`/api${pathOf(id, "/save")}`, { method: "POST", headers: { "content-type": "application/json" }, body, keepalive: true }).catch(() => {});
export const arrangeChapters = (id: string, branch: string, how: Arrangement) => on(id, "/arrange", { branch, ...how });
export const forkBranch = (id: string, from: Forking) => on(id, "/branches", from);
export const openBranch = (id: string, branch: string) => on(id, "/branches/open", { branch });
export const compareBranch = (id: string, branch: string) => call<Comparison>(pathOf(id, `/branches/compare?branch=${encodeURIComponent(branch)}`));
export const checkImpact = (id: string, at: { branch: string; chapterId: string; stamp: string }, ai: Ai) =>
  call<{ comparison: Comparison; calls: number }>(pathOf(id, "/branches/impact"), { ...at, ...ai });
export const adoptBranch = (id: string, adopting: Adopting) => on(id, "/branches/adopt", adopting);
export const parkBranch = (id: string, branch: string, why: Why) => on(id, "/branches/park", { branch, ...why });
export const witherBranch = (id: string, branch: string, why: Why) => on(id, "/branches/wither", { branch, ...why });
export const unparkBranch = (id: string, branch: string) => on(id, "/branches/unpark", { branch });
export const cardFor = (id: string, branch: string) => call<{ chapters: Chapter[]; suggested: string[] }>(pathOf(id, `/cards?branch=${encodeURIComponent(branch)}`));
export const makeCard = (id: string, branch: string, chapterIds: string[]) => on(id, "/cards", { branch, chapterIds });
export const recordReading = (id: string, recording: Recording) => on(id, "/readings", recording);
/** 从开头读到 chapterId 这一章 */
export const findQuestions = (id: string, branch: string, chapterId: string, ai: Ai) =>
  call<{ view: BookView; droppedNote: string }>(pathOf(id, "/questions"), { branch, chapterId, ...ai });
export const askOwn = (id: string, branch: string, chapterId: string, question: string) => on(id, "/questions/own", { branch, chapterId, question });
export const answerQuestion = (id: string, questionId: string, answer: string) => on(id, "/questions/answer", { questionId, answer });
/** 要几条灵感，读到 chapterId 这一章为止 */
export const inspire = (id: string, branch: string, chapterId: string, ai: Ai) => on(id, "/ideas", { branch, chapterId, ...ai });
export const skipIdea = (id: string, ideaId: string) => on(id, "/ideas/skip", { ideaId });
/** 请 AI 写一段：先问，问清楚了列要点，再写草稿 */
export const commission = (id: string, ordering: Ordering, ai: Ai) => on(id, "/commissions", { ...ordering, ...ai });
export const replyTo = (id: string, replying: Replying, ai: Ai) => on(id, "/commissions/reply", { ...replying, ...ai });
export const setPoints = (id: string, commissionId: string, points: string[]) => on(id, "/commissions/points", { commissionId, points });
export const writeDraft = (id: string, commissionId: string, ai: Ai) => on(id, "/commissions/draft", { commissionId, ...ai });
export const stopWriting = (id: string, commissionId: string) => call<object>(pathOf(id, "/commissions/stop"), { commissionId });
export const useDraft = (id: string, what: { branch: string; commissionId: string; draftId: string }) => on(id, "/commissions/use", what);
export const dropCommission = (id: string, commissionId: string) => on(id, "/commissions/drop", { commissionId });
export const skipQuestion = (id: string, questionId: string) => on(id, "/questions/skip", { questionId });
export const pushQuestion = (id: string, questionId: string, kind: PushKind, ai: Ai) => on(id, "/questions/push", { questionId, kind, ...ai });
export const readChapter = (id: string, chapterId: string, ai: Ai) => on(id, "/read", { chapterId, ...ai });
export const mergeStory = (id: string, ai: Ai) => on(id, "/merge", ai);
export const reviseChapter = (id: string, chapterId: string, ai: Ai) => on(id, "/revise", { chapterId, ...ai });
export const correctStory = (id: string, change: Change) => on(id, "/corrections", change);
export const dismissChange = (id: string, correctionId: string) => on(id, "/dismiss", { correctionId });
export const settleEdit = (id: string, editId: string, decision: EditAction) => on(id, "/edits", { editId, ...decision });
export const adoptAll = (id: string, correctionId: string) => on(id, "/edits/all", { correctionId });
export const restoreArchive = (id: string, archiveId: string) => on(id, "/restore", { archiveId });
export const listArchives = (id: string) => call<{ archives: Archive[] }>(pathOf(id, "/archives"));
export const exportUrl = (id: string, branch: string, format: "txt" | "docx") =>
  `/api${pathOf(id, `/export?branch=${encodeURIComponent(branch)}&format=${format}`)}`;
