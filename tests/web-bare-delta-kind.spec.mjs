// 回归：网页版真实 SSE 里思考阶段的续写几乎全部走「无 p 无 type 的裸 v」，
// 必须继承当前片段类别；否则整段思考会被灌进正文（用户实测 2026-12-10）。
import path from "node:path";
import { test, expect } from "./fixtures.mjs";

const MOCK_PORT = process.env.MOCK_PORT;
const TEST_PAGE = "http://127.0.0.1:" + MOCK_PORT + "/";
const MAIN_PATH = path.resolve(process.cwd(), "content/web-bridge/main.js");

async function loadMain(page) {
  await page.goto(TEST_PAGE, { waitUntil: "domcontentloaded" });
  await page.addScriptTag({ path: MAIN_PATH });
  await page.waitForFunction(() => !!(window.__DP_WEB_MAIN__ && window.__DP_WEB_MAIN__.__test));
}

// 与 streamCompletion 相同接线：createSseParser ← createFilteredSink
function runStream(page, values) {
  return page.evaluate((list) => {
    const api = window.__DP_WEB_MAIN__.__test;
    const out = [];
    const filtered = api.createFilteredSink((text, kind) => {
      out.push({ text, kind: kind || "text" });
    });
    const parser = api.createSseParser(filtered.sink);
    for (const line of list) parser.push(line);
    parser.end();
    return out;
  }, values);
}

const sse = (obj) => "data: " + JSON.stringify(obj) + "\n\n";

const join = (out, kind) =>
  out
    .filter((e) => e.kind === kind)
    .map((e) => e.text)
    .join("");

test.describe("网页版裸 v 增量继承片段类别", () => {
  test("THINK 之后的裸 v 走思考通道，RESPONSE 之后切回正文", async ({ page }) => {
    await loadMain(page);
    const out = await runStream(page, [
      "event: ready\n" +
        sse({ request_message_id: 1, response_message_id: 2, model_type: "default" }),
      sse({
        v: {
          response: {
            message_id: 2,
            thinking_enabled: true,
            fragments: [{ id: 2, type: "THINK", content: "思考甲" }],
          },
        },
      }),
      sse({ p: "response/fragments/-1/content", o: "APPEND", v: "思考甲思考乙" }),
      sse({ v: "思考甲思考乙思考丙" }),
      sse({ p: "response/fragments/-1/elapsed_secs", o: "SET", v: 1.41785147 }),
      sse({
        p: "response/fragments",
        v: [
          { id: 2, type: "THINK", content: "思考甲思考乙思考丙" },
          { id: 3, type: "RESPONSE", content: "回答甲" },
        ],
      }),
      sse({ p: "response/fragments/-1/content", o: "APPEND", v: "回答甲回答乙" }),
      sse({ v: "回答甲回答乙回答丙" }),
      sse({
        p: "response",
        o: "BATCH",
        v: [
          { p: "accumulated_token_usage", v: 3479 },
          { p: "quasi_status", v: "FINISHED" },
        ],
      }),
      sse({ p: "response/status", o: "SET", v: "FINISHED" }),
    ]);
    // 前缀去重后无重复：思考全文完整、正文只有回答
    expect(join(out, "thinking")).toBe("思考甲思考乙思考丙");
    expect(join(out, "text")).toBe("回答甲回答乙回答丙");
  });

  test("无 THINK 的普通流：裸 v 全部进正文", async ({ page }) => {
    await loadMain(page);
    const out = await runStream(page, [sse({ v: "答一" }), sse({ v: "答一答二" })]);
    expect(out).toEqual([
      { text: "答一", kind: "text" },
      { text: "答二", kind: "text" },
    ]);
  });

  test("RESPONSE 片段类型判为正文", async ({ page }) => {
    await loadMain(page);
    const out = await runStream(page, [
      sse({ p: "response/fragments", v: [{ id: 3, type: "RESPONSE", content: "正文" }] }),
      sse({ v: "正文续" }),
    ]);
    expect(out).toEqual([
      { text: "正文", kind: "text" },
      { text: "续", kind: "text" },
    ]);
  });

  test("BATCH 数组事件与 status 事件不产生文本", async ({ page }) => {
    await loadMain(page);
    const out = await runStream(page, [
      sse({
        p: "response",
        o: "BATCH",
        v: [
          { p: "accumulated_token_usage", v: 3479 },
          { p: "quasi_status", v: "FINISHED" },
        ],
      }),
      sse({ p: "response/status", o: "SET", v: "FINISHED" }),
    ]);
    expect(out).toEqual([]);
  });
});
