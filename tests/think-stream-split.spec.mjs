// 思考/正文分流 + 快照去重回归：
// 1) 加载真实 content/web-bridge/main.js，验证「累积快照 → 只发新增后缀」与 thinking 通道判定；
// 2) 走真实扩展链路，验证 deepseek-web 不再被注入「请一步步思考」（openai 回归仍注入）。
import path from "node:path";
import { test, expect, openChatTab } from "./fixtures.mjs";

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
    const end = parser.end();
    if (end.sawDone) filtered.reset();
    return out;
  }, values);
}

const sse = (obj) => "data: " + JSON.stringify(obj) + "\n\n";

test.describe("网页版 MAIN：快照-增量自适应", () => {
  test("累积快照 abc→abcdef→abcdefgh 只输出 abc,def,gh", async ({ page }) => {
    await loadMain(page);
    const deltas = await runStream(page, [
      sse({ v: "abc" }),
      sse({ v: "abcdef" }),
      sse({ v: "abcdefgh" }),
      sse({ v: "abcdefgh" }),
      "data: [DONE]\n\n",
    ]);
    expect(deltas).toEqual([
      { text: "abc", kind: "text" },
      { text: "def", kind: "text" },
      { text: "gh", kind: "text" },
    ]);
  });

  test("纯增量 abc→def 不被误吞", async ({ page }) => {
    await loadMain(page);
    const deltas = await runStream(page, [sse({ v: "abc" }), sse({ v: "def" })]);
    expect(deltas).toEqual([
      { text: "abc", kind: "text" },
      { text: "def", kind: "text" },
    ]);
  });

  test("text / thinking 各自独立记忆，互不误判", async ({ page }) => {
    await loadMain(page);
    const deltas = await runStream(page, [
      sse({ p: "response/fragments/-1/thinking", v: "先" }),
      sse({ v: "答" }),
      sse({ p: "response/fragments/-1/thinking", v: "先想" }),
      sse({ v: "答案" }),
    ]);
    expect(deltas).toEqual([
      { text: "先", kind: "thinking" },
      { text: "答", kind: "text" },
      { text: "想", kind: "thinking" },
      { text: "案", kind: "text" },
    ]);
  });

  test("path 含 thinking 的片段走 thinking 通道", async ({ page }) => {
    await loadMain(page);
    const deltas = await runStream(page, [sse({ p: "response/fragments/-1/thinking", v: "思考" })]);
    expect(deltas).toEqual([{ text: "思考", kind: "thinking" }]);
  });
});

// ---- deepseek-web 真实链路：捕获发给上游的 prompt ----
const PAGE_HTML =
  '<!doctype html><html><head><meta charset="utf-8"><title>DeepSeek Chat</title></head>' +
  "<body><h1>DeepSeek Chat</h1>" +
  '<script>localStorage.setItem("userToken", JSON.stringify({ value: "test-token" }));</script>' +
  "</body></html>";

const WEB_SSE =
  sse({ p: "response/fragments/-1/thinking", v: "先想一下。" }) +
  sse({ v: "网页版回复。" }) +
  "data: [DONE]\n\n";

async function installWebRoutes(context, state) {
  await context.route("https://chat.deepseek.com/**", async (route) => {
    const request = route.request();
    const pathname = new URL(request.url()).pathname;
    if (request.method() === "GET" && (pathname === "/" || pathname === "/index.html")) {
      return route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: PAGE_HTML,
      });
    }
    if (pathname === "/api/v0/users/current") {
      return route.fulfill({ json: { code: 0, msg: "", data: { biz_data: { token: "t" } } } });
    }
    if (pathname === "/api/v0/chat_session/create") {
      return route.fulfill({
        json: { code: 0, msg: "", data: { biz_data: { chat_session: { id: "sess-1" } } } },
      });
    }
    if (pathname === "/api/v0/chat/create_pow_challenge") {
      return route.fulfill({
        json: {
          code: 0,
          data: {
            biz_data: {
              challenge: {
                algorithm: "DeepSeekHashV1",
                challenge: "powtarget",
                salt: "salt",
                expire_at: 1893456000,
                difficulty: 1,
                signature: "sig",
              },
            },
          },
        },
      });
    }
    if (pathname === "/api/v0/chat/completion") {
      state.prompt = (JSON.parse(request.postData() || "{}") || {}).prompt;
      return route.fulfill({
        status: 200,
        headers: { "content-type": "text/event-stream" },
        body: WEB_SSE,
      });
    }
    return route.fulfill({ status: 404, body: "not found" });
  });
}

async function openPanel(page) {
  await page.goto(TEST_PAGE, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#__dp-btn", { timeout: 15000 });
  await page.click("#__dp-btn");
  await page.waitForSelector("#__dp-panel.__dp-open");
  await expect(page.locator("#__dp-input")).toBeEnabled({ timeout: 15000 });
}

test.describe("deepseek-web 不再注入推理指令", () => {
  test("reasoningLevel=medium 时上游 prompt 不含「请一步步思考」，回答仍正常", async ({
    context,
    page,
    sw,
  }) => {
    const state = {};
    await installWebRoutes(context, state);
    // 预置标签页：扩展自建标签页的首个请求可能早于 Playwright 挂路由（CI 上必现）
    await openChatTab(context);
    await sw.evaluate(
      () =>
        new Promise((resolve) => {
          chrome.storage.local.remove("apiKey", () => {
            chrome.storage.sync.set(
              { apiProvider: "deepseek-web", reasoningLevel: "medium" },
              resolve
            );
          });
        })
    );
    await openPanel(page);

    await page.fill("#__dp-input", "帮我分析这个页面");
    await page.click("#__dp-send");

    await expect(
      page.locator("#__dp-chat .__dp-msg.__dp-assistant:not([data-msg-type]) .__dp-bubble-content")
    ).toContainText("网页版回复。", { timeout: 30000 });

    expect(typeof state.prompt).toBe("string");
    expect(state.prompt).not.toContain("请一步步思考");
    // 原生思考仍然开启（由 reasoning_chunk 通道承载）
    expect(state.prompt).toContain("网页助手");
  });

  test("openai provider 同样设置时仍注入「请一步步思考」（回归）", async ({
    page,
    sw,
    setupMockApi,
    mock,
  }) => {
    await setupMockApi({ reasoningLevel: "medium" });
    await mock.config({ stream: true, failNext: false });
    await openPanel(page);

    await page.fill("#__dp-input", "帮我分析这个页面");
    await page.click("#__dp-send");

    await expect(
      page.locator("#__dp-chat .__dp-msg.__dp-assistant:not([data-msg-type]) .__dp-bubble-content")
    ).not.toBeEmpty({ timeout: 30000 });

    const { requests } = await mock.requests();
    const chat = requests.find(
      (r) =>
        r.url.includes("/chat/completions") &&
        Array.isArray(r.body?.messages) &&
        r.body.messages.some((m) => m.role === "system")
    );
    expect(chat).toBeTruthy();
    expect(chat.body.messages[0].content).toContain("请一步步思考");
    expect(sw.url()).toContain("chrome-extension://");
  });
});
