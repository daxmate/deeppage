// Options 页测试：只剩 DeepSeek 网页版（收费 provider / API-only 参数全部隐藏）
import { test, expect } from "./fixtures.mjs";

// 在页面脚本执行前替换 chrome.runtime.sendMessage：
// - 记录面板/设置页发出的动作
// - webProviderProbe 返回可控登录态（避免测试真的去开 chat.deepseek.com 登录窗）
async function stubRuntime(page, { probeOk = false } = {}) {
  await page.addInitScript((ok) => {
    window.__dpSent = [];
    window.__dpProbeOk = ok;
    const original = chrome.runtime.sendMessage.bind(chrome.runtime);
    chrome.runtime.sendMessage = function (msg, callback) {
      const action = msg && msg.action;
      window.__dpSent.push(action);
      let result = { ok: true };
      if (action === "webProviderProbe") result = { ok: window.__dpProbeOk };
      if (action === "openWebLogin") result = { ok: true };
      if (typeof callback === "function") {
        setTimeout(() => callback(result), 0);
        return undefined;
      }
      return Promise.resolve(result);
    };
    // 保留原始实现供其它未知动作使用（当前 options 页不需要）
    void original;
  }, probeOk);
}

async function gotoOptions(page, extensionId) {
  await page.goto(`chrome-extension://${extensionId}/options/options.html`, {
    waitUntil: "domcontentloaded",
  });
  await page.locator("#apiProvider option").first().waitFor({ state: "attached", timeout: 15000 });
}

test.describe("Options 页（仅网页版）", () => {
  test("提供商下拉只剩 DeepSeek 网页版", async ({ extensionId, page }) => {
    await stubRuntime(page);
    await gotoOptions(page, extensionId);

    const values = await page
      .locator("#apiProvider option")
      .evaluateAll((els) => els.map((el) => el.value));
    expect(values).toEqual(["deepseek-web"]);
  });

  test("API-only 区块全部不可见，本地参数仍可见", async ({ extensionId, page }) => {
    await stubRuntime(page);
    await gotoOptions(page, extensionId);

    for (const id of [
      "api-endpoint-group",
      "stream-output-row",
      "temperature-row",
      "max-tokens-row",
      "advanced-group",
    ]) {
      await expect(page.locator("#" + id)).toBeHidden();
    }
    await expect(page.locator("#max-rounds")).toBeVisible();
    await expect(page.locator("#max-context-len")).toBeVisible();
    await expect(page.locator("#web-login-row")).toBeVisible();
    // toggle 的 checkbox 视觉隐藏（由 .toggle-slider 呈现），只断言节点存在
    await expect(page.locator("#web-thinking-toggle")).toBeAttached();
    await expect(page.locator("#web-search-toggle")).toBeAttached();
  });

  test("两个开关：默认值正确并持久化到 storage.sync", async ({ extensionId, page, sw }) => {
    await stubRuntime(page);
    await gotoOptions(page, extensionId);

    await expect(page.locator("#web-thinking-toggle")).toBeChecked();
    await expect(page.locator("#web-search-toggle")).not.toBeChecked();

    await page.locator("#web-search-toggle").evaluate((el) => {
      el.checked = true;
      el.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await page.locator("#web-thinking-toggle").evaluate((el) => {
      el.checked = false;
      el.dispatchEvent(new Event("change", { bubbles: true }));
    });

    await expect(async () => {
      const stored = await sw.evaluate(
        () =>
          new Promise((resolve) =>
            chrome.storage.sync.get(["webThinkingEnabled", "webSearchEnabled"], resolve)
          )
      );
      expect(stored.webSearchEnabled).toBe(true);
      expect(stored.webThinkingEnabled).toBe(false);
    }).toPass({ timeout: 5000 });
  });

  test("未登录加载 → 自动请求打开登录小窗（每页一次）", async ({ extensionId, page }) => {
    await stubRuntime(page, { probeOk: false });
    await gotoOptions(page, extensionId);

    await expect
      .poll(() => page.evaluate(() => window.__dpSent.filter((a) => a === "openWebLogin").length))
      .toBe(1);
    // 不会因为后续渲染重复弹窗
    await page.waitForTimeout(800);
    expect(
      await page.evaluate(() => window.__dpSent.filter((a) => a === "openWebLogin").length)
    ).toBe(1);
  });

  test("已登录加载 → 不弹登录窗，按钮显示已登录", async ({ extensionId, page }) => {
    await stubRuntime(page, { probeOk: true });
    await gotoOptions(page, extensionId);

    await expect(page.locator("#webLoginBtn")).toContainText(/Logged in|已登录/);
    expect(
      await page.evaluate(() => window.__dpSent.filter((a) => a === "openWebLogin").length)
    ).toBe(0);
  });

  test("快速操作按钮：添加/删除卡片", async ({ extensionId, page }) => {
    await stubRuntime(page);
    await gotoOptions(page, extensionId);

    await page.click('.option-tab[data-tab="quick"]');
    await page.waitForSelector("#btn-add", { timeout: 5000 });

    const before = await page.locator(".action-card").count();
    await page.click("#btn-add");
    await expect(page.locator(".action-card")).toHaveCount(before + 1);

    await page.locator(".action-card").last().locator(".action-card-label-input").fill("测试按钮");
    await page.locator(".action-card").last().locator(".fld-prompt").fill("测试 prompt");
    await page.locator(".action-card").last().locator(".action-card-del").click();
    await expect(page.locator(".action-card")).toHaveCount(before);
  });

  test("Custom System Prompt placeholder 跟随语言", async ({ extensionId, page }) => {
    await stubRuntime(page);
    await gotoOptions(page, extensionId);

    const placeholderEn = await page.locator("#custom-system-prompt").getAttribute("placeholder");
    expect(placeholderEn).toContain("Think step by step");

    await page.click('.option-tab[data-tab="appearance"]');
    await page.waitForSelector('#tab-appearance:not([style*="display: none"])', { timeout: 5000 });
    await page.selectOption("#language-select", "zh_CN");
    await expect(async () => {
      const p = await page.locator("#custom-system-prompt").getAttribute("placeholder");
      expect(p).toContain("请一步步思考");
    }).toPass({ timeout: 10000 });
  });
});
