// 网页版 MAIN world 解析器测试：加载真实 content/web-bridge/main.js，
// 喂合成 SSE 分片（跨 chunk 截断 / THINKING / [DONE] / 畸形行）断言输出序列。
import path from "node:path";
import { test, expect } from "playwright/test";

const MOCK_PORT = process.env.MOCK_PORT;
const TEST_PAGE = "http://127.0.0.1:" + MOCK_PORT + "/";
const MAIN_PATH = path.resolve(process.cwd(), "content/web-bridge/main.js");

async function loadMain(page) {
  await page.goto(TEST_PAGE, { waitUntil: "domcontentloaded" });
  await page.addScriptTag({ path: MAIN_PATH });
  await page.waitForFunction(() => !!(window.__DP_WEB_MAIN__ && window.__DP_WEB_MAIN__.__test));
}

function parseChunks(page, chunks) {
  return page.evaluate((pieces) => {
    const sink = [];
    const parser = window.__DP_WEB_MAIN__.__test.createSseParser((text, kind) => {
      sink.push({ text, kind: kind || "text" });
    });
    for (const piece of pieces) parser.push(piece);
    const end = parser.end();
    return { deltas: sink, sawDone: end.sawDone, trailingSawDone: parser.sawDone };
  }, chunks);
}

const STREAM = [
  "event: message",
  'data: {"v":"你"}',
  "",
  'data: {"v":[{"type":"THINKING","content":"先想一想"},{"type":"text","content":"答案"}]}',
  "",
  'data: {"p":"response/fragments/1/content","v":"继续"}',
  "",
  'data: {"choices":[{"delta":{"reasoning_content":"推导"}}]}',
  "",
  "data: {oops not json",
  "data: not-json-either",
  "",
  "data: [DONE]",
  "",
].join("\n");

test.describe("网页版 MAIN world 解析器", () => {
  test("跨 chunk 截断的 SSE 事件完整解析（THINKING / [DONE]）", async ({ page }) => {
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await loadMain(page);

    // 每 7 个字符切一刀，保证事件被切成跨 chunk 的残行
    const chunks = [];
    for (let i = 0; i < STREAM.length; i += 7) chunks.push(STREAM.slice(i, i + 7));
    const result = await parseChunks(page, chunks);

    expect(result.deltas).toEqual([
      { text: "你", kind: "text" },
      { text: "先想一想", kind: "thinking" },
      { text: "答案", kind: "text" },
      { text: "继续", kind: "text" },
      { text: "推导", kind: "thinking" },
    ]);
    // [DONE] 必须被识别且不产生正文
    expect(result.sawDone).toBe(true);
    expect(result.trailingSawDone).toBe(true);
    expect(errors).toEqual([]);
  });

  test("单 chunk + CRLF 行尾同样正确（事件之间无空行）", async ({ page }) => {
    await loadMain(page);
    const crlf = 'data: {"v":"甲"}\r\ndata: {"v":"乙"}\r\ndata: [DONE]\r\n';
    const result = await parseChunks(page, [crlf]);
    expect(result.deltas).toEqual([
      { text: "甲", kind: "text" },
      { text: "乙", kind: "text" },
    ]);
    expect(result.sawDone).toBe(true);
  });

  test("最后一行没有换行符时 end() 仍会解析", async ({ page }) => {
    await loadMain(page);
    const result = await parseChunks(page, ['data: {"v":"尾部"}']);
    expect(result.deltas).toEqual([{ text: "尾部", kind: "text" }]);
    expect(result.sawDone).toBe(false);
  });

  test("PoW：解出的 answer 满足 difficulty 且 header 带 target_path", async ({ page }) => {
    await loadMain(page);
    const result = await page.evaluate(async () => {
      const api = window.__DP_WEB_MAIN__.__test;
      const challenge = {
        algorithm: "DeepSeekHashV1",
        challenge: "abc123",
        salt: "salt",
        expire_at: 1893456000,
        difficulty: 2,
      };
      const answer = await api.solvePow(challenge);
      const header = api.buildPowHeader(challenge, answer, "/api/v0/chat/completion");
      const bin = atob(header);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const decoded = JSON.parse(new TextDecoder().decode(bytes));
      const prefix = challenge.salt + "_" + challenge.expire_at + "_";
      const digest = await api.powHash(prefix + challenge.challenge + String(answer));
      return {
        answer,
        decoded,
        bits: api.leadingZeroBits(digest),
        target: api.targetBits(challenge.difficulty),
        scaled: api.targetBits(144000),
      };
    });

    expect(Number.isFinite(result.answer)).toBe(true);
    expect(result.decoded.target_path).toBe("/api/v0/chat/completion");
    expect(result.decoded.answer).toBe(result.answer);
    expect(result.decoded.challenge).toBe("abc123");
    expect(result.decoded.difficulty).toBe(2);
    // 解必须真的满足难度（difficulty → 前导零 bit）
    expect(result.bits).toBeGreaterThanOrEqual(result.target);
    expect(result.scaled).toBe(Math.floor(Math.log2(144000)));
  });
});
