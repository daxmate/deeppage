// 网页版开关回归：深度思考 / 联网搜索跟随面板与设置页开关，
// 快捷动作 thinking:"off" 仍可强制关闭思考；
// API provider 的 thinking:"off" 行为保持不变（不注入推理指令）。
import { test, expect, openChatTab } from "./fixtures.mjs";

const MOCK_PORT = process.env.MOCK_PORT;
const TEST_PAGE = "http://127.0.0.1:" + MOCK_PORT + "/";

const PAGE_HTML =
  '<!doctype html><html><head><meta charset="utf-8"><title>DeepSeek Chat</title></head>' +
  "<body><h1>DeepSeek Chat</h1>" +
  '<script>localStorage.setItem("userToken", JSON.stringify({ value: "test-token" }));</script>' +
  "</body></html>";

const SSE_THINK = 'data: {"v":[{"type":"THINKING","content":"先想一想。"}]}\n\n';
// 真实流里「思考 → 正文」由 fragments 快照切换片段类型，随后正文增量仍是裸 v。
const SSE_ANSWER_SWITCH =
  'data: {"p":"response/fragments","v":[{"id":2,"type":"THINKING","content":"先想一想。"},{"id":3,"type":"ANSWER","content":"这是"}]}\n\n';
const SSE_BODY =
  SSE_THINK +
  SSE_ANSWER_SWITCH +
  'data: {"v":"这是"}\n\n' +
  'data: {"v":"网页版回复。"}\n\n' +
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
      state.bodies.push(JSON.parse(request.postData() || "{}"));
      return route.fulfill({
        status: 200,
        headers: { "content-type": "text/event-stream" },
        body: SSE_BODY,
      });
    }
    return route.fulfill({ status: 404, body: "not found" });
  });
}

async function useWebProvider(sw) {
  await sw.evaluate(
    () =>
      new Promise((resolve) => {
        chrome.storage.local.remove("apiKey", () => {
          chrome.storage.sync.set({ apiProvider: "deepseek-web" }, resolve);
        });
      })
  );
}

async function openPanel(page) {
  await page.goto(TEST_PAGE, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#__dp-btn", { timeout: 15000 });
  await page.click("#__dp-btn");
  await page.waitForSelector("#__dp-panel.__dp-open");
  await expect(page.locator("#__dp-input")).toBeEnabled({ timeout: 15000 });
}

async function waitQuickActions(page) {
  // 快捷动作需登录态确认后才显示；deepseek-web 恒为已登录
  await expect(page.locator("#__dp-quick-actions .__dp-quick-btn").first()).toBeVisible({
    timeout: 15000,
  });
}

test.describe("deepseek-web 深度思考 / 联网搜索开关", () => {
  test("默认：thinking_enabled:true、search_enabled:false、model_type:default", async ({
    context,
    page,
    sw,
  }) => {
    const state = { bodies: [] };
    await installWebRoutes(context, state);
    await useWebProvider(sw);
    // 预置标签页：扩展自建标签页的首个请求可能早于 Playwright 挂路由（CI 上必现）
    await openChatTab(context);
    await openPanel(page);

    await page.fill("#__dp-input", "总结这个页面");
    await page.click("#__dp-send");

    await expect(
      page.locator("#__dp-chat .__dp-msg.__dp-assistant:not([data-msg-type]) .__dp-bubble-content")
    ).toContainText("这是网页版回复。", { timeout: 30000 });

    await expect.poll(() => state.bodies.length, { timeout: 10000 }).toBeGreaterThan(0);
    expect(state.bodies[0].thinking_enabled).toBe(true);
    expect(state.bodies[0].search_enabled).toBe(false);
    expect(state.bodies[0].model_type).toBe("default");
    expect(state.bodies[0].ref_file_ids).toEqual([]);
  });

  test("关闭深度思考 + 打开联网搜索 → 下一次发送立即生效", async ({ context, page, sw }) => {
    const state = { bodies: [] };
    await installWebRoutes(context, state);
    await useWebProvider(sw);
    await openChatTab(context);
    await openPanel(page);

    await expect(page.locator("#__dp-think-toggle")).toHaveClass(/on/);
    await page.click("#__dp-think-toggle");
    await page.click("#__dp-search-toggle");
    await expect(page.locator("#__dp-think-toggle")).not.toHaveClass(/on/);
    await expect(page.locator("#__dp-search-toggle")).toHaveClass(/on/);

    await page.fill("#__dp-input", "联网总结");
    await page.click("#__dp-send");

    await expect(
      page.locator("#__dp-chat .__dp-msg.__dp-assistant:not([data-msg-type]) .__dp-bubble-content")
    ).toContainText("这是网页版回复。", { timeout: 30000 });

    await expect.poll(() => state.bodies.length, { timeout: 10000 }).toBeGreaterThan(0);
    expect(state.bodies[0].thinking_enabled).toBe(false);
    expect(state.bodies[0].search_enabled).toBe(true);
  });

  test('快捷动作 thinking:"off" → 强制关闭深度思考', async ({ context, page, sw }) => {
    const state = { bodies: [] };
    await installWebRoutes(context, state);
    await useWebProvider(sw);
    await openChatTab(context);
    await openPanel(page);
    await waitQuickActions(page);

    await page.locator("#__dp-quick-actions .__dp-quick-btn").first().click();

    await expect(
      page.locator("#__dp-chat .__dp-msg.__dp-assistant:not([data-msg-type]) .__dp-bubble-content")
    ).toContainText("这是网页版回复。", { timeout: 30000 });

    await expect.poll(() => state.bodies.length, { timeout: 10000 }).toBeGreaterThan(0);
    expect(state.bodies[0].thinking_enabled).toBe(false);
  });
});

test.describe('API provider 的 thinking:"off" 行为不变', () => {
  test('快捷动作 thinking:"off" → 请求体不注入「请一步步思考」', async ({
    page,
    sw,
    setupMockApi,
    mock,
  }) => {
    await setupMockApi({ reasoningLevel: "medium" });
    await mock.config({ stream: true, failNext: false });
    await openPanel(page);
    await waitQuickActions(page);

    await page.locator("#__dp-quick-actions .__dp-quick-btn").first().click();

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
    expect(chat.body.messages[0].content).not.toContain("请一步步思考");
    expect(sw.url()).toContain("chrome-extension://");
  });
});
