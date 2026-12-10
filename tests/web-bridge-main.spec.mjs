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

test.describe("网页版附件上传", () => {
  async function installUploadFetch(page, { fail = false, shape = "files" } = {}) {
    await page.evaluate(
      ({ shouldFail, shape }) => {
        const makeBiz = (status) => {
          const entry = { id: "file-1", status };
          if (shape === "array") return [entry];
          if (shape === "map") return { "file-1": entry };
          if (shape === "single") return entry;
          return { files: [entry] };
        };
        const calls = [];
        let polls = 0;
        const json = (obj) =>
          new Response(JSON.stringify(obj), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        window.fetch = async (url, opts = {}) => {
          const u = String(url);
          calls.push({
            url: u,
            method: opts.method || "GET",
            headers: opts.headers || {},
            body: opts.body,
          });
          if (u.includes("/api/v0/chat/create_pow_challenge")) {
            return json({
              code: 0,
              data: {
                biz_data: {
                  challenge: {
                    algorithm: "DeepSeekHashV1",
                    challenge: "powtarget",
                    salt: "salt",
                    expire_at: 1893456000,
                    difficulty: 1,
                  },
                },
              },
            });
          }
          if (u.endsWith("/api/v0/file/upload_file")) {
            return json({ code: 0, data: { biz_data: { id: "file-1" } } });
          }
          if (u.includes("/api/v0/file/fetch_files")) {
            polls++;
            if (shouldFail) {
              return json({
                code: 0,
                data: { biz_data: { files: [{ id: "file-1", status: "FAIL" }] } },
              });
            }
            const status = polls >= 2 ? "SUCCESS" : "PROCESSING";
            return json({ code: 0, data: { biz_data: { files: [{ id: "file-1", status }] } } });
          }
          return json({});
        };
        window.__dpUploadCalls = calls;
        window.__dpUploadPolls = () => polls;
      },
      { shouldFail: fail, shape }
    );
  }

  test("PoW + multipart + fetch_files 轮询成功后返回 fileId", async ({ page }) => {
    await loadMain(page);
    await installUploadFetch(page);
    const out = await page.evaluate(async () => {
      const api = window.__DP_WEB_MAIN__.__test;
      const fileId = await api.uploadAttachment({
        name: "note.txt",
        mime: "text/plain",
        dataB64: "aGVsbG8=",
      });
      const call = window.__dpUploadCalls.find((c) => c.url.endsWith("/api/v0/file/upload_file"));
      const form = call.body;
      const file = form.get("file");
      const headerKeys = Object.keys(call.headers);
      const pow = call.headers["x-ds-pow-response"];
      const bin = atob(pow);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const decoded = JSON.parse(new TextDecoder().decode(bytes));
      return {
        fileId,
        fileName: file.name,
        fileSize: file.size,
        fileType: file.type,
        hasContentType: headerKeys.some((k) => k.toLowerCase() === "content-type"),
        xFileSize: call.headers["x-file-size"],
        targetPath: decoded.target_path,
        polls: window.__dpUploadPolls(),
      };
    });

    expect(out.fileId).toBe("file-1");
    expect(out.fileName).toBe("note.txt");
    expect(out.fileSize).toBe(5);
    expect(out.fileType).toBe("text/plain");
    // 不能手写 Content-Type（需由浏览器补 boundary）
    expect(out.hasContentType).toBe(false);
    expect(out.xFileSize).toBe("5");
    expect(out.targetPath).toBe("/api/v0/file/upload_file");
    expect(out.polls).toBeGreaterThanOrEqual(2);
  });

  test("fetch_files 兼容 files / 数组 / id-map / 单对象四种形状", async ({ page }) => {
    await loadMain(page);
    for (const shape of ["files", "array", "map", "single"]) {
      await installUploadFetch(page, { shape });
      const fileId = await page.evaluate(() =>
        window.__DP_WEB_MAIN__.__test.uploadAttachment({
          name: "note.txt",
          mime: "text/plain",
          dataB64: "aGVsbG8=",
        })
      );
      expect(fileId).toBe("file-1");
    }
  });

  test("fetch_files 返回 FAIL → 错误码 UPSTREAM_ERROR", async ({ page }) => {
    await loadMain(page);
    await installUploadFetch(page, { fail: true });
    const out = await page.evaluate(async () => {
      try {
        await window.__DP_WEB_MAIN__.__test.uploadAttachment({
          name: "bad.txt",
          mime: "text/plain",
          dataB64: "aGVsbG8=",
        });
        return { ok: true };
      } catch (err) {
        return { ok: false, code: err.code, message: err.message };
      }
    });
    expect(out.ok).toBe(false);
    expect(out.code).toBe("UPSTREAM_ERROR");
    expect(out.message).toContain("FAIL");
  });
});
