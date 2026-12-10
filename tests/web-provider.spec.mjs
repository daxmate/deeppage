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

// 真实流里「思考 → 正文」由 fragments 快照切换片段类型，随后正文增量仍是裸 v。
const SSE_BODY =
  'data: {"v":[{"type":"THINKING","content":"先想一想。"}]}\n\n' +
  'data: {"p":"response/fragments","v":[{"id":2,"type":"THINKING","content":"先想一想。"},{"id":3,"type":"ANSWER","content":"这是"}]}\n\n' +
  'data: {"v":"这是"}\n\n' +
  'data: {"v":"网页版回复。"}\n\n' +
  "data: [DONE]\n\n";

async function installRoutes(context, state) {
  await context.route("https://chat.deepseek.com/**", async (route) => {
    const request = route.request();
    const pathname = new URL(request.url()).pathname;

    if (request.method() === "GET" && (pathname === "/" || pathname === "/index.html")) {
      state.documentLoads = (state.documentLoads || 0) + 1;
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

  test("浮动按钮沿用 DeepSeek logo（deepseek-web 不落到齿轮兜底）", async ({ page, sw }) => {
    await useWebProvider(sw);
    await page.goto(TEST_PAGE, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("#__dp-btn svg path", { timeout: 15000 });

    // DeepSeek logo 的 path 以 M23.748 开头；齿轮兜底以 M19.14 开头
    const d = await page.getAttribute("#__dp-btn svg path", "d");
    expect(d.startsWith("M23.748")).toBe(true);
    await expect(page.locator("#__dp-btn")).toHaveAttribute("title", /DeepSeek 网页版/);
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

  test("已存在的标签页缺 bridge → 自动 reload 一次后对话成功", async ({ context, page, sw }) => {
    const state = { loginRequired: false, loggedOut: false, documentLoads: 0 };
    await installRoutes(context, state);
    await useWebProvider(sw);

    // 先造一个已存在的 chat.deepseek.com 标签页（模拟扩展安装/更新前就开着它）。
    // 用 Playwright 的 page 打开，确保首次加载与后续 reload 都被 route 接住。
    const chatPage = await context.newPage();
    await chatPage.goto("https://chat.deepseek.com/", { waitUntil: "domcontentloaded" });
    const preId = await sw.evaluate(
      () =>
        new Promise((resolve) =>
          chrome.tabs.query({ url: "https://chat.deepseek.com/*" }, (tabs) =>
            resolve(tabs[0] && tabs[0].id)
          )
        )
    );
    expect(preId).toBeGreaterThan(0);
    expect(state.documentLoads).toBeGreaterThanOrEqual(1);

    await openPanel(page);

    // headless 下无法真实卸载 content script，这里把「第一次 connect」模拟成
    // 无接收端（Receiving end does not exist）——正是桥接脚本未注入时的表现。
    await sw.evaluate(() => {
      const original = chrome.tabs.connect.bind(chrome.tabs);
      let first = true;
      chrome.tabs.connect = (tabId, info) => {
        if (!first) return original(tabId, info);
        first = false;
        return {
          name: info && info.name,
          postMessage() {},
          disconnect() {},
          onMessage: { addListener() {} },
          onDisconnect: {
            addListener(fn) {
              setTimeout(fn, 0);
            },
          },
        };
      };
    });

    await page.fill("#__dp-input", "reload 后还能用吗");
    await page.click("#__dp-send");

    await expect(
      page.locator("#__dp-chat .__dp-msg.__dp-assistant:not([data-msg-type]) .__dp-bubble-content")
    ).toContainText("这是网页版回复。", { timeout: 30000 });

    // 连接失败触发 reload，content script 重新注入：文档至少加载两次
    expect(state.documentLoads).toBeGreaterThanOrEqual(2);
    // 复用同一个标签页，没有额外新建
    const tabs = await sw.evaluate(
      () =>
        new Promise((resolve) => chrome.tabs.query({ url: "https://chat.deepseek.com/*" }, resolve))
    );
    expect(tabs.length).toBe(1);
    expect(tabs[0].id).toBe(preId);
    await chatPage.close();
  });
});
