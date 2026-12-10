// ==============================================
// DeepPage — Service Worker
// Routes API calls — OpenAI or Anthropic format
// ==============================================

import { API_PROVIDER_MAP as API_PROVIDERS, isProviderVisible } from "../js/providers.js";
import { probeWebLogin, streamWebChat } from "./deepseek-web.js";

// ===== 网页版登录小窗（SW 内单例） =====
const WEB_LOGIN_URL = "https://chat.deepseek.com/";
const WEB_LOGIN_POLL_MS = 2000;
const WEB_LOGIN_TIMEOUT_MS = 5 * 60 * 1000;
let webLoginWindowId = null;
let webLoginPollTimer = null;
let loginProbeImpl = probeWebLogin;

// 测试钩子：允许替换登录探测实现（不改变生产默认路径）
globalThis.__DP_WEBLOGIN_TEST__ = {
  setProbe(fn) {
    loginProbeImpl = fn || probeWebLogin;
  },
  open: () => openWebLogin(),
};

function stopWebLoginPolling() {
  if (webLoginPollTimer) globalThis.clearInterval(webLoginPollTimer);
  webLoginPollTimer = null;
}

async function probeLoginSafe() {
  try {
    return await loginProbeImpl();
  } catch {
    return { ok: false };
  }
}

async function openWebLogin() {
  // 重复调用：复用/聚焦已开的登录窗，不叠加
  if (webLoginWindowId !== null) {
    try {
      await chrome.windows.update(webLoginWindowId, { focused: true });
      return { ok: true, reused: true };
    } catch {
      webLoginWindowId = null;
    }
  }
  const current = await probeLoginSafe();
  if (current && current.ok) return { ok: true, already: true };

  const win = await chrome.windows.create({
    url: WEB_LOGIN_URL,
    type: "popup",
    width: 480,
    height: 760,
  });
  webLoginWindowId = win && win.id !== undefined ? win.id : null;
  if (webLoginWindowId === null) return { ok: false, error: "NO_WINDOW" };
  startWebLoginPolling(webLoginWindowId);
  return { ok: true, started: true };
}

// runtime.sendMessage 只到扩展页面；内容脚本需要 tabs.sendMessage
async function broadcastWebLoginSuccess() {
  try {
    chrome.runtime.sendMessage({ action: "webLoginSuccess" });
  } catch {
    // 没有扩展页面接收端时忽略
  }
  try {
    const tabs = await chrome.tabs.query({});
    for (const tab of tabs) {
      if (tab.id === undefined || tab.id === null) continue;
      try {
        chrome.tabs.sendMessage(tab.id, { action: "webLoginSuccess" }).catch(() => {});
      } catch {
        // 页面无内容脚本（如 chrome://）时忽略
      }
    }
  } catch {
    // ignore
  }
}

function startWebLoginPolling(windowId) {
  stopWebLoginPolling();
  const startedAt = Date.now();
  webLoginPollTimer = globalThis.setInterval(async () => {
    if (webLoginWindowId !== windowId) return stopWebLoginPolling();
    if (Date.now() - startedAt > WEB_LOGIN_TIMEOUT_MS) return stopWebLoginPolling();
    const result = await probeLoginSafe();
    if (!(result && result.ok)) return;
    stopWebLoginPolling();
    webLoginWindowId = null;
    try {
      await chrome.windows.remove(windowId);
    } catch {
      // 窗口已被用户关闭
    }
    broadcastWebLoginSuccess();
  }, WEB_LOGIN_POLL_MS);
}

// 用户手动关窗 → 停止轮询
chrome.windows.onRemoved.addListener((id) => {
  if (id === webLoginWindowId) {
    webLoginWindowId = null;
    stopWebLoginPolling();
  }
});

const API_PATHS = {
  openai: "/chat/completions",
  anthropic: "/messages",
};

// ===== PDF 接管：动态 DNR 规则 =====
// 静态 ruleset 无法在运行时拼出扩展 ID，因此用动态规则：
//   R1（priority 1）顶层 .pdf 导航 → 重定向到内置阅读页 pdf/viewer.html?file=<原始 URL>
//   R2（priority 2）URL 带 dpnative=1 时 allow —— 「用 Chrome 原生打开」的后门
//   R3（priority 1）arXiv 的 /pdf/ 地址（常无 .pdf 后缀）→ 同样重定向到阅读页
const PDF_VIEWER_RULE_ID = 1;
const PDF_NATIVE_RULE_ID = 2;
const PDF_ARXIV_RULE_ID = 3;
const PDF_VIEWER_PAGE = "pdf/viewer.html";

function buildPdfViewerRules() {
  const viewerUrl = chrome.runtime.getURL(PDF_VIEWER_PAGE);
  return [
    {
      id: PDF_NATIVE_RULE_ID,
      priority: 2,
      action: { type: "allow" },
      condition: {
        urlFilter: "dpnative=1",
        resourceTypes: ["main_frame"],
      },
    },
    {
      id: PDF_VIEWER_RULE_ID,
      priority: 1,
      action: {
        type: "redirect",
        redirect: { regexSubstitution: viewerUrl + "?file=\\0" },
      },
      condition: {
        regexFilter: "^https?://[^?#]+\\.pdf$",
        isUrlFilterCaseSensitive: false,
        resourceTypes: ["main_frame"],
      },
    },
    {
      // arXiv 的论文地址形如 /pdf/2412.19437，URL 没有 .pdf 后缀，
      // R1 的 URL 正则命中不了，这里按路径前缀给同一条快通道。
      id: PDF_ARXIV_RULE_ID,
      priority: 1,
      action: {
        type: "redirect",
        redirect: { regexSubstitution: viewerUrl + "?file=\\0" },
      },
      condition: {
        regexFilter: "^https?://(?:[a-z0-9-]+\\.)*arxiv\\.org/pdf/[^?#]+$",
        isUrlFilterCaseSensitive: false,
        resourceTypes: ["main_frame"],
      },
    },
  ];
}

// 规则签名（字段顺序固定），用于跳过无意义的重复写入
function pdfRuleSignature(rules) {
  return JSON.stringify(
    [...rules]
      .sort((a, b) => a.id - b.id)
      .map((r) => ({
        id: r.id,
        priority: r.priority || 1,
        type: r.action.type,
        redirect: r.action.redirect || null,
        urlFilter: r.condition.urlFilter || "",
        regexFilter: r.condition.regexFilter || "",
        caseSensitive: r.condition.isUrlFilterCaseSensitive !== false,
        resourceTypes: r.condition.resourceTypes || [],
      }))
  );
}

// 按 pdfViewerEnabled 启用/禁用接管规则；幂等，可反复调用
async function syncPdfViewerRules() {
  try {
    const { pdfViewerEnabled } = await chrome.storage.sync.get("pdfViewerEnabled");
    const desired = pdfViewerEnabled === false ? [] : buildPdfViewerRules();
    const existing = await chrome.declarativeNetRequest.getDynamicRules();
    const ownIds = [PDF_VIEWER_RULE_ID, PDF_NATIVE_RULE_ID, PDF_ARXIV_RULE_ID];
    const own = existing.filter((r) => ownIds.includes(r.id));
    if (pdfRuleSignature(own) === pdfRuleSignature(desired)) return;
    await chrome.declarativeNetRequest.updateDynamicRules({
      removeRuleIds: ownIds,
      addRules: desired,
    });
  } catch (e) {
    console.warn("[DeepPage] 同步 PDF 接管规则失败:", e);
  }
}

// ===== PDF 接管：按 content-type 兜底（无 .pdf 后缀的站点）=====
// arXiv / OpenReview 等站点的 PDF 地址常没有 .pdf 后缀，DNR 的 URL 正则命中不了。
// 这里只观察响应头、不阻塞请求：主框架返回 application/pdf 时改到内置阅读页。
// 用户要下载（Content-Disposition: attachment）或走原生后门（dpnative=1）时跳过。
const PDF_CONTENT_TYPE = "application/pdf";
let pdfViewerEnabledCache = true;
const pdfRedirectedKeys = new Set(); // `${tabId}|${url}`，同一标签页同一 URL 只跳一次

chrome.storage.sync
  .get("pdfViewerEnabled")
  .then(({ pdfViewerEnabled }) => {
    pdfViewerEnabledCache = pdfViewerEnabled !== false;
  })
  .catch(() => {});

function responseHeader(details, name) {
  const headers = details.responseHeaders || [];
  const hit = headers.find((h) => String(h.name).toLowerCase() === name);
  return hit && typeof hit.value === "string" ? hit.value : "";
}

function maybeRedirectPdfResponse(details) {
  if (!pdfViewerEnabledCache) return;
  if (details.statusCode !== 200) return;
  if (details.tabId < 0) return;
  if (!responseHeader(details, "content-type").toLowerCase().includes(PDF_CONTENT_TYPE)) return;
  if (responseHeader(details, "content-disposition").toLowerCase().startsWith("attachment")) return;

  const url = details.url || "";
  if (url.includes("dpnative=1")) return;
  const viewerUrl = chrome.runtime.getURL(PDF_VIEWER_PAGE);
  if (url.startsWith(viewerUrl)) return;

  const key = details.tabId + "|" + url;
  if (pdfRedirectedKeys.has(key)) return;
  pdfRedirectedKeys.add(key);

  chrome.tabs
    .update(details.tabId, { url: viewerUrl + "?file=" + encodeURIComponent(url) })
    .catch((e) => {
      pdfRedirectedKeys.delete(key);
      console.warn("[DeepPage] 跳转 PDF 阅读页失败:", e);
    });
}

// 必须在 SW 顶层同步注册：否则 SW 被唤醒后监听器不生效
chrome.webRequest.onHeadersReceived.addListener(
  maybeRedirectPdfResponse,
  {
    urls: ["<all_urls>"],
    types: ["main_frame"],
  },
  ["responseHeaders"]
);

// 冷启动 / 安装 / 浏览器启动 / 选项变更 —— 都保证规则与偏好一致
syncPdfViewerRules();
chrome.runtime.onInstalled.addListener(() => syncPdfViewerRules());
chrome.runtime.onStartup.addListener(() => syncPdfViewerRules());
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "sync" && changes.pdfViewerEnabled) {
    pdfViewerEnabledCache = changes.pdfViewerEnabled.newValue !== false;
    syncPdfViewerRules();
  }
});

async function getSettings() {
  const result = await chrome.storage.sync.get([
    "apiProvider",
    "apiBaseUrl",
    "apiKey", // 仅用于检测旧版数据（迁移用）
    "apiModel",
    "apiType",
    "deepseekApiKey", // 仅用于检测旧版数据（迁移用）
    // model params
    "streamOutput",
    "temperature",
    "maxTokens",
    "topP",
    "frequencyPenalty",
    "presencePenalty",
    "stopSequences",
    "reasoningLevel",
    "customSystemPrompt",
    // 网页版开关
    "webThinkingEnabled",
    "webSearchEnabled",
  ]);
  // 🔒 API Key 仅保存在本地（chrome.storage.local），不随账号云端同步
  const local = await chrome.storage.local.get(["apiKey", "deepseekApiKey"]);
  let apiKey = local.apiKey || local.deepseekApiKey || null;
  // 旧版本 key 存在 sync —— 一次性迁移到本地并清除云端数据
  const legacyKey = result.apiKey || result.deepseekApiKey || null;
  if (legacyKey) {
    if (!apiKey) {
      apiKey = legacyKey;
      await chrome.storage.local.set({ apiKey: legacyKey });
    }
    await chrome.storage.sync.remove(["apiKey", "deepseekApiKey"]);
  }
  // 收费 provider 已从 UI 隐藏：未设置或已隐藏的旧配置一律回落到网页版
  //（即使用户从不打开设置页，也不会继续走 API Key 路径）
  // 测试钩子：fixtures 显式打开后才允许 mock 的隐藏 provider，生产环境永不设置。
  const allowHiddenForTest =
    globalThis.__DP_TEST_ALLOW_HIDDEN_PROVIDER__ === true &&
    result.apiProvider &&
    API_PROVIDERS[result.apiProvider];
  const apiProvider = allowHiddenForTest
    ? result.apiProvider
    : isProviderVisible(result.apiProvider)
      ? result.apiProvider
      : "deepseek-web";
  const defaults = API_PROVIDERS[apiProvider] || API_PROVIDERS["deepseek-web"];

  // For custom, apiType comes from storage; for known providers, from config
  const apiType = apiProvider === "custom" ? result.apiType || "openai" : defaults.type;
  const baseUrl = result.apiBaseUrl || defaults.baseUrl;
  const model = result.apiModel || defaults.model;

  return {
    apiType,
    baseUrl,
    apiKey,
    model,
    apiProvider,
    streamOutput: result.streamOutput !== false,
    temperature: result.temperature,
    maxTokens: result.maxTokens,
    topP: result.topP,
    frequencyPenalty: result.frequencyPenalty,
    presencePenalty: result.presencePenalty,
    stopSequences: result.stopSequences,
    reasoningLevel: result.reasoningLevel,
    customSystemPrompt: result.customSystemPrompt,
    // 网页版开关默认：深度思考开、联网搜索关
    webThinkingEnabled: result.webThinkingEnabled !== false,
    webSearchEnabled: result.webSearchEnabled === true,
  };
}

// 测试钩子：读取后台实际生效的设置（不改变生产逻辑）
globalThis.__DP_SETTINGS_TEST__ = { get: () => getSettings() };

// ===== 流式输出（port 通信） =====
chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== "chat-stream") return;

  port.onMessage.addListener(async (msg) => {
    if (msg.action !== "chat") return;

    try {
      const settings = await getSettings();
      const {
        apiType,
        baseUrl,
        apiKey,
        model,
        apiProvider,
        streamOutput,
        temperature,
        maxTokens,
        topP,
        frequencyPenalty,
        presencePenalty,
        stopSequences,
        reasoningLevel,
        customSystemPrompt,
        webThinkingEnabled,
        webSearchEnabled,
      } = settings;
      let systemPrompt = msg.pageContext
        ? `你是一个网页助手。用户正在浏览以下网页，请根据网页内容回答问题。\n\n标题: ${msg.pageContext.title}\nURL: ${msg.pageContext.url}\n\n网页全文：\n${msg.pageContext.text}`
        : "你是一个网页助手。";
      // 快捷动作可覆盖全局思考模式：msg.thinking === "off" 时强制关闭（默认三件套等工具型任务）
      const disableThinking = msg.thinking === "off";
      // Reasoning-level based instruction (for non-o-series models)
      // deepseek-web 有原生思考通道（reasoning_chunk）：再附加「展示推理过程」会让 CoT 混进正文
      if (
        !disableThinking &&
        apiType !== "deepseek-web" &&
        reasoningLevel &&
        reasoningLevel !== "off" &&
        !(model && (model.startsWith("o1") || model.startsWith("o3")))
      ) {
        const reasoningPrompts = {
          low: "\n\n请先简单思考再回答。",
          medium: "\n\n请一步步思考，展示推理过程再回答。",
          high: "\n\n请深入思考，详细展示每一步推理过程，再给出最终答案。",
        };
        systemPrompt += reasoningPrompts[reasoningLevel] || "";
      }
      // Custom system prompt
      if (customSystemPrompt) {
        systemPrompt += "\n\n" + customSystemPrompt;
      }
      const messages = [{ role: "system", content: systemPrompt }, ...(msg.chatHistory || [])];

      // ===== deepseek-web：免 Key，复用 chat.deepseek.com 登录态（隐藏标签页） =====
      if (apiType === "deepseek-web") {
        const controller = new AbortController();
        port.onDisconnect.addListener(() => controller.abort());
        // 快捷动作仍可强制关闭深度思考（thinking:"off"）；否则跟随面板/设置页开关
        const webThinking = msg.thinking === "off" ? false : (msg.thinkingOn ?? webThinkingEnabled);
        const webSearch = msg.searchOn ?? webSearchEnabled;
        let uploadPhase = Array.isArray(msg.attachments) && msg.attachments.length > 0;
        let uploadingName = "";
        try {
          await streamWebChat({
            prompt: mergeMessagesToPrompt(messages),
            thinking: webThinking,
            search: webSearch,
            files: Array.isArray(msg.attachments) ? msg.attachments : [],
            onUploadStatus: ({ index, total, name }) => {
              uploadingName = name;
              try {
                port.postMessage({ type: "upload_status", index, total, name });
              } catch {
                controller.abort();
              }
            },
            onDelta: (text) => {
              uploadPhase = false;
              try {
                port.postMessage({ type: "chunk", text });
              } catch {
                controller.abort();
              }
            },
            onThinking: (text) => {
              uploadPhase = false;
              try {
                port.postMessage({ type: "reasoning_chunk", text });
              } catch {
                controller.abort();
              }
            },
            signal: controller.signal,
          });
          try {
            port.postMessage({ type: "done" });
          } catch {
            // 面板已关闭：忽略
          }
        } catch (err) {
          try {
            const text =
              err.code === "LOGIN_REQUIRED" || err.code === "ABORTED"
                ? err.code
                : uploadPhase && uploadingName
                  ? "ATTACH_UPLOAD_FAILED|" + uploadingName
                  : err.code || err.message;
            port.postMessage({ type: "error", text });
          } catch {
            // 面板已关闭：忽略
          }
        }
        return;
      }

      if (!apiKey) {
        port.postMessage({ type: "error", text: "NO_API_KEY" });
        return;
      }

      const url = `${baseUrl.replace(/\/+$/, "")}${API_PATHS[apiType]}`;
      const headers =
        apiType === "anthropic"
          ? {
              "Content-Type": "application/json",
              "x-api-key": apiKey,
              "anthropic-version": "2023-06-01",
            }
          : { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` };
      const body = buildBody(apiType, model, messages, streamOutput, {
        temperature,
        maxTokens,
        topP,
        frequencyPenalty,
        presencePenalty,
        stopSequences,
        reasoningLevel,
        apiProvider,
        baseUrl,
        disableThinking,
      });

      const resp = await fetch(url, { method: "POST", headers, body });

      if (!resp.ok) {
        let errMsg = `API ${resp.status}`;
        try {
          const data = await resp.json();
          errMsg =
            apiType === "anthropic"
              ? data?.error?.message || data?.error?.type || errMsg
              : data?.error?.message || data?.message || errMsg;
        } catch (_) {}
        port.postMessage({ type: "error", text: errMsg });
        return;
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let totalText = "";
      let sawDataLine = false;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        const text = decoder.decode(value, { stream: true });
        buffer += text;
        totalText += text;
        const lines = buffer.split("\n");
        buffer = lines.pop() || "";

        for (const line of lines) {
          if (line.trim() === "" || line.startsWith("event: ")) continue;
          if (line.startsWith("data: ")) sawDataLine = true;
          const { content, reasoningContent } = parseStreamChunk(apiType, line);
          if (reasoningContent || content) {
            console.log(
              "[DeepPage] Stream delta:",
              JSON.stringify({
                content: content?.slice(0, 80),
                reasoningContent: reasoningContent?.slice(0, 80),
              })
            );
          }
          if (reasoningContent) {
            port.postMessage({ type: "reasoning_chunk", text: reasoningContent });
          }
          if (content) {
            port.postMessage({ type: "chunk", text: content });
          }
        }
      }

      // 兜底：API 忽略 stream 参数直接返回普通 JSON（非 SSE）时，整个响应没有 data: 行，
      // 用 parseNonStream 解析完整 JSON 并补发一次回复（服务端通常一次返回全部内容）
      if (!sawDataLine && totalText.trim()) {
        try {
          const data = JSON.parse(totalText);
          const text = parseNonStream(apiType, data);
          if (text) {
            port.postMessage({ type: "chunk", text });
          } else if (data?.error?.message) {
            port.postMessage({ type: "error", text: data.error.message });
          }
        } catch (_) {
          // 无法解析，交给前端保持现状
        }
      }

      port.postMessage({ type: "done" });
    } catch (err) {
      port.postMessage({ type: "error", text: err.message });
    }
  });
});

// ===== 非流式 / 工具请求 =====
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  switch (msg.action) {
    case "chat":
      handleChat(msg)
        .then(sendResponse)
        .catch((err) => {
          sendResponse({ error: err.message });
        });
      return true;
    case "checkLogin":
      getSettings().then(async ({ apiKey, apiType }) => {
        if (apiType === "deepseek-web") {
          // 面板打开即需知道真实登录态（未登录会自动弹登录小窗）
          const probe = await probeLoginSafe();
          sendResponse({ loggedIn: !!(probe && probe.ok) });
        } else {
          sendResponse({ loggedIn: !!apiKey });
        }
      });
      return true;
    case "openWebLogin":
      openWebLogin()
        .then(sendResponse)
        .catch((err) => sendResponse({ ok: false, error: err.message }));
      return true;
    case "webProviderProbe":
      probeWebLogin()
        .then(sendResponse)
        .catch((err) =>
          sendResponse({ ok: false, code: err.code || "UPSTREAM_ERROR", message: err.message })
        );
      return true;
    case "testApi":
      testApiConnection()
        .then(sendResponse)
        .catch((err) => {
          sendResponse({ ok: false, error: err.message });
        });
      return true;
    case "getProviderInfo":
      getSettings().then((s) =>
        sendResponse({
          apiType: s.apiType,
          model: s.model,
          loggedIn: !!s.apiKey,
        })
      );
      return true;
    case "getModels":
      fetchModels()
        .then(sendResponse)
        .catch((err) => {
          sendResponse({ models: [], error: err.message });
        });
      return true;
    case "generateTitle":
      generateTitle(msg)
        .then(sendResponse)
        .catch((err) => sendResponse({ error: err.message }));
      return true;
  }
});

chrome.action.onClicked.addListener(() => {
  chrome.runtime.openOptionsPage();
});

// ===== 辅助函数 =====

// 网页版只接受单条 prompt：system 置顶，其余按 user/assistant 拼接
// （与 ds-web-proxy/src/server.mjs buildPrompt 的多轮语义一致）
function mergeMessagesToPrompt(messages) {
  const system = messages
    .filter((m) => m.role === "system")
    .map((m) => String(m.content || ""))
    .filter(Boolean)
    .join("\n\n");
  const rest = messages.filter((m) => m.role !== "system");
  const parts = [];
  if (system) parts.push(system);
  const multiTurn = rest.length > 1;
  for (const m of rest) {
    const text = String(m.content || "");
    if (!text) continue;
    if (m.role === "user") parts.push(multiTurn ? "User: " + text : text);
    else if (m.role === "assistant") parts.push("Assistant: " + text);
    else parts.push(m.role + ": " + text);
  }
  return parts.join("\n\n");
}

function buildBody(apiType, model, messages, stream, params = {}) {
  const {
    temperature,
    maxTokens,
    topP,
    frequencyPenalty,
    presencePenalty,
    stopSequences,
    reasoningLevel,
    apiProvider,
    baseUrl,
    disableThinking,
  } = params;
  if (apiType === "anthropic") {
    let system = "";
    const msgs = messages.filter((m) => {
      if (m.role === "system") {
        system = m.content;
        return false;
      }
      return true;
    });
    const body = { model, messages: msgs, max_tokens: maxTokens || 4096, stream };
    if (system) body.system = system;
    if (temperature !== undefined && temperature !== null)
      body.temperature = parseFloat(temperature);
    if (topP !== undefined && topP !== null) body.top_p = parseFloat(topP);
    if (stopSequences)
      body.stop_sequences = stopSequences
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
    return JSON.stringify(body);
  }
  // OpenAI-compatible
  const body = { model, messages, stream };
  if (maxTokens) body.max_tokens = parseInt(maxTokens, 10);
  if (temperature !== undefined && temperature !== null) body.temperature = parseFloat(temperature);
  if (topP !== undefined && topP !== null) body.top_p = parseFloat(topP);
  if (frequencyPenalty !== undefined && frequencyPenalty !== null)
    body.frequency_penalty = parseFloat(frequencyPenalty);
  if (presencePenalty !== undefined && presencePenalty !== null)
    body.presence_penalty = parseFloat(presencePenalty);
  if (stopSequences)
    body.stop = stopSequences
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  // DeepSeek native thinking mode
  if (apiProvider === "deepseek" || (baseUrl && baseUrl.includes("api.deepseek.com"))) {
    if (disableThinking) {
      // 标题生成等场景：显式关闭思考模式，避免思维链吃掉 max_tokens 导致 content 为空
      body.thinking = { type: "disabled" };
    } else if (reasoningLevel && reasoningLevel !== "off") {
      const effortMap = { low: "low", medium: "medium", high: "high" };
      body.thinking = { type: "enabled" };
      body.reasoning_effort = effortMap[reasoningLevel] || "medium";
      console.log("[DeepPage] Enabled DeepSeek thinking mode, effort:", body.reasoning_effort);
    }
  }
  // Reasoning effort for o1/o3 series
  if (
    reasoningLevel &&
    reasoningLevel !== "off" &&
    !body.thinking &&
    model &&
    (model.startsWith("o1") || model.startsWith("o3"))
  ) {
    const effortMap = { low: "low", medium: "medium", high: "high" };
    body.reasoning_effort = effortMap[reasoningLevel] || "medium";
  }
  console.log("[DeepPage] Request body:", JSON.stringify(body, null, 2));
  return JSON.stringify(body);
}

function parseStreamChunk(apiType, line) {
  if (!line.startsWith("data: ")) return { content: "", reasoningContent: "" };
  const data = line.slice(6);
  if (data === "[DONE]") return { content: "", reasoningContent: "" };
  try {
    const json = JSON.parse(data);
    if (apiType === "anthropic") {
      if (json.type === "content_block_delta" && json.delta?.type === "text_delta") {
        return { content: json.delta.text || "", reasoningContent: "" };
      }
      return { content: "", reasoningContent: "" };
    }
    const delta = json.choices?.[0]?.delta || {};
    // Log all keys present in first few chunks
    const keyStr = Object.keys(delta).join(", ");
    if (delta.content || delta.reasoning_content || delta.reasoning) {
      console.log(
        "[DeepPage] delta keys:",
        keyStr,
        "| content:",
        (delta.content || "").slice(0, 60),
        "| reasoning:",
        (delta.reasoning || "").slice(0, 60),
        "| reasoning_content:",
        (delta.reasoning_content || "").slice(0, 60)
      );
    }
    return {
      content: delta.content || "",
      reasoningContent: delta.reasoning_content || delta.reasoning || "",
    };
  } catch {
    return { content: "", reasoningContent: "" };
  }
}

function parseNonStream(apiType, data) {
  if (apiType === "anthropic") {
    return data.content?.map((c) => c.text).join("") || "";
  }
  return data.choices?.[0]?.message?.content || "";
}

function formatError(apiType, data) {
  if (apiType === "anthropic") {
    return data?.error?.message || data?.error?.type || JSON.stringify(data);
  }
  return data?.error?.message || data?.message || JSON.stringify(data);
}

// ===== 非流式聊天 =====
async function handleChat(msg) {
  const settings = await getSettings();
  const {
    apiType,
    baseUrl,
    apiKey,
    model,
    apiProvider,
    temperature,
    maxTokens,
    topP,
    frequencyPenalty,
    presencePenalty,
    stopSequences,
    reasoningLevel,
    customSystemPrompt,
  } = settings;
  if (!apiKey) throw new Error("NO_API_KEY");

  let systemPrompt = msg.pageContext
    ? `你是一个网页助手。用户正在浏览以下网页，请根据网页内容回答问题。\n\n标题: ${msg.pageContext.title}\nURL: ${msg.pageContext.url}\n\n网页全文：\n${msg.pageContext.text}`
    : "你是一个网页助手。";
  if (
    reasoningLevel &&
    reasoningLevel !== "off" &&
    !(model && (model.startsWith("o1") || model.startsWith("o3")))
  ) {
    const reasoningPrompts = {
      low: "\n\n请先简单思考再回答。",
      medium: "\n\n请一步步思考，展示推理过程再回答。",
      high: "\n\n请深入思考，详细展示每一步推理过程，再给出最终答案。",
    };
    systemPrompt += reasoningPrompts[reasoningLevel] || "";
  }
  if (customSystemPrompt) {
    systemPrompt += "\n\n" + customSystemPrompt;
  }
  const messages = [{ role: "system", content: systemPrompt }, ...(msg.chatHistory || [])];

  const url = `${baseUrl.replace(/\/+$/, "")}${API_PATHS[apiType]}`;
  const headers =
    apiType === "anthropic"
      ? {
          "Content-Type": "application/json",
          "x-api-key": apiKey,
          "anthropic-version": "2023-06-01",
        }
      : { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` };

  const resp = await fetch(url, {
    method: "POST",
    headers,
    body: buildBody(apiType, model, messages, false, {
      temperature,
      maxTokens,
      topP,
      frequencyPenalty,
      presencePenalty,
      stopSequences,
      reasoningLevel,
      apiProvider,
      baseUrl,
    }),
  });
  const data = await resp.json();
  if (!resp.ok) throw new Error(formatError(apiType, data));
  return { text: parseNonStream(apiType, data) };
}

// ===== 生成对话标题（第一轮对话后调用，非流式、低温度） =====
async function generateTitle(msg) {
  const settings = await getSettings();
  const { apiType, baseUrl, apiKey, model, apiProvider } = settings;
  // 网页版标题生成会额外占用隐藏标签页额度，直接跳过（侧边栏保留截断标题）
  if (apiType === "deepseek-web") return { text: "" };
  if (!apiKey) throw new Error("NO_API_KEY");

  const url = `${baseUrl.replace(/\/+$/, "")}${API_PATHS[apiType]}`;
  const headers =
    apiType === "anthropic"
      ? {
          "Content-Type": "application/json",
          "x-api-key": apiKey,
          "anthropic-version": "2023-06-01",
        }
      : { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` };

  const resp = await fetch(url, {
    method: "POST",
    headers,
    body: buildBody(apiType, model, msg.messages || [], false, {
      temperature: 0.3,
      maxTokens: 200,
      apiProvider,
      baseUrl,
      disableThinking: true,
    }),
  });
  const data = await resp.json();
  if (!resp.ok) throw new Error(formatError(apiType, data));
  const text = parseNonStream(apiType, data).trim();
  // 清理可能的首尾引号，截断到 50 字符
  return { text: text.replace(/^[""“”「」『』]+|[""“”「」『』]+$/g, "").slice(0, 50) };
}

// ===== 测试 API 连接 =====
async function testApiConnection() {
  const { apiType, baseUrl, apiKey, model } = await getSettings();
  if (apiType === "deepseek-web") {
    const result = await probeWebLogin();
    return result.ok ? { ok: true, model } : { ok: false, error: result.code || "LOGIN_REQUIRED" };
  }
  if (!apiKey) return { ok: false, error: "NO_API_KEY" };

  const testModel =
    apiType === "anthropic" ? model || "claude-3-haiku-20240307" : model || "deepseek-chat";
  const url = `${baseUrl.replace(/\/+$/, "")}${API_PATHS[apiType]}`;
  const headers =
    apiType === "anthropic"
      ? {
          "Content-Type": "application/json",
          "x-api-key": apiKey,
          "anthropic-version": "2023-06-01",
        }
      : { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` };

  const testMsg =
    apiType === "anthropic"
      ? JSON.stringify({
          model: testModel,
          max_tokens: 1,
          messages: [{ role: "user", content: "Hi" }],
        })
      : JSON.stringify({
          model: testModel,
          messages: [{ role: "user", content: "Hi" }],
          max_tokens: 1,
          stream: false,
        });

  const resp = await fetch(url, { method: "POST", headers, body: testMsg });
  const data = await resp.json();
  if (!resp.ok) return { ok: false, error: `API ${resp.status}: ${formatError(apiType, data)}` };
  return { ok: true, model: testModel };
}

// ===== 获取模型列表 =====
async function fetchModels() {
  const { apiType, baseUrl, apiKey, model } = await getSettings();
  if (apiType === "deepseek-web") return { models: [{ id: model || "deepseek-chat" }] };
  if (!apiKey) return { models: [], error: "NO_API_KEY" };

  if (apiType === "anthropic") {
    // Anthropic: return hardcoded list
    return {
      models: [
        "claude-sonnet-4-20250514",
        "claude-3-5-sonnet-20241022",
        "claude-3-opus-20240229",
        "claude-3-haiku-20240307",
        "claude-3-5-haiku-20241022",
      ].map((id) => ({ id })),
    };
  }

  // OpenAI-compatible: GET /models
  const url = `${baseUrl.replace(/\/+$/, "")}/models`;
  const headers = { Authorization: `Bearer ${apiKey}` };

  try {
    const resp = await fetch(url, { headers });
    if (!resp.ok) {
      return { models: [], error: `API ${resp.status}` };
    }
    const data = await resp.json();
    // Standard OpenAI format: { data: [{ id: "...", ... }, ...] }
    if (data?.data && Array.isArray(data.data)) {
      return { models: data.data };
    }
    return { models: [], error: "Unexpected format" };
  } catch (err) {
    return { models: [], error: err.message };
  }
}
