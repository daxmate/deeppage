// 选中文本浮动按钮：可见性（背景色）与定位（视口内 + 不与选区重叠）
import { test, expect } from "./fixtures.mjs";

const MOCK_BASE = "http://127.0.0.1:" + process.env.MOCK_PORT;

async function setupPage(page) {
  await page.goto(MOCK_BASE + "/", { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#__dp-btn", { timeout: 15000 });
  // 固定为亮色，避免系统深色模式影响背景色断言
  await page.emulateMedia({ colorScheme: "light" });
  await page.evaluate(() => {
    const top = document.createElement("p");
    top.id = "dp-sel-top";
    top.textContent = "Top paragraph near the viewport edge.";
    document.body.insertBefore(top, document.body.firstChild);

    const spacer = document.createElement("div");
    spacer.style.height = "2400px";

    const bottom = document.createElement("p");
    bottom.id = "dp-sel-bottom";
    bottom.style.width = "360px";
    bottom.textContent =
      "Bottom paragraph with a long sentence so the selection wraps across multiple lines " +
      "in the narrow column, which makes the union rect meaningful for placement.";
    document.body.appendChild(spacer);
    document.body.appendChild(bottom);
  });
}

async function selectAndShow(page, id, align) {
  await page.evaluate(
    ({ id, align }) => {
      const el = document.getElementById(id);
      if (align === "top") {
        const y = window.scrollY + el.getBoundingClientRect().top;
        window.scrollTo(0, Math.max(0, y - 2));
      } else {
        window.scrollTo(0, document.documentElement.scrollHeight);
      }
      const range = document.createRange();
      range.selectNodeContents(el);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, clientX: 50, clientY: 50 }));
    },
    { id, align }
  );
  await expect(page.locator("#__dp-sel-btn.__dp-show")).toBeVisible({ timeout: 5000 });
}

function geometry(page) {
  return page.evaluate(() => {
    const btn = document.getElementById("__dp-sel-btn");
    const b = btn.getBoundingClientRect();
    const range = window.getSelection().getRangeAt(0);
    const s = range.getBoundingClientRect();
    return {
      bg: getComputedStyle(btn).backgroundColor,
      btn: {
        left: b.left,
        top: b.top,
        right: b.right,
        bottom: b.bottom,
        width: b.width,
        height: b.height,
      },
      sel: { left: s.left, top: s.top, right: s.right, bottom: s.bottom },
      vw: window.innerWidth,
      vh: window.innerHeight,
    };
  });
}

function expectVisibleAndInside(g) {
  // 不再是透明幽灵按钮
  expect(g.bg).toBe("rgb(74, 108, 247)");
  expect(g.btn.width).toBeGreaterThan(0);
  expect(g.btn.height).toBeGreaterThan(0);
  // 完整落在视口内
  expect(g.btn.left).toBeGreaterThanOrEqual(0);
  expect(g.btn.top).toBeGreaterThanOrEqual(0);
  expect(g.btn.right).toBeLessThanOrEqual(g.vw + 0.5);
  expect(g.btn.bottom).toBeLessThanOrEqual(g.vh + 0.5);
  // 不与选区矩形重叠
  const overlap =
    g.btn.left < g.sel.right - 0.5 &&
    g.btn.right > g.sel.left + 0.5 &&
    g.btn.top < g.sel.bottom - 0.5 &&
    g.btn.bottom > g.sel.top + 0.5;
  expect(overlap).toBe(false);
}

test.describe("选中文本按钮定位", () => {
  test("按钮可见且不与选区重叠（选区贴顶部 → 放下方）", async ({ page }) => {
    await setupPage(page);
    await selectAndShow(page, "dp-sel-top", "top");
    const g = await geometry(page);
    expectVisibleAndInside(g);
    // 上方空间不足 → 放到选区下方
    expect(g.btn.top).toBeGreaterThanOrEqual(g.sel.bottom - 0.5);
  });

  test("按钮可见且不与选区重叠（选区贴底部 → 放上方）", async ({ page }) => {
    await setupPage(page);
    await selectAndShow(page, "dp-sel-bottom", "bottom");
    const g = await geometry(page);
    expectVisibleAndInside(g);
    // 上方空间充足 → 放到选区上方
    expect(g.btn.bottom).toBeLessThanOrEqual(g.sel.top + 0.5);
  });
});
