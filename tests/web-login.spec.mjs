// 登录小窗：openWebLogin 复用窗口 / 探测成功关闭并广播；
// 面板收到 LOGIN_REQUIRED 自动弹窗，登录成功后自动重发一次。
import { test, expect, openChatTab } from "./fixtures.mjs";

const MOCK_PORT = process.env.MOCK_PORT;
const TEST_PAGE = "http://127.0.0.1:" + MOCK_PORT + "/";

const PAGE_HTML =
  '<!doctype html><html><head><meta charset="utf-8"><title>DeepSeek Chat</title></head>' +
  "<body><h1>DeepSeek Chat</h1>" +
  '<script>localStorage.setItem("userToken", JSON.stringify({ value: "test-token" }));</script>' +
  "</body></html>";

const SSE_BODY =
  'data: {"v":[{"type":"ANSWER","content":"登录后重发的回复。"}]}\n\n' + "data: [DONE]\n\n";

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
    if (pathname === "/api/v0/users/current") {
      if (state.loggedOut) return route.fulfill({ json: { code: 40003, msg: "INVALID_TOKEN" } });
      return route.fulfill({ json: { code: 0, data: { biz_data: { token: "t" } } } });
    }
    if (pathname === "/api/v0/chat_session/create") {
      if (state.loginRequired)
        return route.fulfill({ json: { code: 40003, msg: "INVALID_TOKEN" } });
      return route.fulfill({
        json: { code: 0, data: { biz_data: { chat_session: { id: "s1" } } } },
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

async function stubWindows(sw) {
  await sw.evaluate(() => {
    globalThis.__dpWin = { create: [], remove: [], update: [] };
    chrome.windows.create = async (opts) => {
      globalThis.__dpWin.create.push(opts);
      return { id: 777 };
    };
    chrome.windows.remove = async (id) => {
      globalThis.__dpWin.remove.push(id);
      return true;
    };
    chrome.windows.update = async (id, info) => {
      globalThis.__dpWin.update.push({ id, ...info });
      return {};
    };
  });
}

async function openPanel(page) {
  await page.goto(TEST_PAGE, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#__dp-btn", { timeout: 15000 });
  await page.click("#__dp-btn");
  await page.waitForSelector("#__dp-panel.__dp-open");
}

test.describe("网页版登录小窗", () => {
  test("openWebLogin：未登录开窗，重复调用复用，探测成功后关闭窗口", async ({ sw }) => {
    await stubWindows(sw);
    await sw.evaluate(() => __DP_WEBLOGIN_TEST__.setProbe(async () => ({ ok: false })));

    const first = await sw.evaluate(() => __DP_WEBLOGIN_TEST__.open());
    expect(first.started).toBe(true);
    const created = await sw.evaluate(() => __dpWin.create);
    expect(created).toHaveLength(1);
    expect(created[0].url).toBe("https://chat.deepseek.com/");
    expect(created[0].type).toBe("popup");
    expect(created[0].width).toBe(480);
    expect(created[0].height).toBe(760);

    const second = await sw.evaluate(() => __DP_WEBLOGIN_TEST__.open());
    expect(second.reused).toBe(true);
    expect(await sw.evaluate(() => __dpWin.create.length)).toBe(1);
    expect(await sw.evaluate(() => __dpWin.update.length)).toBe(1);

    // 轮询周期 2s：探测成功后必须关窗，且只关一次
    await sw.evaluate(() => __DP_WEBLOGIN_TEST__.setProbe(async () => ({ ok: true })));
    await expect.poll(() => sw.evaluate(() => __dpWin.remove.length), { timeout: 8000 }).toBe(1);
    expect(await sw.evaluate(() => __dpWin.remove[0])).toBe(777);
  });

  test("openWebLogin：已登录直接返回 already，不开窗", async ({ sw }) => {
    await stubWindows(sw);
    await sw.evaluate(() => __DP_WEBLOGIN_TEST__.setProbe(async () => ({ ok: true })));
    const res = await sw.evaluate(() => __DP_WEBLOGIN_TEST__.open());
    expect(res.already).toBe(true);
    expect(await sw.evaluate(() => __dpWin.create.length)).toBe(0);
  });

  test("发送遇到 LOGIN_REQUIRED → 自动弹窗；登录成功后面板自动重发一次", async ({
    context,
    page,
    sw,
  }) => {
    // 先以已登录状态打开面板（可输入），随后模拟会话过期
    const state = { loginRequired: false, loggedOut: false };
    await installRoutes(context, state);
    await useWebProvider(sw);
    await stubWindows(sw);
    await openChatTab(context);

    await openPanel(page);
    await expect(page.locator("#__dp-input")).toBeEnabled({ timeout: 15000 });

    state.loginRequired = true;
    state.loggedOut = true;
    await page.fill("#__dp-input", "登录后请重发我");
    await page.click("#__dp-send");

    // 发送返回 LOGIN_REQUIRED → 自动弹登录窗
    await expect.poll(() => sw.evaluate(() => __dpWin.create.length), { timeout: 8000 }).toBe(1);
    await expect(page.locator("#__dp-login-notice")).toBeVisible();

    // 小窗里完成登录：轮询探测成功 → 关窗 + 广播 → 面板自动重发一次
    state.loggedOut = false;
    state.loginRequired = false;
    await expect.poll(() => sw.evaluate(() => __dpWin.remove.length), { timeout: 8000 }).toBe(1);
    await expect(page.locator("#__dp-login-notice")).toBeHidden({ timeout: 5000 });
    await expect(page.locator("#__dp-input")).toBeEnabled({ timeout: 5000 });
    await expect(
      page.locator("#__dp-chat .__dp-msg.__dp-assistant:not([data-msg-type]) .__dp-bubble-content")
    ).toContainText("登录后重发的回复。", { timeout: 30000 });
    // 只重发一次：用户气泡只有一条
    await expect(page.locator("#__dp-chat .__dp-msg.__dp-user")).toHaveCount(1);
  });
});
