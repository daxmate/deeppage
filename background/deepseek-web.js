// ==============================================
// DeepPage — deepseek-web transport
// 用隐藏标签页承载 chat.deepseek.com：cookie / localStorage 只有页面上下文可用，
// 因此 SW 只做「找标签页 + 建 port + 收发消息」。
// 页面侧见 content/web-bridge/{main,bridge}.js。
// ==============================================

const PORT_NAME = "deepseek-web";
const HOME_URL = "https://chat.deepseek.com/";
const TAB_READY_TIMEOUT_MS = 30000;
const IDLE_TIMEOUT_MS = 120000;

export class WebProviderError extends Error {
  constructor(code, message) {
    super(message || code);
    this.name = "WebProviderError";
    this.code = code;
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let cachedTabId = null;
// 同一标签页同一时刻只跑一个 chat（页面侧还有一层串行兜底）
let chatChain = Promise.resolve();
let seq = 0;

function log(...args) {
  console.log("[DeepPage][web]", ...args);
}

async function findExistingTab() {
  const tabs = await chrome.tabs.query({ url: "https://chat.deepseek.com/*" });
  const tab = tabs.find((t) => t && t.id !== undefined && t.id !== null && !t.discarded);
  return tab || null;
}

async function waitForTabReady(tabId) {
  const deadline = Date.now() + TAB_READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    let tab;
    try {
      tab = await chrome.tabs.get(tabId);
    } catch {
      throw new WebProviderError("NO_TAB", "tab closed");
    }
    if (tab.status === "complete") return tab;
    await sleep(200);
  }
  throw new WebProviderError("NO_TAB", "tab load timeout");
}

// 复用已打开的 chat.deepseek.com 标签页；没有就建一个隐藏标签页
export async function ensureTab() {
  if (cachedTabId !== null) {
    try {
      const tab = await chrome.tabs.get(cachedTabId);
      if (tab && typeof tab.url === "string" && tab.url.startsWith("https://chat.deepseek.com")) {
        return cachedTabId;
      }
    } catch {
      // tab 已关闭，重建
    }
    cachedTabId = null;
  }
  const existing = await findExistingTab();
  if (existing) {
    cachedTabId = existing.id;
    return cachedTabId;
  }
  log("creating hidden tab");
  const created = await chrome.tabs.create({ url: HOME_URL, active: false });
  cachedTabId = created.id;
  await waitForTabReady(cachedTabId);
  return cachedTabId;
}

function connectPort(tabId) {
  try {
    return chrome.tabs.connect(tabId, { name: PORT_NAME });
  } catch (err) {
    throw new WebProviderError("NO_TAB", err.message);
  }
}

// 发一条指令并等待页面回 done/error/probe-result
function requestFromPage(tabId, message, { onDelta, onThinking, signal } = {}) {
  return new Promise((resolve, reject) => {
    let port;
    try {
      port = connectPort(tabId);
    } catch (err) {
      reject(err);
      return;
    }

    let settled = false;
    let idleTimer = null;

    const cleanup = () => {
      if (idleTimer) clearTimeout(idleTimer);
      try {
        port.disconnect();
      } catch {
        // ignore
      }
    };
    const finish = (err, value) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (err) reject(err);
      else resolve(value);
    };
    const armIdle = () => {
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = setTimeout(
        () => finish(new WebProviderError("UPSTREAM_ERROR", "page idle timeout")),
        IDLE_TIMEOUT_MS
      );
    };

    const onAbort = () => {
      try {
        port.postMessage({ op: "abort", id: message.id });
      } catch {
        // ignore
      }
      finish(new WebProviderError("ABORTED"));
    };
    if (signal) {
      if (signal.aborted) {
        finish(new WebProviderError("ABORTED"));
        return;
      }
      signal.addEventListener("abort", onAbort, { once: true });
    }

    port.onDisconnect.addListener(() => {
      // 页面刷新 / 标签页关闭 / bridge 未注入
      const lastError = chrome.runtime.lastError;
      finish(new WebProviderError("NO_TAB", lastError && lastError.message));
    });

    port.onMessage.addListener((msg) => {
      if (!msg || msg.id !== message.id) return;
      armIdle();
      switch (msg.op) {
        case "delta":
          if (msg.thinking) {
            if (onThinking) onThinking(msg.thinking);
          } else if (msg.text) {
            if (onDelta) onDelta(msg.text);
          }
          break;
        case "done":
          finish(null, { ok: true });
          break;
        case "error":
          finish(new WebProviderError(msg.code || "UPSTREAM_ERROR", msg.message));
          break;
        case "probe-result":
          finish(null, msg);
          break;
        default:
          break;
      }
    });

    armIdle();
    try {
      port.postMessage(message);
    } catch (err) {
      finish(new WebProviderError("NO_TAB", err.message));
    }
  });
}

// 侧边栏流式对话入口：返回 Promise，onDelta/onThinking 逐个回收文本
export function streamWebChat({ prompt, thinking, onDelta, onThinking, signal }) {
  const run = async () => {
    const tabId = await ensureTab();
    const id = "w" + Date.now().toString(36) + "-" + ++seq;
    log("chat start", id, "promptLen", prompt.length);
    await requestFromPage(
      tabId,
      { op: "chat", id, prompt, thinking: thinking !== false },
      { onDelta, onThinking, signal }
    );
    log("chat done", id);
  };
  // 队列：前一个 chat 无论成功失败，都让下一个继续
  const task = chatChain.then(run, run);
  chatChain = task.catch(() => {});
  return task;
}

// 设置页「检查登录」：不轮询，只在用户点击时查一次
export async function probeWebLogin() {
  const run = async () => {
    const tabId = await ensureTab();
    const id = "p" + Date.now().toString(36) + "-" + ++seq;
    const result = await requestFromPage(tabId, { op: "probe", id });
    return { ok: result.ok === true, code: result.code, message: result.message };
  };
  const task = chatChain.then(run, run);
  chatChain = task.catch(() => {});
  return task;
}
