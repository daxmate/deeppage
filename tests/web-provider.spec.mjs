// deepseek-web E2E：用 context.route 伪造 chat.deepseek.com 页面与内部接口，
// 验证「隐藏标签页 + MAIN world bridge + 侧边栏流式输出」整条链路。
import { test, expect } from "./fixtures.mjs";

const MOCK_PORT = process.env.MOCK_PORT;
const TEST_PAGE = "http://127.0.0.1:" + MOCK_PORT + "/";

const PAGE_HTML =
  '<!doctype html><html><head><meta charset="utf-8"><title>DeepSeek Chat</title></head>' +
  "<body><h1>DeepSeek Chat</h1>" +
  '<script>localStorage.setItem("userToken", JSON.stringify({ value: "test-token" }));</script>' +
  "</body></html>";

const SSE_BODY =
  'data: {"v":[{"type":"THINKING","content":"先想一想。"}]}\n\n' +
  'data: {"v":"这是"}\n\n' +
  'data: {"v":"网页版回复。"}\n\n' +
  "data: [DONE]\n\n";

async function installRoutes(context, state) {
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
    if (pathname === "/api/v0/users/current" && request.method() === "GET") {
      if (state.loggedOut) return route.fulfill({ json: { code: 40003, msg: "INVALID_TOKEN" } });
      return route.fulfill({
        json: { code: 0, msg: "", data: { biz_data: { token: "test-token" } } },
      });
    }
    if (pathname === "/api/v0/chat_session/create") {
      if (state.loginRequired)
        return route.fulfill({ json: { code: 40003, msg: "INVALID_TOKEN" } });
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

test.describe("deepseek-web 网页版", () => {
  test("隐藏标签页承载会话 → 侧边栏流式显示回复", async ({ context, page, sw }) => {
    const state = { loginRequired: false, loggedOut: false };
    await installRoutes(context, state);
    await useWebProvider(sw);
    await openPanel(page);

    await page.fill("#__dp-input", "总结这个页面");
    await page.click("#__dp-send");

    await expect(
      page.locator("#__dp-chat .__dp-msg.__dp-assistant:not([data-msg-type]) .__dp-bubble-content")
    ).toContainText("这是网页版回复。", { timeout: 30000 });
    // 结束后无 loading 残留
    await expect(page.locator("#__dp-chat .__dp-loading")).toHaveCount(0);
    // 隐藏标签页已建立
    const tabs = await sw.evaluate(
      () =>
        new Promise((resolve) => chrome.tabs.query({ url: "https://chat.deepseek.com/*" }, resolve))
    );
    expect(tabs.length).toBeGreaterThanOrEqual(1);
  });

  test("上游返回 40003 → 侧边栏显示需要登录而不是卡死", async ({ context, page, sw }) => {
    const state = { loginRequired: true, loggedOut: false };
    await installRoutes(context, state);
    await useWebProvider(sw);
    await openPanel(page);

    await page.fill("#__dp-input", "你好");
    await page.click("#__dp-send");

    const lastAssistant = page
      .locator("#__dp-chat .__dp-msg.__dp-assistant:not([data-msg-type]) .__dp-bubble-content")
      .last();
    await expect(lastAssistant).toContainText("chat.deepseek.com", { timeout: 30000 });
    // 没有卡在 loading
    await expect(page.locator("#__dp-chat .__dp-loading")).toHaveCount(0);
    // 输入框仍可用，可再次发送
    await expect(page.locator("#__dp-input")).toBeEnabled();
  });

  test("options：选中网页版隐藏 API Key，检查登录显示已登录", async ({ context, page, sw }) => {
    const state = { loginRequired: false, loggedOut: false };
    await installRoutes(context, state);
    await useWebProvider(sw);

    await page.goto("chrome-extension://" + new URL(sw.url()).host + "/options/options.html", {
      waitUntil: "domcontentloaded",
    });
    await page.locator("#apiProvider option").first().waitFor({ state: "attached" });
    await page.selectOption("#apiProvider", "deepseek-web");

    await expect(page.locator("#web-login-row")).toBeVisible();
    await expect(page.locator("#api-key-row")).toBeHidden();

    await page.click("#webLoginBtn");
    await expect(page.locator("#webLoginResult span")).toContainText(/Logged in|已登录/, {
      timeout: 30000,
    });
  });

  test("options：未登录时检查登录显示需要登录提示", async ({ context, page, sw }) => {
    const state = { loginRequired: false, loggedOut: true };
    await installRoutes(context, state);
    await useWebProvider(sw);

    await page.goto("chrome-extension://" + new URL(sw.url()).host + "/options/options.html", {
      waitUntil: "domcontentloaded",
    });
    await page.locator("#apiProvider option").first().waitFor({ state: "attached" });
    await page.selectOption("#apiProvider", "deepseek-web");

    await page.click("#webLoginBtn");
    await expect(page.locator("#webLoginResult span")).toContainText(/chat\.deepseek\.com/, {
      timeout: 30000,
    });
  });
});
