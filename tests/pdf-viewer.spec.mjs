// PDF 接管：顶层 .pdf 导航 → 扩展内置阅读页（pdf.js）+ 同一套聊天面板
import { test, expect } from "./fixtures.mjs";

const MOCK_BASE = `http://127.0.0.1:${process.env.MOCK_PORT}`;
const PDF_URL = `${MOCK_BASE}/paper.pdf`;
const MARKER = "DeeppagePdfMarker";

async function pdfRuleInstalled(sw) {
  return sw.evaluate(async () => {
    const rules = await chrome.declarativeNetRequest.getDynamicRules();
    return rules.some((r) => r.id === 1);
  });
}

async function waitForPdfRule(sw, present) {
  await expect.poll(() => pdfRuleInstalled(sw), { timeout: 15000 }).toBe(present);
}

test.describe("PDF 接管", () => {
  test.beforeEach(async ({ sw }) => {
    // SW 冷启动即创建动态规则；导航前确认规则已生效
    await waitForPdfRule(sw, true);
  });

  test("顶层 .pdf 导航被重定向到内置阅读页", async ({ page, extensionId }) => {
    await page.goto(PDF_URL, { waitUntil: "domcontentloaded" });

    const viewerPrefix = `chrome-extension://${extensionId}/pdf/viewer.html?file=`;
    await expect(page).toHaveURL((url) => String(url).startsWith(viewerPrefix));
    // 悬浮按钮由复用的 createButton() 创建
    await page.waitForSelector("#__dp-btn", { timeout: 15000 });
    await expect(page.locator("#dpv-title")).toContainText("paper.pdf");
  });

  test("面板可用：总结全文带上 PDF 文字作为上下文", async ({ page, setupMockApi, mock }) => {
    await setupMockApi();
    await mock.config({ stream: true, responseContent: "PDF 摘要回复。" });

    await page.goto(PDF_URL, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("#__dp-btn", { timeout: 15000 });
    await page.click("#__dp-btn");
    await page.waitForSelector("#__dp-panel.__dp-open");
    await expect(page.locator("#__dp-input")).toBeEnabled({ timeout: 15000 });
    await expect(page.locator("#__dp-quick-actions")).toBeVisible({ timeout: 15000 });

    await page.locator("#__dp-quick-actions button").first().click(); // 总结全文

    let chatReq;
    await expect(async () => {
      const { requests } = await mock.requests();
      chatReq = requests.find((r) => r.url.includes("/chat/completions"));
      expect(chatReq).toBeTruthy();
    }).toPass({ timeout: 15000 });

    const system = chatReq.body.messages.find((m) => m.role === "system");
    expect(system.content).toContain(MARKER);
    expect(system.content).toContain(PDF_URL);
  });

  test("dpnative=1 后门不被重定向", async ({ page }) => {
    // 允许规则（priority 2）放行；Chrome 原生阅读器或下载都可以，只要不落在阅读页
    await page.goto(`${PDF_URL}?dpnative=1`, { waitUntil: "domcontentloaded" }).catch(() => {});
    await expect.poll(() => page.url(), { timeout: 10000 }).not.toContain("/pdf/viewer.html");
  });

  test("关闭 pdfViewerEnabled 后不接管 .pdf", async ({ page, sw }) => {
    await sw.evaluate(
      () => new Promise((resolve) => chrome.storage.sync.set({ pdfViewerEnabled: false }, resolve))
    );
    await waitForPdfRule(sw, false);

    await page.goto(PDF_URL, { waitUntil: "domcontentloaded" }).catch(() => {});
    await expect.poll(() => page.url(), { timeout: 10000 }).not.toContain("/pdf/viewer.html");
  });
});
