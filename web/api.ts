import type { ServiceInfo, ServiceOptions } from "../src/ai/services.ts";
import type { CheckedQuestion } from "../src/questions.ts";
import type { Chapter } from "../src/text.ts";

export type Found = { questions: CheckedQuestion[]; droppedNote: string; model: string; calls: number; tokens: number };

async function call<T>(path: string, body?: object): Promise<T> {
  const init = body && { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) };
  const response = await fetch(`/api${path}`, init).catch(() => {
    throw new Error("工具没有在运行。请回到命令窗口重新启动，再刷新页面。稿子没有受影响。");
  });
  const reply = await response.json();
  if (!response.ok) throw new Error(reply.message);
  return reply as T;
}

export const listServices = () => call<{ services: ServiceInfo[] }>("/services");
/** 只问清楚会发给谁，不发送稿子 */
export const checkService = (service: ServiceOptions) => call<{ destination: string; model: string }>("/services/check", service);
export const findQuestions = (request: { chapters: Chapter[]; asked: string[]; service: ServiceOptions; agreedTo: string }) =>
  call<Found>("/questions", request);
