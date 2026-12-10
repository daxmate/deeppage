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
// 附件上传单独排队，避免多条消息同时抢 PoW / 同一个标签页
let uploadChain = Promise.resolve();
let seq = 0;

function log(...args) {
  console.log("[DeepPage][web]", ...args);
}

async function findExistingTab() {
  const tabs = await chrome.tabs.query({ url: "https://chat.deepseek.com/*" });
  // 已丢弃（discarded）的标签页也复用：连接会失败，随后 reload 唤醒它
  const tab = tabs.find((t) => t && t.id !== undefined && t.id !== null);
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

// 等待 reload 真正完成：先看到 loading（新文档），再等到 complete。
// trigger 在监听器就绪后调用（chrome.tabs.reload），避免错过 loading 事件。
function waitForTabReload(tabId, trigger) {
  return new Promise((resolve, reject) => {
    let sawLoading = false;
    let done = false;
    const timer = setTimeout(() => finish(new Error("reload timeout")), TAB_READY_TIMEOUT_MS);
    const listener = (id, info) => {
      if (id !== tabId) return;
      if (info.status === "loading") sawLoading = true;
      if (info.status === "complete" && sawLoading) finish(null);
    };
    const finish = (err) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(listener);
      if (err) reject(new WebProviderError("NO_TAB", err.message));
      else resolve();
    };
    chrome.tabs.onUpdated.addListener(listener);
    Promise.resolve()
      .then(trigger)
      .catch((err) => finish(err));
    // 兜底轮询：万一错过 loading 事件
    (async () => {
      while (!done) {
        await sleep(250);
        try {
          const tab = await chrome.tabs.get(tabId);
          if (tab.status === "loading") sawLoading = true;
          if (tab.status === "complete" && sawLoading) return finish(null);
        } catch (err) {
          return finish(err);
        }
      }
    })();
  });
}

async function reloadTabAndWait(tabId) {
  await waitForTabReload(tabId, () => chrome.tabs.reload(tabId));
  const tab = await chrome.tabs.get(tabId);
  if (!tab.url || !tab.url.startsWith("https://chat.deepseek.com")) {
    throw new WebProviderError("NO_TAB", "tab left chat.deepseek.com after reload");
  }
  cachedTabId = tabId;
  log("tab reloaded for bridge", tabId);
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
    let receivedAny = false;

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
      const err = new WebProviderError(
        "NO_TAB",
        (lastError && lastError.message) || "bridge disconnected"
      );
      // 收到过任何消息 = 连接曾建立；否则视为 bridge 缺失，可 reload 重试
      err.connectionLost = receivedAny;
      finish(err);
    });

    port.onMessage.addListener((msg) => {
      if (!msg || msg.id !== message.id) return;
      receivedAny = true;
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
        case "upload-result":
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

// bridge 缺失（标签页在扩展安装/更新前就打开，或已被 Chrome 丢弃）：
// reload 一次让 content script 重新注入，然后重试一次连接；只重试一次。
async function requestWithBridgeRetry(tabId, message, handlers) {
  try {
    return await requestFromPage(tabId, message, handlers);
  } catch (err) {
    if (!err || err.code !== "NO_TAB" || err.connectionLost) throw err;
    log("bridge missing, reloading tab once", tabId);
    await reloadTabAndWait(tabId);
    return requestFromPage(tabId, message, handlers);
  }
}

// 上传单个附件（base64）→ 返回 DeepSeek 的 fileId
export async function uploadFile({ name, mime, dataB64, signal }) {
  const run = async () => {
    const tabId = await ensureTab();
    const id = "u" + Date.now().toString(36) + "-" + ++seq;
    log("upload start", id, name);
    const result = await requestWithBridgeRetry(
      tabId,
      { op: "upload", id, name, mime, dataB64 },
      { signal }
    );
    if (!result || result.ok !== true || !result.fileId) {
      throw new WebProviderError(
        (result && result.code) || "UPSTREAM_ERROR",
        (result && result.message) || "upload failed"
      );
    }
    log("upload done", id, result.fileId);
    return result.fileId;
  };
  const task = uploadChain.then(run, run);
  uploadChain = task.catch(() => {});
  return task;
}

// 侧边栏流式对话入口：返回 Promise，onDelta/onThinking 逐个回收文本
// files: [{ name, mime, dataB64 }]，先逐个上传拿到 fileIds 再发 chat。
export function streamWebChat({
  prompt,
  thinking,
  search,
  files,
  onDelta,
  onThinking,
  onUploadStatus,
  signal,
}) {
  const run = async () => {
    const tabId = await ensureTab();
    const refFileIds = [];
    if (Array.isArray(files) && files.length) {
      for (let i = 0; i < files.length; i++) {
        if (signal && signal.aborted) throw new WebProviderError("ABORTED");
        if (onUploadStatus) {
          try {
            onUploadStatus({ index: i + 1, total: files.length, name: files[i].name });
          } catch {
            // ignore
          }
        }
        refFileIds.push(await uploadFile({ ...files[i], signal }));
      }
    }
    const id = "w" + Date.now().toString(36) + "-" + ++seq;
    log("chat start", id, "promptLen", prompt.length, "files", refFileIds.length);
    await requestWithBridgeRetry(
      tabId,
      {
        op: "chat",
        id,
        prompt,
        thinking: thinking !== false,
        search: search === true,
        refFileIds,
      },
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
    const result = await requestWithBridgeRetry(tabId, { op: "probe", id });
    return { ok: result.ok === true, code: result.code, message: result.message };
  };
  const task = chatChain.then(run, run);
  chatChain = task.catch(() => {});
  return task;
}
