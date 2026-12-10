// PDF 接管：顶层 .pdf 导航 → 扩展内置阅读页（pdf.js）+ 同一套聊天面板
import { test, expect } from "./fixtures.mjs";

const MOCK_BASE = `http://127.0.0.1:${process.env.MOCK_PORT}`;
const PDF_URL = `${MOCK_BASE}/paper.pdf`;
const NO_EXT_URL = `${MOCK_BASE}/no-ext-paper`;
const NO_EXT_ATTACHMENT_URL = `${MOCK_BASE}/no-ext-attachment`;
const MARKER = "DeeppagePdfMarker";

async function pdfRuleInstalled(sw) {
  return sw.evaluate(async () => {
    const rules = await chrome.declarativeNetRequest.getDynamicRules();
    const ids = new Set(rules.map((r) => r.id));
    return ids.has(1) && ids.has(2) && ids.has(3);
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

  test("DNR 规则 3 覆盖 arXiv /pdf/ 无后缀地址且不误伤", async ({ sw }) => {
    const result = await sw.evaluate(async () => {
      const rules = await chrome.declarativeNetRequest.getDynamicRules();
      const rule = rules.find((r) => r.id === 3);
      if (!rule) return null;
      const re = new RegExp(
        rule.condition.regexFilter,
        rule.condition.isUrlFilterCaseSensitive ? "" : "i"
      );
      return {
        type: rule.action.type,
        shouldMatch: [
          "https://arxiv.org/pdf/2412.19437",
          "https://www.arxiv.org/pdf/2412.19437v2",
        ].map((u) => re.test(u)),
        shouldNotMatch: [
          "https://arxiv.org/abs/2412.19437",
          "https://example.com/paper.html",
          "https://arxiv.org/pdf/",
        ].map((u) => re.test(u)),
      };
    });
    expect(result).not.toBeNull();
    expect(result.type).toBe("redirect");
    expect(result.shouldMatch).toEqual([true, true]);
    expect(result.shouldNotMatch).toEqual([false, false, false]);
  });

  test("无 .pdf 后缀的 PDF 按 content-type 落到阅读页", async ({ page, extensionId }) => {
    await page.goto(NO_EXT_URL, { waitUntil: "domcontentloaded" }).catch(() => {});

    const viewerPrefix = `chrome-extension://${extensionId}/pdf/viewer.html?file=`;
    await expect.poll(() => page.url(), { timeout: 15000 }).toContain(viewerPrefix);
    await page.waitForSelector("#__dp-btn", { timeout: 15000 });
    // 无后缀时标题回退到 URL 最后一段
    await expect(page.locator("#dpv-title")).toContainText("no-ext-paper");
  });

  test("无后缀 PDF 带 dpnative=1 时不落到阅读页", async ({ page }) => {
    await page.goto(`${NO_EXT_URL}?dpnative=1`, { waitUntil: "domcontentloaded" }).catch(() => {});
    await expect.poll(() => page.url(), { timeout: 15000 }).not.toContain("/pdf/viewer.html");
  });

  test("关闭 pdfViewerEnabled 后不接管无后缀 PDF", async ({ page, sw }) => {
    await sw.evaluate(
      () => new Promise((resolve) => chrome.storage.sync.set({ pdfViewerEnabled: false }, resolve))
    );
    await waitForPdfRule(sw, false);

    await page.goto(NO_EXT_URL, { waitUntil: "domcontentloaded" }).catch(() => {});
    await expect.poll(() => page.url(), { timeout: 15000 }).not.toContain("/pdf/viewer.html");
  });

  test("Content-Disposition: attachment 时走下载不接管", async ({ page }) => {
    const downloadPromise = page.waitForEvent("download", { timeout: 15000 });
    await page.goto(NO_EXT_ATTACHMENT_URL, { waitUntil: "domcontentloaded" }).catch(() => {});
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe("x.pdf");
    await expect(page).not.toHaveURL(/pdf\/viewer\.html/);
  });
});
