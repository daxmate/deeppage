// 思考过程展示：独立可折叠区块（streaming → done）
import { test, expect } from "./fixtures.mjs";

const TEST_PAGE = `http://127.0.0.1:${process.env.MOCK_PORT}/`;

test.describe("思考过程展示", () => {
  test.beforeEach(async ({ page, setupMockApi, mock }) => {
    // 固定中文，便于断言文案（语言在页面加载前写入 storage）
    await setupMockApi({ language: "zh_CN" });
    await mock.config({ stream: true, failNext: false });
    await page.goto(TEST_PAGE, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("#__dp-btn", { timeout: 15000 });
    await page.click("#__dp-btn");
    await page.waitForSelector("#__dp-panel.__dp-open");
    await expect(page.locator("#__dp-input")).toBeEnabled({ timeout: 15000 });
  });

  test("流式中：head 显示正在思考，body 可见且文本递增", async ({ page, mock }) => {
    await mock.config({
      stream: true,
      reasoningContent: "先看看页面结构，再梳理关键信息，最后给出结论。",
      responseContent: "好。",
      delayMs: 120,
    });
    await page.fill("#__dp-input", "帮我分析这个页面");
    await page.click("#__dp-send");

    const think = page.locator("#__dp-chat .__dp-think");
    await expect(think).toBeVisible({ timeout: 15000 });
    const head = think.locator(".__dp-think-head");
    const body = think.locator(".__dp-think-body");

    await expect(think).toHaveAttribute("data-state", "streaming");
    await expect(head).toContainText("正在思考");
    await expect(body).toBeVisible();
    await expect(body).toContainText("先看看");

    // 文本实时递增
    const firstLen = (await body.textContent()).length;
    await expect
      .poll(async () => (await body.textContent()).length, { timeout: 10000 })
      .toBeGreaterThan(firstLen);

    // 正文开始后自动折叠
    await expect(head).toContainText("已深度思考", { timeout: 15000 });
    await expect(body).toBeHidden();
    await expect(head).toHaveAttribute("aria-expanded", "false");
  });

  test("正文开始：思考区折叠成一行，箭头/展开状态切换", async ({ page, mock }) => {
    await mock.config({
      stream: true,
      reasoningContent: "先想一想。",
      responseContent: "结论：可以。",
      delayMs: 60,
    });
    await page.fill("#__dp-input", "给个结论");
    await page.click("#__dp-send");

    const think = page.locator("#__dp-chat .__dp-think");
    const head = think.locator(".__dp-think-head");
    const body = think.locator(".__dp-think-body");
    const chevron = think.locator(".__dp-think-chevron");

    await expect(head).toContainText("已深度思考", { timeout: 15000 });
    await expect(
      page.locator("#__dp-chat .__dp-msg.__dp-assistant:not([data-msg-type]) .__dp-bubble-content")
    ).toContainText("结论：可以。");
    await expect(body).toBeHidden();
    await expect(head).toHaveAttribute("aria-expanded", "false");

    const collapsedTransform = await chevron.evaluate((el) => getComputedStyle(el).transform);

    // 点击整行展开：保留全文，箭头转向
    await head.click();
    await expect(body).toBeVisible();
    await expect(body).toContainText("先想一想。");
    await expect(head).toHaveAttribute("aria-expanded", "true");
    await expect
      .poll(async () => chevron.evaluate((el) => getComputedStyle(el).transform))
      .not.toBe(collapsedTransform);

    // 再点折叠
    await head.click();
    await expect(body).toBeHidden();
    await expect(head).toHaveAttribute("aria-expanded", "false");
  });

  test("思考结束后显示用时（秒）", async ({ page, mock }) => {
    await mock.config({
      stream: true,
      reasoningContent: "简单想想。",
      responseContent: "OK。",
      delayMs: 80,
    });
    await page.fill("#__dp-input", "随便问问");
    await page.click("#__dp-send");

    const head = page.locator("#__dp-chat .__dp-think-head");
    await expect(head).toContainText("已深度思考", { timeout: 15000 });
    await expect(head).toContainText(/用时 \d+ 秒/);
  });

  test("无 reasoning 的普通回复：不出现思考区块（回归）", async ({ page, mock }) => {
    await mock.config({
      stream: true,
      reasoningContent: "",
      responseContent: "普通回复内容。",
      delayMs: 0,
    });
    await page.fill("#__dp-input", "直接回答");
    await page.click("#__dp-send");

    await expect(
      page.locator("#__dp-chat .__dp-msg.__dp-assistant:not([data-msg-type]) .__dp-bubble-content")
    ).toContainText("普通回复内容。", { timeout: 15000 });
    await expect(page.locator("#__dp-chat .__dp-think")).toHaveCount(0);
  });
});
