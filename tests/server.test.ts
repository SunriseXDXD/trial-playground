import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { AiError } from "../src/ai/complete.ts";
import { mockProvider } from "../src/ai/mock.ts";
import { chooseService } from "../src/ai/services.ts";
import { openManuscript } from "../src/manuscript.ts";
import { buildServer } from "../src/server/server.ts";

const fixture = new URL("../fixtures/潮汐钟.txt", import.meta.url);
const chapters = openManuscript("潮汐钟.txt", readFileSync(fixture));
const demo = { chapters, asked: [], service: { service: "demo" }, agreedTo: "本机（演示数据）" };
const real = { ...demo, service: { service: "deepseek" }, agreedTo: "某家（api.example.com）" };

const post = (server: ReturnType<typeof buildServer>, url: string, payload: object, headers = {}) =>
  server.inject({ method: "POST", url, payload, headers: { host: "127.0.0.1:5210", ...headers } });

/** 假装选中了一家真的服务商，记下有没有真的发送 */
function spying(send = mockProvider().send) {
  let sent = 0;
  const provider = {
    destination: "某家（api.example.com）",
    send: (request: Parameters<typeof send>[0]) => {
      sent++;
      return send(request);
    },
  };
  return { server: buildServer({ choose: () => ({ provider, model: "某模型" }) }), sent: () => sent };
}

describe("本机服务", () => {
  test("找三个问题：返回核对过出处的问题，附上在原文里的位置", async () => {
    const response = await post(buildServer(), "/api/questions", demo);
    expect(response.statusCode).toBe(200);
    const { questions, droppedNote, calls } = response.json();
    expect(questions).toHaveLength(3);
    for (const { quotes } of questions)
      for (const { chapterId, start, end, text } of quotes)
        expect(chapters.find((c) => c.id === chapterId)!.text.slice(start, end)).toBe(text);
    expect(droppedNote).toContain("引用在稿子里找不到 1 个");
    expect(calls).toBe(1);
  });

  test("问过的问题不再出现", async () => {
    const asked = ["她把信藏进钢琴后再没提过。她是忘了，还是不敢看？"];
    const { questions } = (await post(buildServer(), "/api/questions", { ...demo, asked })).json();
    expect(questions).toHaveLength(2);
  });

  test("没有同意发给这一家时，什么都不发送", async () => {
    const { server, sent } = spying();
    for (const agreedTo of ["", "别的服务商（api.other.com）"]) {
      const response = await post(server, "/api/questions", { ...real, agreedTo });
      expect(response.statusCode).toBe(409);
      expect(response.json().message).toContain("某家（api.example.com）");
    }
    expect(sent()).toBe(0);
    expect((await post(server, "/api/questions", real)).statusCode).toBe(200);
    expect(sent()).toBe(1);
  });

  test("发送之前可以先问清楚会发给谁，这一步不发送稿子", async () => {
    const { server, sent } = spying();
    const response = await post(server, "/api/services/check", { service: "deepseek" });
    expect(response.json()).toEqual({ destination: "某家（api.example.com）", model: "某模型" });
    expect(sent()).toBe(0);
  });

  test("没有密钥时说明要设置什么", async () => {
    const server = buildServer({ choose: (options) => chooseService(options, {}) });
    const response = await post(server, "/api/services/check", { service: "deepseek" });
    expect(response.statusCode).toBe(400);
    expect(response.json().message).toContain("DEEPSEEK_API_KEY");
  });

  test("列出服务商，只说有没有密钥，不带出密钥", async () => {
    const server = buildServer({ env: { DEEPSEEK_API_KEY: "sk-secret" } });
    const response = await server.inject({ url: "/api/services", headers: { host: "localhost:5210" } });
    expect(response.body).not.toContain("sk-secret");
    const ready = Object.fromEntries(response.json().services.map((s: any) => [s.id, s.ready]));
    expect(ready).toMatchObject({ claude: true, deepseek: true, qwen: false });
  });

  test("AI 出错时说明原因，不显示程序内部的报错", async () => {
    const failing = spying(async () => {
      throw new AiError("连不上某家");
    });
    const response = await post(failing.server, "/api/questions", real);
    expect(response.statusCode).toBe(502);
    expect(response.json().message).toBe("这次没成功，稿子没有受影响。原因：连不上某家。");

    const broken = spying(async () => {
      throw new Error("内部细节 D:/secret");
    });
    const crashed = await post(broken.server, "/api/questions", real);
    expect(crashed.statusCode).toBe(500);
    expect(crashed.body).not.toContain("secret");
  });

  test("请求内容不对时拒绝", async () => {
    const response = await post(buildServer(), "/api/questions", { ...demo, chapters: [] });
    expect(response.statusCode).toBe(400);
  });

  test.each([
    ["别的网页发来的请求", { origin: "https://evil.example.com" }],
    ["本机其他端口的网页", { origin: "http://127.0.0.1:3000" }],
    ["来源不明的网页", { origin: "null" }],
    ["域名被指到本机的网页", { host: "evil.example.com:5210", origin: "http://evil.example.com:5210" }],
  ])("拒绝%s", async (_, headers) => {
    expect((await post(buildServer(), "/api/questions", demo, headers)).statusCode).toBe(403);
  });

  test("自己的页面可以用，而且页面不能连接其他服务器", async () => {
    const response = await post(buildServer(), "/api/questions", demo, { origin: "http://127.0.0.1:5210" });
    expect(response.statusCode).toBe(200);
    expect(response.headers["content-security-policy"]).toContain("default-src 'self'");
    expect(response.headers["content-security-policy"]).not.toContain("http");
  });
});
