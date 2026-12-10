// DeepPage 测试共享 fixtures：扩展 context + mock server 控制
import { test as base, chromium } from "playwright/test";

const EXT_PATH = process.env.EXT_PATH;
const MOCK_PORT = process.env.MOCK_PORT;
const MOCK_BASE = `http://127.0.0.1:${MOCK_PORT}`;

// 扩展 context fixture（每次测试独立临时 profile）
export const test = base.extend({
  context: async ({}, use) => {
    const context = await chromium.launchPersistentContext("", {
      headless: false,
      viewport: { width: 1600, height: 1000 },
      args: [
        "--headless=new",
        // 诊断开关：把 chat.deepseek.com 解析到 0.0.0.0，验证测试不依赖真实上游
        ...(process.env.DP_TEST_BLACKHOLE
          ? ["--host-resolver-rules=MAP chat.deepseek.com 0.0.0.0"]
          : []),
        `--disable-extensions-except=${EXT_PATH}`,
        `--load-extension=${EXT_PATH}`,
        "--no-first-run",
        "--no-default-browser-check",
        "--autoplay-policy=no-user-gesture-required",
      ],
    });
    await use(context);
    await context.close();
  },

  // 扩展 ID（从 service worker 解析）
  extensionId: async ({ context }, use) => {
    let worker = context.serviceWorkers()[0];
    if (!worker) worker = await context.waitForEvent("serviceworker", { timeout: 15000 });
    await use(new URL(worker.url()).host);
  },

  // service worker（用于设置 chrome.storage / mock fetch）
  sw: async ({ context }, use) => {
    let worker = context.serviceWorkers()[0];
    if (!worker) worker = await context.waitForEvent("serviceworker", { timeout: 15000 });
    await use(worker);
  },

  // 配置扩展指向 mock server（custom provider + 本地 baseUrl）
  setupMockApi: async ({ sw }, use) => {
    // 生产代码已把收费 provider 全部回落到网页版；mock API 用例需要显式打开测试口子
    await sw.evaluate(() => {
      globalThis.__DP_TEST_ALLOW_HIDDEN_PROVIDER__ = true;
    });
    const apply = async (extra = {}) => {
      await sw.evaluate(
        ({ base, extra }) =>
          new Promise((resolve) => {
            chrome.storage.sync.set(
              {
                apiProvider: "custom",
                apiBaseUrl: base,
                apiType: "openai",
                apiModel: "mock-model",
                ...extra,
              },
              () => {
                // 🔒 API Key 仅本地保存（与扩展新行为一致）
                chrome.storage.local.set({ apiKey: "***" }, resolve);
              }
            );
          }),
        { base: MOCK_BASE, extra }
      );
    };
    await use(apply);
  },

  // mock server 控制（设置响应/读请求记录）
  mock: async ({}, use) => {
    const api = {
      config: (cfg) =>
        fetch(`${MOCK_BASE}/__mock/config`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(cfg),
        }),
      requests: async () => (await fetch(`${MOCK_BASE}/__mock/requests`)).json(),
      reset: () => fetch(`${MOCK_BASE}/__mock/reset`, { method: "POST" }),
    };
    await api.reset();
    await use(api);
    await api.reset();
  },
});

// 预置一个 chat.deepseek.com 标签页（由 Playwright 自己创建）。
//
// 为什么需要：context.route() 只能拦到「Playwright 已知的 page」。扩展用
// chrome.tabs.create 自建的隐藏标签页，其首个 document 请求在 Playwright 挂上
// 路由之前就可能已经发出（Linux CI 上实测必现），于是会打到真实站点 —— 未登录
// 时 bridge 直接回 LOGIN_REQUIRED，用例就挂在「需要登录 chat.deepseek.com」。
// 预先开好标签页后，扩展的 ensureTab 会复用它（真实用户也是这个状态：登录着的
// chat.deepseek.com 开着），标签页的路由一定已就绪。
export async function openChatTab(context, url = "https://chat.deepseek.com/") {
  const chatPage = await context.newPage();
  await chatPage.goto(url, { waitUntil: "domcontentloaded" });
  return chatPage;
}

export { expect } from "playwright/test";
