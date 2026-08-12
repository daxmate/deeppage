// DeepPage — 站点黑名单 e2e
// mock 页面跑在 127.0.0.1 上，天然用于测试本地地址黑名单
// 覆盖：命中黑名单不显示 UI / 移除规则实时恢复 / 加回规则实时销毁
import { test, expect } from "./fixtures.mjs";

const MOCK_BASE = `http://127.0.0.1:${process.env.MOCK_PORT}`;

function setBlockedSites(sw, list) {
  return sw.evaluate(
    (sites) => new Promise((resolve) => chrome.storage.sync.set({ blockedSites: sites }, resolve)),
    list
  );
}

test("黑名单命中：按钮不出现；移除后实时出现；再加回实时消失", async ({ context, sw }) => {
  // 1) 先禁 127.0.0.1（mock 页面域名）
  await setBlockedSites(sw, ["127.0.0.1"]);

  const page = await context.newPage();
  await page.goto(MOCK_BASE + "/", { waitUntil: "domcontentloaded" });

  // 注入后不创建任何 UI（等待注入完成，按钮仍稳定不存在）
  await page.waitForTimeout(1500);
  await expect(page.locator("#__dp-btn")).toHaveCount(0);
  await expect(page.locator("#__dp-panel")).toHaveCount(0);
  await expect(page.locator("#__dp-sel-btn")).toHaveCount(0);

  // 2) 从黑名单移除 → 按钮实时出现（无需刷新页面）
  await setBlockedSites(sw, []);
  await page.waitForSelector("#__dp-btn", { timeout: 10000 });

  // 3) 再加回黑名单 → 按钮实时消失
  await setBlockedSites(sw, ["127.0.0.1"]);
  await expect(page.locator("#__dp-btn")).toHaveCount(0, { timeout: 10000 });
  await expect(page.locator("#__dp-panel")).toHaveCount(0, { timeout: 10000 });
});

test("黑名单不影响其他页面（未命中域名正常显示）", async ({ context, sw }) => {
  await setBlockedSites(sw, ["localhost"]);

  const page = await context.newPage();
  // 页面本身跑在 127.0.0.1，规则只禁 localhost → 按钮应正常出现
  await page.goto(MOCK_BASE + "/", { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#__dp-btn", { timeout: 10000 });
});
