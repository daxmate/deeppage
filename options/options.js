import { API_PROVIDERS, VISIBLE_API_PROVIDERS, isProviderVisible } from "../js/providers.js";

/* global Swal */

// ---- 页面文本本地化 ----
function localizePage() {
  const elements = document.querySelectorAll('[id^="l10n-"]');
  elements.forEach((el) => {
    const key = el.id.replace("l10n-", "");
    const text = t(key);
    if (text) el.textContent = text;
  });
  document.title = t("optionTitle");
  const refreshModelsBtn = document.getElementById("refreshModelsBtn");
  if (refreshModelsBtn) refreshModelsBtn.title = t("refreshModelsTitle") || "Refresh model list";
  document.getElementById("apiKey").placeholder = t("apiKeyPlaceholder") || "sk-...";
  const sysPrompt = document.getElementById("custom-system-prompt");
  if (sysPrompt)
    sysPrompt.placeholder =
      t("systemPromptPlaceholder") || "e.g. Think step by step, respond in Chinese";
  // 语言切换时清除测试状态
  const testStatus = document.getElementById("testApiStatus");
  if (testStatus) testStatus.textContent = "";
}

// ---- 语言下拉框 ----
function populateLanguageSelect() {
  const select = document.getElementById("language-select");
  const current = getCurrentLang();
  LANGUAGES.forEach((lang) => {
    const opt = document.createElement("option");
    opt.value = lang.code;
    opt.textContent = lang.label;
    if (lang.code === current) opt.selected = true;
    select.appendChild(opt);
  });
}

// ---- About：版本号 + 连点彩蛋 ----
function initAbout() {
  const versionEl = document.getElementById("about-version");
  if (!versionEl) return;
  versionEl.textContent = "v" + chrome.runtime.getManifest().version;
  let clicks = 0;
  let timer = null;
  versionEl.addEventListener("click", () => {
    clicks++;
    clearTimeout(timer);
    timer = setTimeout(() => (clicks = 0), 1500);
    if (clicks >= 5) {
      clicks = 0;
      const egg = document.getElementById("about-easter-egg");
      if (egg) egg.hidden = false;
      Swal.fire({
        title: t("aboutEasterEggTitle") || "🐘 Easter egg!",
        text: t("aboutEasterEggText") || "",
        icon: "info",
        confirmButtonText: "OK",
      });
    }
  });
}

// ---- 初始化 ----
loadLanguage(() => {
  initTabs();
  localizePage();
  populateLanguageSelect();
  loadSavedData();
  initAbout();
});

// ---- Tab 切换 ----
function initTabs() {
  document.querySelectorAll(".option-tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".option-tab").forEach((b) => b.classList.remove("active"));
      document.querySelectorAll(".tab-panel").forEach((p) => (p.style.display = "none"));
      btn.classList.add("active");
      const panel = document.getElementById("tab-" + btn.dataset.tab);
      if (panel) panel.style.display = "";
    });
  });
}

// ---- 常量 ----
let actions = [];
let dragIndex = null; // 拖拽排序：当前拖拽卡片的下标

const container = document.getElementById("actions-container");
const btnAdd = document.getElementById("btn-add");

function getProvider(id) {
  return API_PROVIDERS.find((p) => p.id === id);
}

function populateProviderSelect() {
  const select = document.getElementById("apiProvider");
  select.innerHTML = "";
  // 只渲染可见 provider（当前仅 DeepSeek 网页版）
  VISIBLE_API_PROVIDERS.forEach((p) => {
    const opt = document.createElement("option");
    opt.value = p.id;
    opt.textContent =
      p.id === "deepseek-web"
        ? t("providerDeepSeekWeb") || p.label
        : p.label || t("customLabel") || "Custom";
    select.appendChild(opt);
  });
}

function updateApiUI(providerId) {
  const p = getProvider(providerId);
  if (!p) return;

  // 免 Key 的网页版：隐藏 API Key 行，改为显示登录状态行
  const isWeb = p.type === "deepseek-web";
  const keyRow = document.getElementById("api-key-row");
  const webRow = document.getElementById("web-login-row");
  if (keyRow) keyRow.style.display = isWeb ? "none" : "";
  if (webRow) webRow.style.display = isWeb ? "" : "none";
  if (isWeb) {
    const result = document.getElementById("webLoginResult");
    if (result) result.textContent = "";
  }

  // Base URL
  const baseUrlInput = document.getElementById("apiBaseUrl");
  if (p.id !== "custom" && p.baseUrl) {
    baseUrlInput.value = p.baseUrl;
    baseUrlInput.disabled = false;
  } else {
    baseUrlInput.value = "";
    baseUrlInput.disabled = false;
  }
  baseUrlInput.placeholder =
    p.id === "custom"
      ? p.type === "anthropic"
        ? "https://api.anthropic.com"
        : "https://api.deepseek.com/v1"
      : p.baseUrl;

  // Model — populate select with default for known providers
  const modelSelect = document.getElementById("apiModel");
  if (p.id !== "custom" && p.model) {
    modelSelect.innerHTML = `<option value="${p.model}">${p.model}</option>`;
    modelSelect.value = p.model;
  } else {
    modelSelect.innerHTML = `<option value="">${t("selectModelPlaceholder") || "-- select or enter model name --"}</option>`;
  }

  // API Type selector (for Custom)
  const customTypeSection = document.getElementById("api-custom-type-section");
  if (p.id === "custom") {
    customTypeSection.style.display = "";
    const apiTypeSelect = document.getElementById("apiType");
    // Preserve user's last choice if switching between custom types
    const stored = localStorage.getItem("deeppage_custom_api_type");
    if (stored) apiTypeSelect.value = stored;
  } else {
    customTypeSection.style.display = "none";
    const apiTypeSelect = document.getElementById("apiType");
    apiTypeSelect.value = p.type;
  }

  // Key placeholder & link
  const keyInput = document.getElementById("apiKey");
  keyInput.placeholder = p.id === "anthropic" ? "sk-ant-..." : "sk-...";
  const link = document.querySelector("#apiKeyLink a");
  if (link) {
    link.href = p.keyLink || "https://platform.deepseek.com/api_keys";
  }
}

// 测试状态显示：自绘图标 + 文本（span.textContent 避免 XSS）
function setTestStatus(statusEl, icon, text, color) {
  statusEl.innerHTML = `${icon} <span></span>`;
  statusEl.querySelector("span").textContent = text;
  statusEl.style.color = color;
}
// ---- 快捷动作：列表 + 手风琴 ----
let expandedIndex = null; // 当前展开行（仅内存态，刷新页面后默认全部收起）

// 名称输入框按文字实际宽度自适应（无边框可编辑）
let _measureCtx = null;
function measureLabelWidth(text) {
  if (!_measureCtx) {
    const canvas = document.createElement("canvas");
    _measureCtx = canvas.getContext("2d");
    _measureCtx.font = "600 13.5px -apple-system, 'Segoe UI', system-ui, sans-serif";
  }
  const width = _measureCtx.measureText(text || "").width;
  return Math.round(Math.min(220, Math.max(56, width + 18)));
}

const EMOJI_LEAD_RE = /^(?:\p{Extended_Pictographic}|\p{Emoji_Presentation})/u;

// 行头图标：label 以 emoji 开头时用该 emoji，否则用统一的 ✦
function actionIcon(label) {
  const match = (label || "").trim().match(EMOJI_LEAD_RE);
  return match ? match[0] : "✦";
}

// 提示词摘要：取前 30 字，单行省略交给 CSS
function promptSummary(prompt) {
  return Array.from(prompt || "")
    .slice(0, 30)
    .join("");
}

// 读取 DOM 中全部行（含折叠行）→ actions 结构
function readAllCards() {
  return [...container.querySelectorAll(".action-card")].map((card) => {
    const thinkingBtn = card.querySelector(".qa-seg button.on");
    return {
      label: card.querySelector(".action-card-label-input").value.trim(),
      prompt: card.querySelector(".fld-prompt").value.trim(),
      thinking: thinkingBtn ? thinkingBtn.dataset.thinking : "default",
    };
  });
}

// 思考模式标签：仅 thinking === "off" 时显示「关闭思考」
function syncThinkingTag(card, thinking) {
  const head = card.querySelector(".qa-head");
  const delBtn = card.querySelector(".action-card-del");
  let tag = card.querySelector(".qa-tag");
  if (thinking === "off") {
    if (!tag) {
      tag = document.createElement("span");
      tag.className = "qa-tag";
      tag.textContent = t("thinkingOff");
      head.insertBefore(tag, delBtn);
    }
  } else if (tag) {
    tag.remove();
  }
}

// ---- 渲染列表（同时间只展开一条） ----
function render() {
  container.innerHTML = "";
  actions.forEach((action, i) => {
    const isOpen = i === expandedIndex;
    const card = document.createElement("div");
    card.className = "action-card qa-row" + (isOpen ? " qa-open" : "");
    // 模板内不含用户文本，label / prompt 一律走 value / textContent（防 XSS）
    card.innerHTML = `
      <div class="qa-head" role="button" tabindex="0">
        <span class="qa-drag action-card-drag" draggable="true">⠿</span>
        <span class="qa-ic"></span>
        <input class="qa-name action-card-label-input" type="text" />
        <span class="qa-sum"></span>
        <button class="qa-del action-card-del" type="button">×</button>
        <span class="qa-chev">›</span>
      </div>
      <div class="qa-body">
        <div>
          <div class="qa-field-label"></div>
          <textarea class="fld-prompt" rows="2"></textarea>
        </div>
        <div class="qa-foot">
          <span class="qa-field-label"></span>
          <div class="qa-seg" role="group">
            <button type="button" data-thinking="default"></button>
            <button type="button" data-thinking="off"></button>
          </div>
        </div>
      </div>
    `;

    const head = card.querySelector(".qa-head");
    const dragHandle = card.querySelector(".qa-drag");
    const nameInput = card.querySelector(".action-card-label-input");
    const delBtn = card.querySelector(".action-card-del");
    const seg = card.querySelector(".qa-seg");
    const body = card.querySelector(".qa-body");

    body.id = "qa-body-" + i;
    head.setAttribute("aria-expanded", String(isOpen));
    head.setAttribute("aria-controls", body.id);

    dragHandle.title = t("dragSortHint");
    card.querySelector(".qa-ic").textContent = actionIcon(action.label);
    nameInput.placeholder = t("buttonLabelPlaceholder");
    nameInput.setAttribute("aria-label", t("buttonLabelPlaceholder"));
    nameInput.value = action.label || "";
    nameInput.style.width = measureLabelWidth(action.label) + "px";
    card.querySelector(".qa-sum").textContent = promptSummary(action.prompt);
    delBtn.title = t("deleteButton");
    delBtn.setAttribute("aria-label", t("deleteButton"));

    const fieldLabels = body.querySelectorAll(".qa-field-label");
    fieldLabels[0].textContent = t("promptLabel");
    fieldLabels[1].textContent = t("thinkingModeLabel");

    const textarea = card.querySelector(".fld-prompt");
    textarea.placeholder = t("promptPlaceholder");
    textarea.value = action.prompt || "";

    const thinking = action.thinking || "default";
    seg.querySelectorAll("button").forEach((btn) => {
      btn.textContent =
        btn.dataset.thinking === "off" ? t("thinkingOff") : t("thinkingFollowGlobal");
      btn.classList.toggle("on", btn.dataset.thinking === thinking);
    });
    if (thinking === "off") {
      const tag = document.createElement("span");
      tag.className = "qa-tag";
      tag.textContent = t("thinkingOff");
      head.insertBefore(tag, delBtn);
    }

    head.addEventListener("click", (e) => {
      if (e.target.closest(".qa-drag, .qa-del, .action-card-label-input")) return;
      toggleExpand(i);
    });
    head.addEventListener("keydown", (e) => {
      if (e.target !== head) return;
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        toggleExpand(i);
      }
    });
    nameInput.addEventListener("click", (e) => e.stopPropagation());
    nameInput.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter") {
        e.preventDefault();
        nameInput.blur(); // 回车即保存（input 事件已落盘），失焦同样生效
      }
    });
    delBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      removeAction(i);
    });
    seg.addEventListener("click", (e) => {
      const btn = e.target.closest("button[data-thinking]");
      if (!btn) return;
      seg.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b === btn));
      syncThinkingTag(card, btn.dataset.thinking);
      autoSave();
    });

    container.appendChild(card);
  });
  container.appendChild(btnAdd); // 「添加动作」固定为列表末行
}

function toggleExpand(index) {
  actions = readAllCards();
  expandedIndex = expandedIndex === index ? null : index;
  render();
}

function removeAction(index) {
  actions = readAllCards();
  actions.splice(index, 1);
  if (expandedIndex === index) expandedIndex = null;
  else if (expandedIndex !== null && expandedIndex > index) expandedIndex -= 1;
  render();
  autoSave();
}

// ---- 快捷动作拖拽排序（原生 HTML5 DnD，把手触发） ----
container.addEventListener("dragstart", (e) => {
  const handle = e.target.closest(".action-card-drag");
  const card = handle && handle.closest(".action-card");
  if (!card) return;
  dragIndex = [...container.querySelectorAll(".action-card")].indexOf(card);
  card.classList.add("dragging");
  e.dataTransfer.effectAllowed = "move";
  // Firefox 需要 setData 才会启动拖拽
  e.dataTransfer.setData("text/plain", String(dragIndex));
});

container.addEventListener("dragover", (e) => {
  if (dragIndex === null) return;
  const card = e.target.closest && e.target.closest(".action-card");
  if (!card) return;
  e.preventDefault(); // 允许 drop
  const cards = [...container.querySelectorAll(".action-card")];
  const targetIndex = cards.indexOf(card);
  if (targetIndex === -1 || targetIndex === dragIndex) return;
  const dragged = cards[dragIndex];
  if (targetIndex < dragIndex) {
    container.insertBefore(dragged, card);
  } else {
    container.insertBefore(dragged, card.nextSibling);
  }
  dragIndex = targetIndex;
});

container.addEventListener("drop", (e) => {
  e.preventDefault();
  if (dragIndex === null) return;
  dragIndex = null;
  // 从当前 DOM 顺序重建 actions（dragover 已实时重排 DOM）
  actions = readAllCards().filter((a) => a.label);
  expandedIndex = null;
  render();
  autoSave(); // 持久化新顺序 → quickActions
});

container.addEventListener("dragend", () => {
  container.querySelectorAll(".action-card").forEach((c) => c.classList.remove("dragging"));
  if (dragIndex !== null) {
    // 拖拽取消（drop 落在卡片外）：按 actions 恢复原顺序
    dragIndex = null;
    render();
  }
});

// ---- Range slider helpers ----
function initRange(id, key, defaultVal) {
  const input = document.getElementById(id);
  const display = document.getElementById(id + "-value");
  chrome.storage.sync.get(key, (result) => {
    const val = result[key] !== undefined ? result[key] : defaultVal;
    input.value = val;
    if (display) display.textContent = val;
  });
  input.addEventListener("input", () => {
    if (display) display.textContent = input.value;
  });
  input.addEventListener("change", autoSave);
}

// ---- 加载 ----
function loadSavedData() {
  chrome.storage.sync.get(
    [
      "apiProvider",
      "apiBaseUrl",
      "apiKey",
      "apiModel",
      "deepseekApiKey", // fallback
      "quickActions",
      "quickActionsLang",
      // new params
      "streamOutput",
      "temperature",
      "maxTokens",
      "topP",
      "frequencyPenalty",
      "presencePenalty",
      "stopSequences",
      "reasoningLevel",
      "customSystemPrompt",
      "blockedSites",
      "pdfViewerEnabled",
      "webThinkingEnabled",
      "webSearchEnabled",
    ],
    (result) => {
      // Init provider select
      populateProviderSelect();

      // 收费 provider 已全部隐藏：旧配置一律回落到 DeepSeek 网页版
      let providerId = result.apiProvider || "deepseek-web";
      if (!isProviderVisible(providerId)) providerId = "deepseek-web";
      document.getElementById("apiProvider").value = providerId;
      updateApiUI(providerId);

      // Base URL (only use stored value if Custom or user edited it)
      const baseUrlInput = document.getElementById("apiBaseUrl");
      const storedUrl = result.apiBaseUrl;
      if (storedUrl && providerId === "custom") {
        baseUrlInput.value = storedUrl;
      } else if (
        storedUrl &&
        API_PROVIDERS.find((p) => p.id === providerId && p.baseUrl !== storedUrl)
      ) {
        // User may have customized URL
        baseUrlInput.value = storedUrl;
      }

      // API Key — 🔒 仅本地保存；local 优先，旧 sync 数据仅作显示回退
      chrome.storage.local.get(["apiKey", "deepseekApiKey"], (localRes) => {
        const key =
          localRes.apiKey ||
          localRes.deepseekApiKey ||
          result.apiKey ||
          result.deepseekApiKey ||
          "";
        document.getElementById("apiKey").value = key;
      });

      // Model — populate select
      const modelSelect = document.getElementById("apiModel");
      const p = getProvider(providerId);
      if (p && p.id !== "custom" && p.model && !result.apiModel) {
        modelSelect.innerHTML = `<option value="${p.model}">${p.model}</option>`;
        modelSelect.value = p.model;
      } else if (result.apiModel) {
        modelSelect.innerHTML = `<option value="${result.apiModel}">${result.apiModel}</option>`;
        modelSelect.value = result.apiModel;
      }

      // New params
      if (result.streamOutput !== undefined)
        document.getElementById("stream-output-toggle").checked = result.streamOutput;
      if (result.temperature !== undefined)
        document.getElementById("temperature").value = result.temperature;
      if (result.maxTokens !== undefined)
        document.getElementById("max-tokens").value = result.maxTokens;
      if (result.topP !== undefined) document.getElementById("top-p").value = result.topP;
      if (result.frequencyPenalty !== undefined)
        document.getElementById("frequency-penalty").value = result.frequencyPenalty;
      if (result.presencePenalty !== undefined)
        document.getElementById("presence-penalty").value = result.presencePenalty;
      if (result.reasoningLevel)
        document.getElementById("reasoning-level").value = result.reasoningLevel;
      if (result.stopSequences)
        document.getElementById("stop-sequences").value = result.stopSequences;
      if (result.customSystemPrompt)
        document.getElementById("custom-system-prompt").value = result.customSystemPrompt;

      // Quick actions
      const currentLang = getCurrentLang();
      const savedLang = result.quickActionsLang;
      const defaults = [
        { label: t("defaultSummarizeLabel"), prompt: t("defaultSummarizePrompt"), thinking: "off" },
        { label: t("defaultOutlineLabel"), prompt: t("defaultOutlinePrompt"), thinking: "off" },
        { label: t("defaultTranslateLabel"), prompt: t("defaultTranslatePrompt"), thinking: "off" },
      ];
      if (result.quickActions && result.quickActions.length && savedLang === currentLang) {
        // 迁移：旧快照没有 thinking 字段 → 与当前默认完全一致的原封默认动作补 "off"，其余补 "default"（跟随全局）
        actions = result.quickActions.map((a) => {
          const base = { label: a.label, prompt: a.prompt };
          if (a.thinking) return { ...base, thinking: a.thinking };
          const isUntouchedDefault = defaults.some(
            (d) => d.label === a.label && d.prompt === a.prompt
          );
          return { ...base, thinking: isUntouchedDefault ? "off" : "default" };
        });
      } else {
        actions = defaults.map((a) => ({ ...a }));
      }
      render();

      // 站点黑名单（域名过滤）
      if (blockedSitesInput && result.blockedSites) {
        blockedSitesInput.value = result.blockedSites.join("\n");
      }

      // PDF 接管开关（默认开启）
      const pdfToggle = document.getElementById("pdf-viewer-toggle");
      if (pdfToggle) pdfToggle.checked = result.pdfViewerEnabled !== false;

      // 网页版两个开关（与对话框共用 storage.sync）
      const thinkingToggle = document.getElementById("web-thinking-toggle");
      if (thinkingToggle) thinkingToggle.checked = result.webThinkingEnabled !== false;
      const searchToggle = document.getElementById("web-search-toggle");
      if (searchToggle) searchToggle.checked = result.webSearchEnabled === true;

      initWebLogin();
    }
  );
}

// ---- 站点黑名单（域名过滤） ----
const blockedSitesInput = document.getElementById("blocked-sites-input");
const blockedSitesError = document.getElementById("blocked-sites-error");
const siteFilter = window.__dpSiteFilter || {};

function saveBlockedSites() {
  const { errors } = siteFilter.parseSiteRules(blockedSitesInput.value);
  if (errors.length) {
    // 阻止保存：列出所有无效行号 + 首条错误原因
    const lines = [...new Set(errors.map((e) => e.line))].join(", ");
    const reason =
      errors[0].code === "invalid-host"
        ? t("siteAccessErrHost") || ""
        : t("siteAccessErrPort") || "";
    const msg = (t("siteAccessInvalid") || "Invalid rule at line $1").replace("$1", lines);
    blockedSitesError.textContent = reason ? `${msg}：${reason}` : msg;
    blockedSitesError.hidden = false;
    toastError(reason ? `${msg}：${reason}` : msg);
    return false;
  }
  blockedSitesError.hidden = true;
  const lines = blockedSitesInput.value.split("\n").map((l) => l.trim());
  chrome.storage.sync.set({ blockedSites: lines }, () => {
    toastSuccess(t("savedSuccess") || "✅ Saved");
  });
  return true;
}

// 失焦时校验 + 保存（与 options 页其他设置一致的 autoSave 风格）
blockedSitesInput.addEventListener("change", saveBlockedSites);

// 「禁用所有本地地址」：追加（去重）并保存
const blockLocalBtn = document.getElementById("block-local-btn");
blockLocalBtn.addEventListener("click", () => {
  const localRules = (siteFilter.LOCAL_ADDRESS_RULES || []).slice();
  const existing = blockedSitesInput.value
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  for (const rule of localRules) {
    if (!existing.includes(rule)) existing.push(rule);
  }
  blockedSitesInput.value = existing.join("\n");
  saveBlockedSites();
});

// ---- PDF 接管开关（background 监听 storage 变更后实时同步 DNR 规则）----
const pdfViewerToggle = document.getElementById("pdf-viewer-toggle");
if (pdfViewerToggle) {
  pdfViewerToggle.addEventListener("change", () => {
    chrome.storage.sync.set({ pdfViewerEnabled: pdfViewerToggle.checked });
  });
}

// ---- Provider 切换 ----
document.getElementById("apiProvider").addEventListener("change", (e) => {
  updateApiUI(e.target.value);
  // Clear key (switching provider should prompt re-entry)
  document.getElementById("apiKey").value = "";
});

// ---- API Type 切换 (Custom) ----
document.getElementById("apiType").addEventListener("change", (e) => {
  localStorage.setItem("deeppage_custom_api_type", e.target.value);
});

// ---- 语言切换 ----
document.getElementById("language-select").addEventListener("change", (e) => {
  setLanguage(e.target.value, () => {
    localizePage();
    loadSavedData();
  });
});

// ---- Dark mode ----
const darkToggle = document.getElementById("dark-mode-toggle");
chrome.storage.sync.get("darkMode", (result) => {
  darkToggle.checked = !!result.darkMode;
  applyOptionsDarkMode(!!result.darkMode);
});
darkToggle.addEventListener("change", () => {
  applyOptionsDarkMode(darkToggle.checked);
  chrome.storage.sync.set({ darkMode: darkToggle.checked });
});
function applyOptionsDarkMode(dark) {
  document.body.classList.toggle("__dp-dark-options", dark);
}

// ---- 新增参数选项卡 ----
function initAdvancedToggle() {
  const toggle = document.getElementById("advanced-toggle");
  const container = document.getElementById("advanced-params");
  const arrow = document.getElementById("advanced-arrow");
  if (!toggle || !container) return;
  // Check if previously expanded
  chrome.storage.local.get("advancedParamsOpen", (result) => {
    if (result.advancedParamsOpen) {
      container.style.display = "";
      if (arrow) arrow.textContent = "▼";
    }
  });
  toggle.addEventListener("click", () => {
    const isOpen = container.style.display !== "none";
    container.style.display = isOpen ? "none" : "";
    if (arrow) arrow.textContent = isOpen ? "▶" : "▼";
    chrome.storage.local.set({ advancedParamsOpen: !isOpen });
  });
}

// ---- Range sliders — display values ----
initRange("temperature", "temperature", 1.0);
initRange("max-tokens", "maxTokens", 4096);
initRange("top-p", "topP", 1.0);
initRange("frequency-penalty", "frequencyPenalty", 0);
initRange("presence-penalty", "presencePenalty", 0);
initAdvancedToggle();

// ---- 最大对话轮数（已搬至 API Tab） ----
const maxRoundsInput = document.getElementById("max-rounds");
const maxRoundsValue = document.getElementById("max-rounds-value");
if (maxRoundsInput) {
  chrome.storage.sync.get("maxRounds", (result) => {
    const val = result.maxRounds || 20;
    maxRoundsInput.value = val;
    maxRoundsValue.textContent = val;
  });
  maxRoundsInput.addEventListener("input", () => {
    maxRoundsValue.textContent = maxRoundsInput.value;
  });
}

// ---- 页面正文截断长度 ----
const maxContextInput = document.getElementById("max-context-len");
const maxContextValue = document.getElementById("max-context-len-value");
if (maxContextInput) {
  chrome.storage.sync.get("maxContextLen", (result) => {
    const val = result.maxContextLen || 15000;
    maxContextInput.value = val;
    maxContextValue.textContent = val;
  });
  maxContextInput.addEventListener("input", () => {
    maxContextValue.textContent = maxContextInput.value;
  });
}

// ---- 网页版登录 ----
// 只剩网页版：未登录时自动弹登录小窗，登录成功后自动刷新状态。
let _webLoginAutoOpened = false;
let _webLoginLoggedIn = false;

function renderWebLoginState(loggedIn) {
  _webLoginLoggedIn = loggedIn;
  const btn = document.getElementById("webLoginBtn");
  const status = document.getElementById("webLoginResult");
  if (btn) {
    btn.disabled = false;
    btn.textContent = loggedIn ? t("webLoginOk") || "Logged in" : t("webLoginAction") || "Login";
  }
  if (status) {
    if (loggedIn) setTestStatus(status, iconSuccess(14), t("webLoginOk") || "Logged in", "#34d399");
    else
      setTestStatus(
        status,
        iconWarn(14),
        t("webLoginExpired") || "Please log in at chat.deepseek.com",
        "#f59e0b"
      );
  }
}

async function refreshWebLoginState({ autoOpen = false } = {}) {
  try {
    const resp = await chrome.runtime.sendMessage({ action: "webProviderProbe" });
    const ok = !!(resp && resp.ok);
    renderWebLoginState(ok);
    if (!ok && autoOpen && !_webLoginAutoOpened) {
      _webLoginAutoOpened = true;
      chrome.runtime.sendMessage({ action: "openWebLogin" });
    }
    return ok;
  } catch {
    renderWebLoginState(false);
    return false;
  }
}

// 兼容旧调用（隐藏的「测试连接」按钮）
async function checkWebLogin() {
  return refreshWebLoginState();
}

function initWebLogin() {
  refreshWebLoginState({ autoOpen: true });
}

document.getElementById("webLoginBtn").addEventListener("click", () => {
  if (_webLoginLoggedIn) {
    refreshWebLoginState();
    return;
  }
  _webLoginAutoOpened = true;
  chrome.runtime.sendMessage({ action: "openWebLogin" });
});

chrome.runtime.onMessage.addListener((msg) => {
  if (msg && msg.action === "webLoginSuccess") refreshWebLoginState();
});

document.getElementById("testApiBtn").addEventListener("click", async () => {
  const btn = document.getElementById("testApiBtn");
  const statusEl = document.getElementById("testApiStatus");
  btn.disabled = true;
  btn.textContent = (t("testApiButton") || "Test Connection") + "...";
  statusEl.textContent = "";

  const providerId = document.getElementById("apiProvider").value;
  const provider = getProvider(providerId);
  if (provider && provider.type === "deepseek-web") {
    // 免 Key 提供商：复用「检查登录」，不做 API 探测
    await checkWebLogin(btn, statusEl);
    return;
  }
  const apiType =
    providerId === "custom" ? document.getElementById("apiType").value : provider.type;
  const baseUrl = document.getElementById("apiBaseUrl").value.trim();
  const apiKey = document.getElementById("apiKey").value.trim();
  const model = document.getElementById("apiModel").value.trim();

  if (!baseUrl || !apiKey || !model) {
    const msg = t("testApiRequired") || "Fill in Base URL, API Key, and Model first";
    setTestStatus(statusEl, iconWarn(14), msg, "#f59e0b");
    toastError(msg);
    btn.disabled = false;
    btn.textContent = t("testApiButton") || "Test Connection";
    return;
  }

  // Save first — 🔒 API Key 仅存本地，其余设置仍同步
  const settingsToSync = {
    apiProvider: providerId,
    apiBaseUrl: baseUrl,
    apiModel: model,
    apiType: providerId === "custom" ? apiType : undefined,
  };
  if (apiKey) {
    await chrome.storage.local.set({ apiKey });
  } else {
    await chrome.storage.local.remove("apiKey");
  }
  await chrome.storage.sync.set(settingsToSync);

  try {
    const result = await chrome.runtime.sendMessage({ action: "testApi" });
    if (result.ok) {
      const okMsg = t("testApiSuccess") || "Connection OK";
      setTestStatus(statusEl, iconSuccess(14), okMsg, "#34d399");
      toastSuccess(okMsg);
      // 测试成功后获取模型列表
      chrome.runtime.sendMessage({ action: "getModels" }).then((modelsResult) => {
        if (modelsResult.models && modelsResult.models.length > 0) {
          const modelSelect = document.getElementById("apiModel");
          const currentVal = modelSelect.value;
          modelSelect.innerHTML = `<option value="">${t("selectModelPlaceholder") || "-- select or enter model name --"}</option>`;
          modelsResult.models.forEach((m) => {
            const opt = document.createElement("option");
            opt.value = m.id;
            opt.textContent = m.id;
            modelSelect.appendChild(opt);
          });
          if (currentVal && [...modelSelect.options].some((o) => o.value === currentVal)) {
            modelSelect.value = currentVal;
          }
        }
      });
    } else {
      const errMsg = (t("testApiFailed") || "Connection failed:") + (result.error || "");
      setTestStatus(statusEl, iconError(14), errMsg, "#f87171");
      toastError(errMsg);
    }
  } catch (err) {
    const errMsg = (t("testApiFailed") || "Connection failed:") + err.message;
    setTestStatus(statusEl, iconError(14), errMsg, "#f87171");
    toastError(errMsg);
  }

  btn.disabled = false;
  btn.textContent = t("testApiButton") || "Test Connection";
});

// ---- 刷新模型列表 ----
document.getElementById("refreshModelsBtn").addEventListener("click", async () => {
  const btn = document.getElementById("refreshModelsBtn");
  const provider = getProvider(document.getElementById("apiProvider").value);
  // 网页版模型固定（deepseek-chat），没有 /models 可拉
  if (provider && provider.type === "deepseek-web") return;
  btn.textContent = "⟳";
  btn.disabled = true;
  try {
    const result = await chrome.runtime.sendMessage({ action: "getModels" });
    if (result.models && result.models.length > 0) {
      const modelSelect = document.getElementById("apiModel");
      const currentVal = modelSelect.value;
      modelSelect.innerHTML = `<option value="">${t("selectModelPlaceholder") || "-- select or enter model name --"}</option>`;
      result.models.forEach((m) => {
        const opt = document.createElement("option");
        opt.value = m.id;
        opt.textContent = m.id;
        modelSelect.appendChild(opt);
      });
      if (currentVal && [...modelSelect.options].some((o) => o.value === currentVal)) {
        modelSelect.value = currentVal;
      }
    }
  } catch (_) {}
  btn.disabled = false;
  btn.textContent = "↻";
});

// ---- 添加动作（列表末行）：新建后自动展开新行 ----
btnAdd.addEventListener("click", () => {
  actions = readAllCards();
  actions.push({ label: t("newButtonLabel"), prompt: "", thinking: "default" });
  expandedIndex = actions.length - 1;
  render();
  autoSave();
  const cards = container.querySelectorAll(".action-card");
  const last = cards[cards.length - 1];
  if (!last) return;
  last.scrollIntoView({ behavior: "smooth", block: "nearest" });
  const nameInput = last.querySelector(".action-card-label-input");
  nameInput.focus();
  nameInput.select();
});

// ---- 自动保存 ----
// 保存成功 toast 防抖：连续保存（如快速切换多个设置）只提示一次
let _saveToastTimer = null;
function autoSave() {
  // 收费 provider / API-only 参数已从 UI 移除：只读写仍然可见的字段，
  // 避免把隐藏字段覆盖成空值（旧的 API Key 等数据原样保留）。
  const cleaned = readAllCards().filter((a) => a.label);
  const thinkingToggle = document.getElementById("web-thinking-toggle");
  const searchToggle = document.getElementById("web-search-toggle");

  chrome.storage.sync.set(
    {
      apiProvider: "deepseek-web",
      quickActions: cleaned,
      quickActionsLang: getCurrentLang(),
      maxRounds: maxRoundsInput ? parseInt(maxRoundsInput.value, 10) || 20 : 20,
      maxContextLen: maxContextInput ? parseInt(maxContextInput.value, 10) || 15000 : 15000,
      webThinkingEnabled: thinkingToggle ? thinkingToggle.checked : true,
      webSearchEnabled: searchToggle ? searchToggle.checked : false,
    },
    () => {
      clearTimeout(_saveToastTimer);
      _saveToastTimer = setTimeout(() => {
        toastSuccess(t("savedSuccess") || "Saved");
      }, 400);
    }
  );
  actions = cleaned;
}

// Bind auto-save to settings changes
document.getElementById("apiProvider").addEventListener("change", autoSave);
document.getElementById("apiBaseUrl").addEventListener("change", autoSave);
document.getElementById("apiKey").addEventListener("change", autoSave);
document.getElementById("apiModel").addEventListener("change", autoSave);
document.getElementById("apiType").addEventListener("change", autoSave);
if (maxRoundsInput) maxRoundsInput.addEventListener("change", autoSave);
if (maxContextInput) maxContextInput.addEventListener("change", autoSave);
document.getElementById("stream-output-toggle").addEventListener("change", autoSave);
document.getElementById("web-thinking-toggle").addEventListener("change", autoSave);
document.getElementById("web-search-toggle").addEventListener("change", autoSave);
document.getElementById("temperature").addEventListener("change", autoSave);
document.getElementById("max-tokens").addEventListener("change", autoSave);
document.getElementById("top-p").addEventListener("change", autoSave);
document.getElementById("frequency-penalty").addEventListener("change", autoSave);
document.getElementById("presence-penalty").addEventListener("change", autoSave);
document.getElementById("stop-sequences").addEventListener("change", autoSave);
document.getElementById("reasoning-level").addEventListener("change", autoSave);
document.getElementById("custom-system-prompt").addEventListener("change", autoSave);

// Quick action card changes (delegated — read DOM, no re-render to keep focus)
container.addEventListener("input", (e) => {
  if (e.target.classList.contains("action-card-label-input")) {
    e.target.style.width = measureLabelWidth(e.target.value) + "px";
  }
  autoSave();
});

// Language change already handles saving via setStoredLanguage

// ---- 重置所有设置 ----
document.getElementById("reset-all-btn").addEventListener("click", () => {
  const msg = t("resetConfirm") || "确定要重置所有设置吗？此操作不可撤销。";
  if (!confirm(msg)) return;
  chrome.storage.sync.clear(() => {
    // 🔒 同时清除本地保存的 API Key
    chrome.storage.local.remove(["apiKey", "deepseekApiKey", "advancedParamsOpen"], () => {
      location.reload();
    });
  });
});
