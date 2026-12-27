import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { mockProvider } from "../src/ai/mock.ts";
import { openFile } from "../src/manuscript.ts";
import { buildServer } from "../src/server/server.ts";
import { fingerprint } from "../src/text.ts";

test("从头走到尾：导入 → 找问题 → 答一句 → 推一把 → 开枝写 300 字 → 采用", async () => {
  const books = mkdtempSync(join(tmpdir(), "books-"));
  const server = buildServer({ books, config: join(books, "没有设置"), env: {}, choose: () => ({ provider: mockProvider(), model: "演示数据" }) });
  const call = async (url: string, payload?: object) => {
    const response = await server.inject({ method: payload ? "POST" : "GET", url: `/api/books${url}`, payload, headers: { host: "127.0.0.1:5210" } });
    expect(response.statusCode, response.body).toBe(200);
    return response.json();
  };
  const ai = { agreedTo: "本机（演示数据）" };
  try {
    const chapters = await openFile("潮汐钟.txt", readFileSync(new URL("../fixtures/潮汐钟.txt", import.meta.url)));
    const book = `/${encodeURIComponent((await call("", { name: "潮汐钟", chapters })).id)}`;
    const { view } = await call(`${book}/questions`, { branch: "main", chapterId: "c3", ...ai });
    const [{ id: questionId }] = view.questions;
    await call(`${book}/questions/answer`, { questionId, answer: "她不敢看，怕信里写着父亲不回来了。" });
    const pushed = await call(`${book}/questions/push`, { questionId, kind: "ask", ...ai });
    const hint = pushed.questions[0].pushes[0].text;
    const { branch } = await call(`${book}/branches`, { branch: "main", title: "她不敢看", chapterId: "c3", questionId, hint });

    const last = chapters[2]!;
    const text = `${last.text}\n${"她把信从钢琴里取出来，又放了回去。".repeat(20)}`;
    const written = await call(`${book}/save`, { branch, chapters: [{ ...last, text, was: fingerprint(last) }] });
    expect(written.branches[0]).toMatchObject({ status: "alive", parentId: questionId, hint });

    const { stamp, into } = await call(`${book}/branches/compare?branch=${branch}`);
    expect(into).toBe("main");
    const done = await call(`${book}/branches/adopt`, { branch, stamp, choices: {}, basis: "self", reason: "这才是她" });
    expect(done).toMatchObject({ branch: "main", chapters: [chapters[0], chapters[1], { ...last, text }], branches: [{ status: "adopted" }] });
  } finally {
    rmSync(books, { recursive: true, force: true });
  }
});
