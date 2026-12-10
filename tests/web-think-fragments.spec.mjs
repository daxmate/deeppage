// 回归：① 网页版真实片段类型 THINK/ANSWER 的通道判定（含无 type 续写）；
// ② 旧 quickActions 快照（缺 id + emoji label）的归一化与图标渲染。
import path from "node:path";
import { test, expect } from "./fixtures.mjs";

const MOCK_PORT = process.env.MOCK_PORT;
const TEST_PAGE = "http://127.0.0.1:" + MOCK_PORT + "/";
const MAIN_PATH = path.resolve(process.cwd(), "content/web-bridge/main.js");
const QUICK_PATH = path.resolve(process.cwd(), "js/quick-actions.js");

async function loadScripts(page) {
  await page.goto(TEST_PAGE, { waitUntil: "domcontentloaded" });
  await page.addScriptTag({ path: MAIN_PATH });
  await page.addScriptTag({ path: QUICK_PATH });
  await page.waitForFunction(
    () =>
      !!(window.__DP_WEB_MAIN__ && window.__DP_WEB_MAIN__.__test && window.normalizeQuickActions)
  );
}

function interpretEvents(page, events) {
  return page.evaluate((list) => {
    const api = window.__DP_WEB_MAIN__.__test;
    const out = [];
    const sink = (text, kind) => out.push({ text, kind: kind || "text" });
    for (const ev of list) api.interpretEvent(ev, sink);
    return out;
  }, events);
}

const DEFAULTS = [
  { id: "summarize", label: "总结全文", prompt: "p1", thinking: "off" },
  { id: "outline", label: "提炼要点", prompt: "p2", thinking: "off" },
  { id: "translate", label: "翻译", prompt: "p3", thinking: "off" },
];

test.describe("网页版思考片段通道", () => {
  test("THINK 短类型走 thinking 通道", async ({ page }) => {
    await loadScripts(page);
    const out = await interpretEvents(page, [
      { p: "response/fragments", v: [{ type: "THINK", content: "先想" }] },
    ]);
    expect(out).toEqual([{ text: "先想", kind: "thinking" }]);
  });

  test("ANSWER 短类型走正文通道", async ({ page }) => {
    await loadScripts(page);
    const out = await interpretEvents(page, [
      { p: "response/fragments", v: [{ type: "ANSWER", content: "答" }] },
    ]);
    expect(out).toEqual([{ text: "答", kind: "text" }]);
  });

  test("无 type 续写继承上一片段类别，ANSWER 之后切回正文", async ({ page }) => {
    await loadScripts(page);
    const out = await interpretEvents(page, [
      { p: "response/fragments", v: [{ type: "THINK", content: "甲" }] },
      { p: "response/fragments/-1/content", v: "乙" },
      { p: "response/fragments", v: [{ type: "ANSWER", content: "丙" }] },
      { p: "response/fragments/-1/content", v: "丁" },
    ]);
    expect(out).toEqual([
      { text: "甲", kind: "thinking" },
      { text: "乙", kind: "thinking" },
      { text: "丙", kind: "text" },
      { text: "丁", kind: "text" },
    ]);
  });

  test("THINKING / REASONING 长类型仍走 thinking（回归）", async ({ page }) => {
    await loadScripts(page);
    const out = await interpretEvents(page, [
      { p: "response/fragments", v: [{ type: "THINKING", content: "长名" }] },
      { p: "response/fragments", v: [{ type: "REASONING", content: "推理" }] },
    ]);
    expect(out).toEqual([
      { text: "长名", kind: "thinking" },
      { text: "推理", kind: "thinking" },
    ]);
  });
});

test.describe("快捷动作快照归一化", () => {
  test("老快照补 id、去 emoji 前缀、按 prompt 判定 thinking", async ({ page }) => {
    await loadScripts(page);
    const result = await page.evaluate(
      ({ stored, defaults }) => window.normalizeQuickActions(stored, defaults),
      {
        stored: [
          // 未改动的默认动作 → off
          { label: "📝 总结全文", prompt: "p1" },
          // label 命中默认但 prompt 被改过 → default，跟随全局
          { label: "🎯 提炼要点", prompt: "用户改写过的 prompt" },
        ],
        defaults: DEFAULTS,
      }
    );
    expect(result).toEqual([
      { id: "summarize", label: "总结全文", prompt: "p1", thinking: "off" },
      {
        id: "outline",
        label: "提炼要点",
        prompt: "用户改写过的 prompt",
        thinking: "default",
      },
    ]);
  });

  test("按 label 匹配 outline / translate；自定义 label 也有合法 id", async ({ page }) => {
    await loadScripts(page);
    const result = await page.evaluate(
      ({ stored, defaults }) => window.normalizeQuickActions(stored, defaults),
      {
        stored: [
          { label: "🎯 提炼要点", prompt: "a" },
          { label: "🌐 翻译", prompt: "b" },
        ],
        defaults: DEFAULTS,
      }
    );
    expect(result.map((a) => a.id)).toEqual(["outline", "translate"]);
    expect(result.map((a) => a.label)).toEqual(["提炼要点", "翻译"]);

    // 用户自定义 label：无 label 可匹配时按下标取默认 id，绝不为 undefined
    const custom = await page.evaluate(
      ({ stored, defaults }) => window.normalizeQuickActions(stored, defaults),
      { stored: [{ label: "我的总结", prompt: "c" }], defaults: DEFAULTS }
    );
    expect(custom[0].label).toBe("我的总结");
    expect(typeof custom[0].id).toBe("string");
    expect(custom[0].id.length).toBeGreaterThan(0);
  });

  test("结果幂等（重复调用稳定）", async ({ page }) => {
    await loadScripts(page);
    const result = await page.evaluate(
      ({ stored, defaults }) => {
        const once = window.normalizeQuickActions(stored, defaults);
        const twice = window.normalizeQuickActions(once, defaults);
        return { once, twice };
      },
      {
        stored: [
          { label: "📝 总结全文", prompt: "x" },
          { label: "自定义", prompt: "y" },
        ],
        defaults: DEFAULTS,
      }
    );
    expect(result.twice).toEqual(result.once);
  });

  test("老快照渲染：三个按钮图标互不相同且不含扳手路径", async ({ page, setupMockApi }) => {
    await setupMockApi({
      language: "zh_CN",
      quickActions: [
        { label: "📝 总结全文", prompt: "x" },
        { label: "🎯 提炼要点", prompt: "y" },
        { label: "🌐 翻译", prompt: "z" },
      ],
      quickActionsLang: "zh_CN",
    });
    await page.goto(TEST_PAGE, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("#__dp-btn", { timeout: 15000 });
    await page.click("#__dp-btn");
    await page.waitForSelector("#__dp-quick-actions button");

    const labels = await page.locator("#__dp-quick-actions button").allTextContents();
    expect(labels).toEqual(["总结全文", "提炼要点", "翻译"]);

    const icons = await page.$$eval("#__dp-quick-actions button .__dp-quick-icon", (nodes) =>
      nodes.map((n) => n.innerHTML)
    );
    expect(icons).toHaveLength(3);
    expect(new Set(icons).size).toBe(3);
    const WRENCH = "M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0";
    expect(icons.some((svg) => svg.includes(WRENCH))).toBe(false);
  });
});
