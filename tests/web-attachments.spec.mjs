// 附件链路：选择文件 → chip → 上传（multipart + PoW）→ completion 带 ref_file_ids。
import { test, expect, openChatTab } from "./fixtures.mjs";

const MOCK_PORT = process.env.MOCK_PORT;
const TEST_PAGE = "http://127.0.0.1:" + MOCK_PORT + "/";

const PAGE_HTML =
  '<!doctype html><html><head><meta charset="utf-8"><title>DeepSeek Chat</title></head>' +
  "<body><h1>DeepSeek Chat</h1>" +
  '<script>localStorage.setItem("userToken", JSON.stringify({ value: "test-token" }));</script>' +
  "</body></html>";

const SSE_BODY = 'data: {"v":[{"type":"ANSWER","content":"收到附件。"}]}\n\n' + "data: [DONE]\n\n";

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
      return route.fulfill({ json: { code: 0, data: { biz_data: { token: "t" } } } });
    }
    if (pathname === "/api/v0/chat_session/create") {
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
    if (pathname === "/api/v0/file/upload_file") {
      state.uploads.push({
        contentType: request.headers()["content-type"] || "",
        pow: request.headers()["x-ds-pow-response"] || "",
        size: request.headers()["x-file-size"] || "",
      });
      return route.fulfill({ json: { code: 0, data: { biz_data: { id: "file-1" } } } });
    }
    if (pathname === "/api/v0/file/fetch_files") {
      return route.fulfill({
        json: { code: 0, data: { biz_data: { files: [{ id: "file-1", status: "SUCCESS" }] } } },
      });
    }
    if (pathname === "/api/v0/chat/completion") {
      state.bodies.push(JSON.parse(request.postData() || "{}"));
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

test.describe("网页版附件", () => {
  test("选择文件 → chip → 发送带 base64 → completion 带 ref_file_ids", async ({
    context,
    page,
    sw,
  }) => {
    const state = { bodies: [], uploads: [] };
    await installRoutes(context, state);
    await useWebProvider(sw);
    await openChatTab(context);
    await openPanel(page);

    await page.setInputFiles("#__dp-file-input", [
      { name: "note.txt", mimeType: "text/plain", buffer: Buffer.from("hello") },
    ]);
    const chip = page.locator("#__dp-attach-list .__dp-attach-chip");
    await expect(chip).toHaveCount(1);
    await expect(chip).toContainText("note.txt");

    await page.fill("#__dp-input", "看下附件");
    await page.click("#__dp-send");

    await expect(
      page.locator("#__dp-chat .__dp-msg.__dp-assistant:not([data-msg-type]) .__dp-bubble-content")
    ).toContainText("收到附件。", { timeout: 30000 });

    await expect.poll(() => state.uploads.length, { timeout: 10000 }).toBe(1);
    expect(state.uploads[0].contentType).toContain("multipart/form-data");
    expect(state.uploads[0].contentType).toContain("boundary=");
    expect(state.uploads[0].pow).not.toBe("");
    expect(state.uploads[0].size).toBe("5");

    await expect.poll(() => state.bodies.length, { timeout: 10000 }).toBeGreaterThan(0);
    expect(state.bodies[0].ref_file_ids).toEqual(["file-1"]);

    // 发送后 chip 清空；用户气泡显示文件名
    await expect(page.locator("#__dp-attach-list .__dp-attach-chip")).toHaveCount(0);
    await expect(page.locator("#__dp-chat .__dp-msg.__dp-user .__dp-attach-file")).toContainText(
      "note.txt"
    );
  });

  test("超过 5 个附件 → 只保留 5 个并提示", async ({ context, page, sw }) => {
    await installRoutes(context, { bodies: [], uploads: [] });
    await useWebProvider(sw);
    await openChatTab(context);
    await openPanel(page);

    const files = Array.from({ length: 6 }, (_, i) => ({
      name: `f${i}.txt`,
      mimeType: "text/plain",
      buffer: Buffer.from("x"),
    }));
    await page.setInputFiles("#__dp-file-input", files);

    await expect(page.locator("#__dp-attach-list .__dp-attach-chip")).toHaveCount(5);
    await expect(page.locator(".swal2-title")).toContainText(/5 个附件|5 attachments/, {
      timeout: 5000,
    });
  });

  test("超过 20MB → 不加入 chip 并提示", async ({ context, page, sw }) => {
    await installRoutes(context, { bodies: [], uploads: [] });
    await useWebProvider(sw);
    await openChatTab(context);
    await openPanel(page);

    await page.setInputFiles("#__dp-file-input", [
      {
        name: "big.bin",
        mimeType: "application/octet-stream",
        buffer: Buffer.alloc(20 * 1024 * 1024 + 1),
      },
    ]);

    await expect(page.locator("#__dp-attach-list .__dp-attach-chip")).toHaveCount(0);
    await expect(page.locator(".swal2-title")).toContainText(/20 ?MB/, { timeout: 5000 });
  });
});
