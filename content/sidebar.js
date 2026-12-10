// ==============================================
// DeepPage — Sidebar Panel UI
// ==============================================

// ===== Panel State =====
let chatPanel = null;
let panelOpen = false;
let quickActions = [];
let DEFAULT_QUICK_ACTIONS = [];
let _exportMenuOpen = false;
let _selBtn = null;

// ===== 全局监听器（命名引用，供 destroyDeepPage 精确移除） =====
// 导出菜单全局点击（面板创建后绑定；元素被移除时不再空转）
function onDocumentClick(e) {
  const menu = document.getElementById("__dp-export-menu");
  const btn = document.getElementById("__dp-export-btn");
  if (!menu || !btn) return;
  if (btn.contains(e.target)) {
    e.stopPropagation();
    _exportMenuOpen = !_exportMenuOpen;
    menu.classList.toggle("__dp-show", _exportMenuOpen);
    return;
  }
  if (!menu.contains(e.target)) {
    _exportMenuOpen = false;
    menu.classList.remove("__dp-show");
    return;
  }
  // 菜单项点击
  const item = e.target.closest("div[data-action]");
  if (item) {
    _exportMenuOpen = false;
    menu.classList.remove("__dp-show");
    exportConversation(item.dataset.action);
  }
}

function onDocumentKeydown(e) {
  if (e.key === "Escape" && isFullscreen) toggleFullscreen();
}

function onDocumentMouseup(e) {
  const t = e.target;
  if (
    t &&
    t.closest &&
    (t.closest("#__dp-panel") || t.closest("#__dp-sel-btn") || t.closest("#__dp-btn"))
  ) {
    hideSelBtn();
    return;
  }
  const sel = window.getSelection();
  const text = sel ? sel.toString().trim() : "";
  if (sel && !sel.isCollapsed && text.length > 0) {
    showSelBtn(e.clientX, e.clientY);
  } else {
    hideSelBtn();
  }
}

function onProviderChanged(changes, area) {
  if (area !== "sync") return;
  if (changes.apiProvider || changes.apiModel) {
    const b = document.getElementById("__dp-btn");
    if (b) updateProviderIcon(b);
  }
}

function onSpaNavigate() {
  removeSelBtn();
}

// 站点黑名单命中时销毁整个 DeepPage UI（按钮 + 面板 + 全局监听）
function destroyDeepPage() {
  try {
    panelOpen = false;
    isFullscreen = false;
    _exportMenuOpen = false;
    document.removeEventListener("click", handleClickOutside);
    document.removeEventListener("click", onDocumentClick);
    document.removeEventListener("keydown", onDocumentKeydown);
    document.removeEventListener("mouseup", onDocumentMouseup);
    window.removeEventListener("dp:spa-navigate", onSpaNavigate);
    window.removeEventListener("popstate", onSpaNavigate);
    window.removeEventListener("hashchange", onSpaNavigate);
    chrome.storage.onChanged.removeListener(onProviderChanged);
    removeSelBtn();
    const btn = document.getElementById("__dp-btn");
    if (btn) btn.remove();
    const panel = document.getElementById("__dp-panel");
    if (panel) panel.remove();
    chatPanel = null;
  } catch (e) {
    console.warn("[DeepPage] 销毁失败:", e);
  }
}

// ===== Panel UI =====

function initDefaultActions() {
  DEFAULT_QUICK_ACTIONS = [
    {
      id: "summarize",
      label: t("defaultSummarizeLabel"),
      prompt: t("defaultSummarizePrompt"),
      thinking: "off",
    },
    {
      id: "outline",
      label: t("defaultOutlineLabel"),
      prompt: t("defaultOutlinePrompt"),
      thinking: "off",
    },
    {
      id: "translate",
      label: t("defaultTranslateLabel"),
      prompt: t("defaultTranslatePrompt"),
      thinking: "off",
    },
  ];
}

function renderQuickActions() {
  const container = document.getElementById("__dp-quick-actions");
  if (!container) return;
  container.innerHTML = "";
  for (const action of quickActions) {
    const btn = document.createElement("button");
    btn.className = "__dp-quick-btn";
    // 自绘图标 + 纯文字 label（i18n 文案已去除 emoji 前缀）
    const icon = document.createElement("span");
    icon.className = "__dp-quick-icon";
    icon.innerHTML = iconForAction(action.id);
    const label = document.createElement("span");
    label.textContent = action.label;
    btn.appendChild(icon);
    btn.appendChild(label);
    btn.addEventListener("click", () => {
      sendMessage({ prompt: action.prompt, thinking: action.thinking });
    });
    container.appendChild(btn);
  }
}

function loadQuickActionsFromStorage() {
  chrome.storage.sync.get(["quickActions", "quickActionsLang"], (result) => {
    const currentLang = getCurrentLang();
    const savedLang = result.quickActionsLang;
    // 语言变了 → 用默认值
    if (result.quickActions && result.quickActions.length && savedLang === currentLang) {
      // 旧快照可能缺 id / label 带 emoji 前缀 → 统一归一化后再渲染，
      // 否则三个按钮都会回退到同一个扳手图标。
      quickActions = normalizeQuickActions(result.quickActions, DEFAULT_QUICK_ACTIONS);
    } else {
      quickActions = DEFAULT_QUICK_ACTIONS;
    }
    renderQuickActions();
  });
}

function createChatPanel() {
  const panel = document.createElement("div");
  panel.id = "__dp-panel";
  panel.innerHTML = `
    <div id="__dp-panel-header">
      <span><svg width="18" height="18" viewBox="0 0 512 509.64" fill="none" style="vertical-align:middle"><path fill="currentColor" fill-rule="nonzero" d="M440.898 139.167c-4.001-1.961-5.723 1.776-8.062 3.673-.801.612-1.479 1.407-2.154 2.141-5.848 6.246-12.681 10.349-21.607 9.859-13.048-.734-24.192 3.368-34.04 13.348-2.093-12.307-9.048-19.658-19.635-24.37-5.54-2.449-11.141-4.9-15.02-10.227-2.708-3.795-3.447-8.021-4.801-12.185-.861-2.509-1.725-5.082-4.618-5.512-3.139-.49-4.372 2.142-5.601 4.349-4.925 9.002-6.833 18.921-6.647 28.962.432 22.597 9.972 40.597 28.932 53.397 2.154 1.47 2.707 2.939 2.032 5.082-1.293 4.41-2.832 8.695-4.186 13.105-.862 2.817-2.157 3.429-5.172 2.205-10.402-4.346-19.391-10.778-27.332-18.553-13.481-13.044-25.668-27.434-40.873-38.702a177.614 177.614 0 00-10.834-7.409c-15.512-15.063 2.032-27.434 6.094-28.902 4.247-1.532 1.478-6.797-12.251-6.736-13.727.061-26.285 4.653-42.288 10.777-2.34.92-4.801 1.593-7.326 2.142-14.527-2.756-29.608-3.368-45.367-1.593-29.671 3.305-53.368 17.329-70.788 41.272-20.928 28.785-25.854 61.482-19.821 95.59 6.34 35.943 24.683 65.704 52.876 88.974 29.239 24.123 62.911 35.943 101.32 33.677 23.329-1.346 49.307-4.468 78.607-29.27 7.387 3.673 15.142 5.144 28.008 6.246 9.911.92 19.452-.49 26.839-2.019 11.573-2.449 10.773-13.166 6.586-15.124-33.915-15.797-26.47-9.368-33.24-14.573 17.235-20.39 43.213-41.577 53.369-110.222.8-5.448.121-8.877 0-13.287-.061-2.692.553-3.734 3.632-4.041 8.494-.981 16.742-3.305 24.314-7.471 21.975-12.002 30.84-31.719 32.933-55.355.307-3.612-.061-7.348-3.879-9.245v-.003zM249.4 351.89c-32.872-25.838-48.814-34.352-55.4-33.984-6.155.368-5.048 7.41-3.694 12.002 1.415 4.532 3.264 7.654 5.848 11.634 1.785 2.634 3.017 6.551-1.784 9.493-10.587 6.55-28.993-2.205-29.856-2.635-21.421-12.614-39.334-29.269-51.954-52.047-12.187-21.924-19.267-45.435-20.435-70.542-.308-6.061 1.478-8.207 7.509-9.307 7.94-1.471 16.127-1.778 24.068-.615 33.547 4.9 62.108 19.902 86.054 43.66 13.666 13.531 24.007 29.699 34.658 45.496 11.326 16.778 23.514 32.761 39.026 45.865 5.479 4.592 9.848 8.083 14.035 10.656-12.62 1.407-33.673 1.714-48.075-9.676zm15.899-102.519c.521-2.111 2.421-3.658 4.722-3.658a4.74 4.74 0 011.661.305c.678.246 1.293.614 1.786 1.163.861.859 1.354 2.083 1.354 3.368 0 2.695-2.154 4.837-4.862 4.837a4.748 4.748 0 01-4.738-4.034 5.01 5.01 0 01.077-1.981zm47.208 26.915c-2.606.996-5.2 1.778-7.707 1.88-4.679.244-9.787-1.654-12.556-3.981-4.308-3.612-7.386-5.631-8.679-11.941-.554-2.695-.247-6.858.246-9.246 1.108-5.144-.124-8.451-3.754-11.451-2.954-2.449-6.711-3.122-10.834-3.122-1.539 0-2.954-.673-4.001-1.224-1.724-.856-3.139-3-1.785-5.634.432-.856 2.525-2.939 3.018-3.305 5.6-3.185 12.065-2.144 18.034.244 5.54 2.266 9.727 6.429 15.759 12.307 6.155 7.102 7.263 9.063 10.773 14.39 2.771 4.163 5.294 8.451 7.018 13.348.877 2.561.071 4.74-2.341 6.277-.981.625-2.109 1.044-3.191 1.458z"/></svg> DeepPage</span>
      <div class="__dp-lang-wrap">
        <button id="__dp-lang-btn" class="__dp-lang-btn" title="${t("languageLabel") || "Language"}"></button>
        <div id="__dp-lang-menu" class="__dp-lang-menu"></div>
      </div>
      <button id="__dp-dark-toggle" class="__dp-dark-toggle" title="${t("darkModeToggle") || "Toggle dark mode"}"></button>
      <button id="__dp-history-btn" title="${t("historyButton") || "History"}"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2L2 7l10 5 10-5-10-5z"/><path d="M2 17l10 5 10-5"/><path d="M2 12l10 5 10-5"/></svg></button>
      <button id="__dp-export-btn" title="${t("exportButton") || "Export"}"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg></button>
      <div id="__dp-export-menu" >
        <div data-action="markdown">${t("exportMarkdown") || "Copy Markdown"}</div>
        <div data-action="text">${t("exportText") || "Copy Plain Text"}</div>
        <div data-action="download">${t("exportDownload") || "Download .md"}</div>
        <div data-action="pdf">${t("exportPdf") || "Download PDF"}</div>
        <div data-action="word">${t("exportWord") || "Download Word"}</div>
      </div>
      <button id="__dp-clear-ctx-btn" title="${t("clearContextBtn") || "Clear Context"}"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><line x1="10" y1="11" x2="10" y2="17"/><line x1="14" y1="11" x2="14" y2="17"/></svg></button>
      <button id="__dp-fullscreen-btn" title="${t("fullscreenButton") || "Fullscreen"}"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M21 8V5a2 2 0 0 0-2-2h-3"/><path d="M3 16v3a2 2 0 0 0 2 2h3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/></svg></button>
      <button id="__dp-close">${iconClose(16)}</button>
    </div>
    <div id="__dp-context-bar" class="__dp-hidden">
      ${iconContext(14)} <span id="__dp-context-title"></span>
    </div>
    <div id="__dp-quick-actions" class="__dp-hidden"></div>
    <div id="__dp-login-notice" class="__dp-hidden">
      <div id="__dp-login-notice-title">${t("loginNoticeTitle")}</div>
      <div class="__dp-small">${t("loginNoticeStep1")}</div>
      <button id="__dp-login-btn" type="button">${t("webLoginAction")}</button>
    </div>
    <div id="__dp-chat"></div>
    <div id="__dp-toolbar">
      <button id="__dp-think-toggle" class="__dp-tool-btn" type="button" aria-pressed="true">${t("webThinkingLabel")}</button>
      <button id="__dp-search-toggle" class="__dp-tool-btn" type="button" aria-pressed="false">${t("webSearchLabel")}</button>
    </div>
    <div id="__dp-attach-list" class="__dp-hidden"></div>
    <div id="__dp-input-row">
      <button id="__dp-attach" type="button" title="${t("attachButton")}"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"/></svg></button>
      <input id="__dp-file-input" type="file" multiple accept="image/*,.pdf,.doc,.docx,.txt,.md,.csv,.xls,.xlsx,.ppt,.pptx" style="display:none" />
      <button id="__dp-new-btn" title="${t("newChatShort") || "New"}">${iconNew(16)}</button>
      <textarea id="__dp-input" placeholder="${t("inputPlaceholder")}" rows="1"></textarea>
      <button id="__dp-send">${iconSend(16)}</button>
    </div>
    <!-- 四个拖拽手柄 -->
    <div class="__dp-resize-handle tl" data-dir="tl"></div>
    <div class="__dp-resize-handle tr" data-dir="tr"></div>
    <div class="__dp-resize-handle bl" data-dir="bl"></div>
    <div class="__dp-resize-handle br" data-dir="br"></div>
  `;
  document.body.appendChild(panel);
  return panel;
}

// 空对话时禁用导出/清除上下文/新建按钮，避免“按了没反应”的困惑
function updateHeaderButtons() {
  const empty = currentMessages.length === 0;
  const exportBtn = document.getElementById("__dp-export-btn");
  const clearBtn = document.getElementById("__dp-clear-ctx-btn");
  const newBtn = document.getElementById("__dp-new-btn");
  if (exportBtn) exportBtn.disabled = empty;
  if (clearBtn) clearBtn.disabled = empty;
  if (newBtn) newBtn.disabled = empty;
}

// 拖拽期间用 setPointerCapture 完全接管鼠标：
// 指针捕获后所有 pointer 事件只派发给捕获元素，页面元素收不到任何鼠标事件
// （不会触发 hover、文本选中、页面自身的拖拽逻辑），pointerup 后自动释放。
// 注意：不能在 pointerdown 立即捕获 —— header 内的菜单项（导出/语言，都是 div）
// 会被误捕获，导致随后的 click target 变成 header、菜单点击失效。
// 因此等位移超过阈值才正式拖拽并捕获；此时鼠标仍在 header 内，页面收不到事件。
const PANEL_DRAG_THRESHOLD = 4; // px

function enableDrag(headerEl, panelEl) {
  let isDragging = false,
    pressed = false,
    pointerId = 0,
    startX,
    startY,
    startLeft,
    startTop;
  headerEl.addEventListener("pointerdown", (e) => {
    if (panelEl.classList.contains("__dp-fullscreen")) return;
    // header 内交互控件（按钮/语言菜单/导出菜单）不启动拖拽
    if (e.target.closest("button, select, .__dp-lang-menu, .__dp-lang-item, #__dp-export-menu"))
      return;
    pressed = true;
    pointerId = e.pointerId;
    const rect = panelEl.getBoundingClientRect();
    startX = e.clientX;
    startY = e.clientY;
    startLeft = rect.left;
    startTop = rect.top;
    e.preventDefault();
  });
  headerEl.addEventListener("pointermove", (e) => {
    if (!pressed || e.pointerId !== pointerId) return;
    if (!isDragging) {
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      if (Math.abs(dx) < PANEL_DRAG_THRESHOLD && Math.abs(dy) < PANEL_DRAG_THRESHOLD) return;
      // 位移超过阈值 → 正式进入拖拽并接管鼠标
      isDragging = true;
      panelEl.style.left = startLeft + "px";
      panelEl.style.top = startTop + "px";
      panelEl.style.transform = "none";
      panelEl.style.bottom = "auto";
      panelEl.style.right = "auto";
      try {
        headerEl.setPointerCapture(e.pointerId);
      } catch (err) {
        /* 极少数环境不支持捕获时退化为普通拖动 */
      }
    }
    let left = startLeft + e.clientX - startX;
    let top = startTop + e.clientY - startY;
    // 边界限制
    const w = panelEl.offsetWidth,
      h = panelEl.offsetHeight;
    left = Math.max(0, Math.min(left, window.innerWidth - w));
    top = Math.max(0, Math.min(top, window.innerHeight - h));
    panelEl.style.left = left + "px";
    panelEl.style.top = top + "px";
  });
  const endDrag = (e) => {
    if (e.pointerId !== pointerId) return;
    pressed = false;
    isDragging = false;
  };
  headerEl.addEventListener("pointerup", endDrag);
  headerEl.addEventListener("pointercancel", endDrag);
}

function enableResize(panelEl) {
  const handles = panelEl.querySelectorAll(".__dp-resize-handle");
  const minW = 260,
    minH = 280;

  handles.forEach((handle) => {
    handle.addEventListener("pointerdown", (e) => {
      if (panelEl.classList.contains("__dp-fullscreen")) return;
      e.preventDefault();
      e.stopPropagation();
      // 完全接管鼠标：捕获后所有事件派发给手柄，页面收不到
      try {
        handle.setPointerCapture(e.pointerId);
      } catch (err) {
        /* 不支持捕获时退化为普通缩放 */
      }

      const dir = handle.dataset.dir;
      const rect = panelEl.getBoundingClientRect();
      const startX = e.clientX;
      const startY = e.clientY;
      const startW = rect.width;
      const startH = rect.height;
      const startLeft = rect.left;
      const startTop = rect.top;

      const onMove = (ev) => {
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;

        let newW = startW,
          newH = startH;
        let newLeft = startLeft,
          newTop = startTop;

        switch (dir) {
          case "tl":
            newW = Math.max(minW, startW - dx);
            newH = Math.max(minH, startH - dy);
            newLeft = startLeft + (startW - newW);
            newTop = startTop + (startH - newH);
            break;
          case "tr":
            newW = Math.max(minW, startW + dx);
            newH = Math.max(minH, startH - dy);
            newTop = startTop + (startH - newH);
            break;
          case "bl":
            newW = Math.max(minW, startW - dx);
            newH = Math.max(minH, startH + dy);
            newLeft = startLeft + (startW - newW);
            break;
          case "br":
            newW = Math.max(minW, startW + dx);
            newH = Math.max(minH, startH + dy);
            break;
        }

        // 边界限制
        newLeft = Math.max(0, Math.min(newLeft, window.innerWidth - newW));
        newTop = Math.max(0, Math.min(newTop, window.innerHeight - newH));

        panelEl.style.setProperty("width", newW + "px", "important");
        panelEl.style.setProperty("height", newH + "px", "important");
        panelEl.style.setProperty("left", newLeft + "px", "important");
        panelEl.style.setProperty("top", newTop + "px", "important");
        panelEl.style.setProperty("bottom", "auto", "important");
        panelEl.style.setProperty("right", "auto", "important");
      };

      const onEnd = () => {
        handle.removeEventListener("pointermove", onMove);
        handle.removeEventListener("pointerup", onEnd);
        handle.removeEventListener("pointercancel", onEnd);
      };

      handle.addEventListener("pointermove", onMove);
      handle.addEventListener("pointerup", onEnd);
      handle.addEventListener("pointercancel", onEnd);
    });
  });
}

function handleClickOutside(e) {
  if (_suppressClose) return;
  const panel = document.getElementById("__dp-panel");
  const btn = document.getElementById("__dp-btn");
  if (!panel || !btn) return;
  // 用 composedPath 判断命中：按钮 click handler 内替换 innerHTML（如全屏/暗色图标切换）
  // 会使 e.target 脱离 DOM，panel.contains(e.target) 失效、误判为点击外部关闭面板。
  // composedPath 是事件派发时的路径快照，不受 DOM 后续变化影响。
  const path = e.composedPath ? e.composedPath() : [];
  if (path.includes(panel) || path.includes(btn)) return;
  // 面板当前开启 → 关闭
  if (panelOpen) togglePanel();
}

// 面板内滚轮拦截：面板内无可滚动区域、或滚动已到边界时 preventDefault，
// 阻止滚轮穿透导致主页面跟着滚动。
// 正常情况（面板内滚动区还有余地）不干预，面板内部照常滚动。
function onPanelWheel(e) {
  const panel = e.currentTarget;
  // 收集 target 到面板之间的可滚动元素（聊天区 / 历史列表 / 思考框等）
  const scrollers = [];
  let node = e.target;
  while (node && node !== panel) {
    if (node.scrollHeight > node.clientHeight + 1) scrollers.push(node);
    node = node.parentElement;
  }
  if (!scrollers.length) {
    e.preventDefault();
    return;
  }
  const delta = e.deltaY;
  const canScroll = scrollers.some((sc) =>
    delta > 0 ? sc.scrollTop < sc.scrollHeight - sc.clientHeight - 1 : sc.scrollTop > 1
  );
  if (!canScroll) e.preventDefault();
}

function togglePanel() {
  panelOpen = !panelOpen;
  const panel = document.getElementById("__dp-panel");
  const btn = document.getElementById("__dp-btn");
  panel.classList.toggle("__dp-open", panelOpen);
  btn.classList.toggle("__dp-hidden", panelOpen);
  if (panelOpen) {
    if (!chatHistory.length) {
      loadActiveConversation();
    } else {
      // 面板已加载过对话，但需刷新页面上下文
      pageContext = extractPageContent();
      updateContext(pageContext.title);
    }
    document.getElementById("__dp-input").focus();

    loadQuickActionsFromStorage();
    chrome.runtime.sendMessage({ action: "checkLogin" }, (resp) => {
      const loggedIn = !!resp?.loggedIn;
      showLoginNotice(!loggedIn);
      if (loggedIn) {
        document.getElementById("__dp-quick-actions").classList.remove("__dp-hidden");
      } else if (!_loginPromptShown) {
        // 打开面板时未登录：自动弹一次登录小窗
        _loginPromptShown = true;
        promptWebLogin();
      }
    });

    // 延迟一帧添加，避免点击按钮打开面板时立即触发关闭
    setTimeout(() => {
      document.addEventListener("click", handleClickOutside);
    }, 0);
  } else {
    document.removeEventListener("click", handleClickOutside);
    document.getElementById("__dp-quick-actions").classList.add("__dp-hidden");
  }
}

// ---- 全屏模式：面板铺满视口（四边留 24px margin） ----
let isFullscreen = false;
const FS_MAXIMIZE_SVG =
  '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M21 8V5a2 2 0 0 0-2-2h-3"/><path d="M3 16v3a2 2 0 0 0 2 2h3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/></svg>';
const FS_MINIMIZE_SVG =
  '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3v3a2 2 0 0 1-2 2H3"/><path d="M21 8h-3a2 2 0 0 1-2-2V3"/><path d="M3 16h3a2 2 0 0 1 2 2v3"/><path d="M16 21v-3a2 2 0 0 1 2-2h3"/></svg>';

function toggleFullscreen() {
  const panel = document.getElementById("__dp-panel");
  const btn = document.getElementById("__dp-fullscreen-btn");
  if (!panel || !btn) return;
  isFullscreen = !isFullscreen;
  panel.classList.toggle("__dp-fullscreen", isFullscreen);
  btn.innerHTML = isFullscreen ? FS_MINIMIZE_SVG : FS_MAXIMIZE_SVG;
  btn.title =
    t(isFullscreen ? "exitFullscreenButton" : "fullscreenButton") ||
    (isFullscreen ? "Exit Fullscreen" : "Fullscreen");
}

function createSelBtn() {
  // 自愈：按钮被外部（SPA 框架等）移除时重建，避免残留旧元素或重复元素
  if (_selBtn && document.body.contains(_selBtn)) return;
  if (_selBtn) _selBtn.remove();
  _selBtn = document.createElement("button");
  _selBtn.id = "__dp-sel-btn";
  _selBtn.innerHTML = `${iconAsk(13)} <span>${escapeHtml(t("selAskButton") || "对此段提问")}</span>`;
  _selBtn.addEventListener("click", onSelAsk);
  document.body.appendChild(_selBtn);
}

async function onSelAsk() {
  const sel = window.getSelection();
  const text = sel ? sel.toString().trim() : "";
  if (!text) return;
  hideSelBtn();
  sel.removeAllRanges();

  // 打开面板
  if (!panelOpen) {
    togglePanel();
    // 等待 loadActiveConversation（异步）完成
    await new Promise((r) => setTimeout(r, 50));
  }
  // 刷新页面上下文（面板已开也可能换了页面）
  pageContext = extractPageContent();
  updateContext(pageContext.title);

  // 检查当前对话上下文是否匹配当前页面
  const data = await loadConversations();
  let currentConv = data.conversations.find((c) => c.id === currentConvId);
  if (currentConv && currentConv.context && currentConv.context.url !== location.href) {
    // 不同页面 → 新建对话
    await newConversation();
    pageContext = extractPageContent();
    updateContext(pageContext.title);
  } else if (!currentConv || !currentConv.context) {
    // 无上下文记录 → 确保 pageContext 已设置
    if (!pageContext) {
      pageContext = extractPageContent();
      updateContext(pageContext.title);
    }
  }

  // 将选中内容作为用户消息发送
  const msg = `${t("selContextLabel") || "选中内容"}：\n\n${text.slice(0, 8000)}`;
  const input = document.getElementById("__dp-input");
  if (input) {
    input.value = msg;
    input.dispatchEvent(new Event("input"));
    sendMessage();
  }
}

// 选区包围盒（多行/多 range 取并集；键盘选择等无几何信息时返回 null）
function selectionBoundingRect() {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return null;
  let box = null;
  for (let i = 0; i < sel.rangeCount; i++) {
    const r = sel.getRangeAt(i).getBoundingClientRect();
    if (!r || (r.width === 0 && r.height === 0)) continue;
    if (!box) {
      box = { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    } else {
      box.left = Math.min(box.left, r.left);
      box.top = Math.min(box.top, r.top);
      box.right = Math.max(box.right, r.right);
      box.bottom = Math.max(box.bottom, r.bottom);
    }
  }
  if (!box) return null;
  return {
    left: box.left,
    top: box.top,
    right: box.right,
    bottom: box.bottom,
    width: box.right - box.left,
    height: box.bottom - box.top,
  };
}

function showSelBtn(x, y) {
  if (!_selBtn) createSelBtn();
  // 更新文字（语言可能变了）
  _selBtn.innerHTML = `${iconAsk(13)} <span>${escapeHtml(t("selAskButton") || "对此段提问")}</span>`;
  // 先显示再量尺寸（display:none 时 offsetWidth 为 0）
  _selBtn.classList.add("__dp-show");

  const margin = 8;
  const gap = 8;
  const w = _selBtn.offsetWidth;
  const h = _selBtn.offsetHeight;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const rect = selectionBoundingRect();

  let left;
  let top;
  if (rect) {
    // 水平居中于选区，优先放上方；上方空间不足则放下方
    left = rect.left + rect.width / 2 - w / 2;
    top = rect.top - gap - h;
    if (top < margin) top = rect.bottom + gap;
  } else {
    // 无几何信息（键盘选择等）：回退到 mouseup 坐标
    left = x;
    top = y - h - 6;
  }
  // 视口内 clamp（左右/上下各留 8px）
  left = Math.min(Math.max(left, margin), Math.max(margin, vw - w - margin));
  top = Math.min(Math.max(top, margin), Math.max(margin, vh - h - margin));
  _selBtn.style.left = Math.round(left) + "px";
  _selBtn.style.top = Math.round(top) + "px";
}

function hideSelBtn() {
  if (_selBtn) _selBtn.classList.remove("__dp-show");
}

// 彻底移除选中按钮（SPA 导航时清理，避免旧页面的按钮残留）
function removeSelBtn() {
  if (_selBtn) {
    _selBtn.remove();
    _selBtn = null;
  }
}

// 监听 SPA 页面切换（pushState/replaceState + 浏览器前进后退 + hash 路由），导航后清理残留按钮
function watchSpaNavigation() {
  // 主世界 patch：content script 在 isolated world，直接改 history 方法对页面无效
  try {
    const s = document.createElement("script");
    s.src = chrome.runtime.getURL("content/spa-patch.js");
    s.onload = () => s.remove();
    (document.head || document.documentElement).appendChild(s);
  } catch (e) {
    console.warn("[DeepPage] spa-patch 注入失败:", e);
  }
  window.addEventListener("dp:spa-navigate", onSpaNavigate);
  window.addEventListener("popstate", onSpaNavigate);
  window.addEventListener("hashchange", onSpaNavigate);
}

function isSelectionValid() {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed) return false;
  const text = sel.toString().trim();
  if (!text) return false;
  // 忽略选中扩展 UI 元素的内容
  const node = sel.anchorNode;
  if (node && node.closest && (node.closest("#__dp-panel") || node.closest("#__dp-btn")))
    return false;
  return text.length >= 5 && text.length <= 8000;
}

// ===== 悬浮按钮拖拽 + 位置记忆 =====
const BTN_DRAG_THRESHOLD = 5; // px，小于此位移视为点击

function enableBtnDrag(btn) {
  let startX = 0,
    startY = 0,
    startLeft = 0,
    startTop = 0,
    dragging = false;

  btn.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    // 完全接管鼠标：捕获后事件只派发给按钮，页面收不到
    try {
      btn.setPointerCapture(e.pointerId);
    } catch (err) {
      /* 不支持捕获时退化为普通拖拽 */
    }
    const rect = btn.getBoundingClientRect();
    startX = e.clientX;
    startY = e.clientY;
    startLeft = rect.left;
    startTop = rect.top;
    dragging = false;
    btn.classList.add("__dp-dragging");

    const onMove = (ev) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (!dragging && Math.abs(dx) < BTN_DRAG_THRESHOLD && Math.abs(dy) < BTN_DRAG_THRESHOLD)
        return;
      dragging = true;
      // 从 bottom/right 定位切换为 left/top 定位
      btn.style.right = "auto";
      btn.style.bottom = "auto";
      btn.style.left = Math.max(0, startLeft + dx) + "px";
      btn.style.top = Math.max(0, startTop + dy) + "px";
    };

    const onUp = (ev) => {
      btn.removeEventListener("pointermove", onMove);
      btn.removeEventListener("pointerup", onUp);
      btn.removeEventListener("pointercancel", onUp);
      btn.classList.remove("__dp-dragging");
      if (dragging) {
        btn._dpDragged = true;
        // clamp 到视口内，避免拖出屏幕
        const w = btn.offsetWidth,
          h = btn.offsetHeight;
        const x = Math.min(Math.max(0, startLeft + ev.clientX - startX), window.innerWidth - w);
        const y = Math.min(Math.max(0, startTop + ev.clientY - startY), window.innerHeight - h);
        btn.style.left = x + "px";
        btn.style.top = y + "px";
        chrome.storage.sync.set({ btnPos: { x, y } });
        // 防止紧随其后的 click 触发 togglePanel
        setTimeout(() => {
          btn._dpDragged = false;
        }, 50);
      }
    };

    btn.addEventListener("pointermove", onMove);
    btn.addEventListener("pointerup", onUp);
    btn.addEventListener("pointercancel", onUp);
  });
}

function restoreBtnPos(btn) {
  chrome.storage.sync.get("btnPos", (result) => {
    const pos = result.btnPos;
    if (!pos || typeof pos.x !== "number" || typeof pos.y !== "number") return;
    const w = btn.offsetWidth || 56;
    const h = btn.offsetHeight || 56;
    const x = Math.min(Math.max(0, pos.x), window.innerWidth - w);
    const y = Math.min(Math.max(0, pos.y), window.innerHeight - h);
    btn.style.right = "auto";
    btn.style.bottom = "auto";
    btn.style.left = x + "px";
    btn.style.top = y + "px";
  });
}

function createButton() {
  try {
    if (document.getElementById("__dp-btn")) return;

    // 先用检测的语言初始化，再异步加载存储的偏好
    window.__dp_lang = detectLanguage();
    initDefaultActions();
    // 加载页面正文截断长度配置（供 extractPageContent 同步读取）
    chrome.storage.sync.get("maxContextLen", (result) => {
      setMaxContextLen(result.maxContextLen);
    });
    loadLanguage(() => {
      initDefaultActions();
      // 面板已创建则更新占位符
      const inp = document.getElementById("__dp-input");
      if (inp) inp.placeholder = t("inputPlaceholder");
    });

    const btn = document.createElement("button");
    btn.id = "__dp-btn";
    btn.title = "DeepPage";
    // 内联样式兜底：防止页面全局 CSS（如 Fluent UI 等框架的 button 规则）覆盖尺寸/形状。
    // 注意：不写 display，由 CSS 控制（#__dp-btn flex / #__dp-btn.__dp-hidden none），
    // 否则内联 display:flex 会压过 __dp-hidden 的 display:none，面板打开时按钮无法隐藏。
    btn.style.cssText =
      "position:fixed;bottom:30px;right:30px;width:56px;height:56px;" +
      "min-width:56px;max-width:56px;min-height:56px;max-height:56px;" +
      "padding:0;margin:0;border-radius:50%;border:none;background:#4a6cf7;" +
      "color:white;align-items:center;justify-content:center;" +
      "box-sizing:content-box;z-index:2147483646;";
    btn.innerHTML =
      '<svg width="28" height="28" viewBox=\"0 0 512 509.64\" fill=\"none\" style=\"vertical-align:middle\"><path fill=\"currentColor\" fill-rule=\"nonzero\" d=\"M440.898 139.167c-4.001-1.961-5.723 1.776-8.062 3.673-.801.612-1.479 1.407-2.154 2.141-5.848 6.246-12.681 10.349-21.607 9.859-13.048-.734-24.192 3.368-34.04 13.348-2.093-12.307-9.048-19.658-19.635-24.37-5.54-2.449-11.141-4.9-15.02-10.227-2.708-3.795-3.447-8.021-4.801-12.185-.861-2.509-1.725-5.082-4.618-5.512-3.139-.49-4.372 2.142-5.601 4.349-4.925 9.002-6.833 18.921-6.647 28.962.432 22.597 9.972 40.597 28.932 53.397 2.154 1.47 2.707 2.939 2.032 5.082-1.293 4.41-2.832 8.695-4.186 13.105-.862 2.817-2.157 3.429-5.172 2.205-10.402-4.346-19.391-10.778-27.332-18.553-13.481-13.044-25.668-27.434-40.873-38.702a177.614 177.614 0 00-10.834-7.409c-15.512-15.063 2.032-27.434 6.094-28.902 4.247-1.532 1.478-6.797-12.251-6.736-13.727.061-26.285 4.653-42.288 10.777-2.34.92-4.801 1.593-7.326 2.142-14.527-2.756-29.608-3.368-45.367-1.593-29.671 3.305-53.368 17.329-70.788 41.272-20.928 28.785-25.854 61.482-19.821 95.59 6.34 35.943 24.683 65.704 52.876 88.974 29.239 24.123 62.911 35.943 101.32 33.677 23.329-1.346 49.307-4.468 78.607-29.27 7.387 3.673 15.142 5.144 28.008 6.246 9.911.92 19.452-.49 26.839-2.019 11.573-2.449 10.773-13.166 6.586-15.124-33.915-15.797-26.47-9.368-33.24-14.573 17.235-20.39 43.213-41.577 53.369-110.222.8-5.448.121-8.877 0-13.287-.061-2.692.553-3.734 3.632-4.041 8.494-.981 16.742-3.305 24.314-7.471 21.975-12.002 30.84-31.719 32.933-55.355.307-3.612-.061-7.348-3.879-9.245v-.003zM249.4 351.89c-32.872-25.838-48.814-34.352-55.4-33.984-6.155.368-5.048 7.41-3.694 12.002 1.415 4.532 3.264 7.654 5.848 11.634 1.785 2.634 3.017 6.551-1.784 9.493-10.587 6.55-28.993-2.205-29.856-2.635-21.421-12.614-39.334-29.269-51.954-52.047-12.187-21.924-19.267-45.435-20.435-70.542-.308-6.061 1.478-8.207 7.509-9.307 7.94-1.471 16.127-1.778 24.068-.615 33.547 4.9 62.108 19.902 86.054 43.66 13.666 13.531 24.007 29.699 34.658 45.496 11.326 16.778 23.514 32.761 39.026 45.865 5.479 4.592 9.848 8.083 14.035 10.656-12.62 1.407-33.673 1.714-48.075-9.676zm15.899-102.519c.521-2.111 2.421-3.658 4.722-3.658a4.74 4.74 0 011.661.305c.678.246 1.293.614 1.786 1.163.861.859 1.354 2.083 1.354 3.368 0 2.695-2.154 4.837-4.862 4.837a4.748 4.748 0 01-4.738-4.034 5.01 5.01 0 01.077-1.981zm47.208 26.915c-2.606.996-5.2 1.778-7.707 1.88-4.679.244-9.787-1.654-12.556-3.981-4.308-3.612-7.386-5.631-8.679-11.941-.554-2.695-.247-6.858.246-9.246 1.108-5.144-.124-8.451-3.754-11.451-2.954-2.449-6.711-3.122-10.834-3.122-1.539 0-2.954-.673-4.001-1.224-1.724-.856-3.139-3-1.785-5.634.432-.856 2.525-2.939 3.018-3.305 5.6-3.185 12.065-2.144 18.034.244 5.54 2.266 9.727 6.429 15.759 12.307 6.155 7.102 7.263 9.063 10.773 14.39 2.771 4.163 5.294 8.451 7.018 13.348.877 2.561.071 4.74-2.341 6.277-.981.625-2.109 1.044-3.191 1.458z\"/></svg>';
    // 按钮图标 = 当前配置的提供商 logo（hover 显示 提供商 · 模型）
    updateProviderIcon(btn);
    // options 页改配置后实时刷新按钮图标
    chrome.storage.onChanged.addListener(onProviderChanged);
    btn.addEventListener("click", () => {
      // 刚拖拽过：忽略本次点击，避免误触 togglePanel
      if (btn._dpDragged) {
        btn._dpDragged = false;
        return;
      }
      togglePanel();
    });
    document.body.appendChild(btn);

    // 悬浮按钮拖拽移动 + 位置记忆
    enableBtnDrag(btn);
    restoreBtnPos(btn);

    chatPanel = createChatPanel();
    // 初始为空对话：导出/清除上下文/新建按钮置灰
    updateHeaderButtons();

    // 启用拖拽移动 + 四角缩放
    enableDrag(document.getElementById("__dp-panel-header"), chatPanel);
    enableResize(chatPanel);

    // 滚轮拦截：面板内滚动到边界/无可滚动区域时不传给主页面
    chatPanel.addEventListener("wheel", onPanelWheel, { passive: false });

    // 绑定事件
    document.getElementById("__dp-close").addEventListener("click", togglePanel);
    document.getElementById("__dp-send").addEventListener("click", sendMessage);
    document.getElementById("__dp-history-btn").addEventListener("click", showHistory);

    // 导出菜单全局点击（面板创建后绑定；元素被移除时不再空转）
    document.addEventListener("click", onDocumentClick);
    document.getElementById("__dp-clear-ctx-btn").addEventListener("click", () => {
      clearContext();
    });
    document.getElementById("__dp-fullscreen-btn").addEventListener("click", toggleFullscreen);
    document.addEventListener("keydown", onDocumentKeydown);
    document.getElementById("__dp-new-btn").addEventListener("click", () => {
      if (currentMessages.length === 0) return;
      newConversation();
    });

    // 语言选择器（紧凑按钮 + 下拉菜单）
    const langBtn = document.getElementById("__dp-lang-btn");
    const langMenu = document.getElementById("__dp-lang-menu");
    const renderLangMenu = () => {
      const current = getCurrentLang();
      LANGUAGES.forEach((lang) => {
        const item = document.createElement("div");
        item.className = "__dp-lang-item" + (lang.code === current ? " active" : "");
        item.dataset.code = lang.code;
        item.textContent = lang.label;
        langMenu.appendChild(item);
      });
    };
    // 语言加载完后选中正确的选项
    function updateLangSelection() {
      const current = getCurrentLang();
      const lang = LANGUAGES.find((l) => l.code === current);
      langBtn.textContent = lang ? lang.short : current;
      langMenu.querySelectorAll(".__dp-lang-item").forEach((el) => {
        el.classList.toggle("active", el.dataset.code === current);
      });
    }
    renderLangMenu();
    updateLangSelection();
    loadLanguage(() => {
      initDefaultActions();
      updateLangSelection();
    });
    // 按钮：展开/收起菜单
    langBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      langMenu.classList.toggle("__dp-show");
    });
    // 菜单项：切换语言
    langMenu.addEventListener("click", (e) => {
      const item = e.target.closest(".__dp-lang-item");
      if (!item) return;
      e.stopPropagation();
      const code = item.dataset.code;
      langMenu.classList.remove("__dp-show");
      if (code === getCurrentLang()) return;
      setLanguage(code, () => {
        // 重新初始化默认按钮并刷新
        initDefaultActions();
        updateLangSelection();
        // 更新已发送的「已加载」消息（只更新正文 span，保留前置图标）
        const ctxMsg = document.querySelector('[data-msg-type="context-loaded"]');
        if (ctxMsg) {
          const content = ctxMsg.querySelector(".__dp-bubble-content");
          if (content && pageContext)
            content.textContent = `${t("contextLoaded", pageContext.title)}`;
        }
        // 更新所有复制按钮的提示文字
        document.querySelectorAll(".__dp-copy-btn").forEach((btn) => {
          btn.title = t("copyButton");
        });
        // 更新输入框占位符
        const input = document.getElementById("__dp-input");
        if (input) input.placeholder = t("inputPlaceholder");
        // 更新历史按钮提示
        const histBtn = document.getElementById("__dp-history-btn");
        if (histBtn) histBtn.title = t("historyButton") || "History";
        const newBtn = document.getElementById("__dp-new-btn");
        if (newBtn) newBtn.title = t("newChatShort") || "New";
        // 更新清除上下文按钮
        const clearCtxBtn = document.getElementById("__dp-clear-ctx-btn");
        if (clearCtxBtn) clearCtxBtn.title = t("clearContextBtn") || "Clear Context";
        const fsBtn = document.getElementById("__dp-fullscreen-btn");
        if (fsBtn)
          fsBtn.title =
            t(isFullscreen ? "exitFullscreenButton" : "fullscreenButton") ||
            (isFullscreen ? "Exit Fullscreen" : "Fullscreen");
        const darkToggleBtn = document.getElementById("__dp-dark-toggle");
        if (darkToggleBtn) darkToggleBtn.title = t("darkModeToggle") || "Toggle dark mode";
        // 更新导出按钮
        const exportBtn = document.getElementById("__dp-export-btn");
        if (exportBtn) exportBtn.title = t("exportButton") || "Export";
        // 更新下拉菜单文字
        const menu = document.getElementById("__dp-export-menu");
        if (menu) {
          const items = menu.querySelectorAll("div[data-action]");
          if (items[0]) items[0].textContent = t("exportMarkdown") || "Copy Markdown";
          if (items[1]) items[1].textContent = t("exportText") || "Copy Plain Text";
          if (items[2]) items[2].textContent = t("exportDownload") || "Download .md";
          if (items[3]) items[3].textContent = t("exportPdf") || "Download PDF";
          if (items[4]) items[4].textContent = t("exportWord") || "Download Word";
        }
        // 更新选中文本按钮
        if (_selBtn)
          _selBtn.innerHTML = `${iconAsk(13)} <span>${escapeHtml(t("selAskButton") || "对此段提问")}</span>`;
        if (panelOpen) {
          loadQuickActionsFromStorage();
        }
      });
    });
    // 点击面板内其他区域关闭语言菜单（按钮/菜单项已 stopPropagation）
    chatPanel.addEventListener("click", () => {
      langMenu.classList.remove("__dp-show");
    });
    // 面板关闭时也收起语言菜单
    document.getElementById("__dp-close").addEventListener("click", () => {
      langMenu.classList.remove("__dp-show");
    });

    // Dark mode toggle
    const darkBtn = document.getElementById("__dp-dark-toggle");
    const moonSVG =
      '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>';
    const sunSVG =
      '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg>';
    function applyDarkMode(dark) {
      if (dark) {
        chatPanel.classList.add("__dp-dark");
        darkBtn.innerHTML = sunSVG;
      } else {
        chatPanel.classList.remove("__dp-dark");
        darkBtn.innerHTML = moonSVG;
      }
    }
    // System dark mode — follows prefers-color-scheme, shares the same --dp-* vars as manual toggle
    const sysDarkMq = window.matchMedia("(prefers-color-scheme: dark)");
    const applySysDark = (e) => chatPanel.classList.toggle("dp-sys-dark", e.matches);
    sysDarkMq.addEventListener("change", applySysDark);
    applySysDark(sysDarkMq);
    chrome.storage.sync.get("darkMode", (result) => {
      applyDarkMode(!!result.darkMode);
    });
    darkBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const isDark = chatPanel.classList.contains("__dp-dark");
      applyDarkMode(!isDark);
      chrome.storage.sync.set({ darkMode: !isDark });
    });

    document.getElementById("__dp-input").addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        sendMessage();
      }
    });
    document.getElementById("__dp-input").addEventListener("input", function () {
      this.style.height = "auto";
      this.style.height = Math.min(this.scrollHeight, 120) + "px";
    });

    // 网页版开关 + 附件 + 登录按钮
    initWebToggles();
    initAttachments();
    const loginBtn = document.getElementById("__dp-login-btn");
    if (loginBtn) loginBtn.addEventListener("click", promptWebLogin);
    if (!window.__dpWebLoginListener) {
      window.__dpWebLoginListener = true;
      chrome.runtime.onMessage.addListener((msg) => {
        if (msg && msg.action === "webLoginSuccess") onWebLoginSuccess();
      });
    }

    // 选中文本浮动提问按钮
    createSelBtn();
    // 触发：鼠标松开时若选中有效文本则显示按钮（面板/按钮自身不触发）
    document.addEventListener("mouseup", onDocumentMouseup);
    // SPA 导航时清理选中按钮（避免旧页面残留）
    watchSpaNavigation();
  } catch (e) {
    console.warn("[DeepPage] 初始化失败:", e);
  }
}

// ===== 按钮图标 = 当前配置的提供商 logo =====
function providerIconHtml(providerId) {
  const icon = (PROVIDER_ICONS && PROVIDER_ICONS[providerId]) || PROVIDER_ICON_FALLBACK;
  const paths = icon.paths.map((d) => `<path fill="currentColor" d="${d}"/>`).join("");
  return `<svg viewBox="${icon.viewBox}" xmlns="http://www.w3.org/2000/svg" preserveAspectRatio="xMidYMid meet" style="width:26px;height:26px;vertical-align:middle">${paths}</svg>`;
}

function updateProviderIcon(btn) {
  if (!btn) return;
  chrome.storage.sync.get(["apiProvider", "apiModel"], (result) => {
    const provider = result.apiProvider || "deepseek";
    const model = result.apiModel || "deepseek-v4-flash";
    const label = (PROVIDER_LABELS && PROVIDER_LABELS[provider]) || provider;
    btn.innerHTML = providerIconHtml(provider);
    btn.title = `DeepPage — ${label} · ${model}`;
  });
}

// ===== 网页版开关（设置页 / 对话框共用 storage.sync） =====
function updateWebToggleButtons() {
  const think = document.getElementById("__dp-think-toggle");
  const search = document.getElementById("__dp-search-toggle");
  if (think) {
    think.classList.toggle("on", _webThinking);
    think.setAttribute("aria-pressed", String(_webThinking));
  }
  if (search) {
    search.classList.toggle("on", _webSearch);
    search.setAttribute("aria-pressed", String(_webSearch));
  }
}

function onWebToggleChanged(changes, area) {
  if (area !== "sync") return;
  if (changes.webThinkingEnabled) _webThinking = changes.webThinkingEnabled.newValue !== false;
  if (changes.webSearchEnabled) _webSearch = changes.webSearchEnabled.newValue === true;
  updateWebToggleButtons();
}

function initWebToggles() {
  chrome.storage.sync.get(["webThinkingEnabled", "webSearchEnabled"], (result) => {
    _webThinking = result.webThinkingEnabled !== false;
    _webSearch = result.webSearchEnabled === true;
    updateWebToggleButtons();
  });
  const think = document.getElementById("__dp-think-toggle");
  const search = document.getElementById("__dp-search-toggle");
  if (think) {
    think.addEventListener("click", () => {
      _webThinking = !_webThinking;
      updateWebToggleButtons();
      chrome.storage.sync.set({ webThinkingEnabled: _webThinking });
    });
  }
  if (search) {
    search.addEventListener("click", () => {
      _webSearch = !_webSearch;
      updateWebToggleButtons();
      chrome.storage.sync.set({ webSearchEnabled: _webSearch });
    });
  }
  chrome.storage.onChanged.addListener(onWebToggleChanged);
}

// ===== 附件（回形针 + 多选 + chips） =====
const ATTACH_LIMIT = 5;
const ATTACH_MAX_BYTES = 20 * 1024 * 1024;

function initAttachments() {
  const btn = document.getElementById("__dp-attach");
  const input = document.getElementById("__dp-file-input");
  if (!btn || !input) return;
  btn.addEventListener("click", () => input.click());
  input.addEventListener("change", async () => {
    const files = [...input.files];
    input.value = "";
    await addAttachments(files);
  });
}

async function addAttachments(files) {
  for (const file of files) {
    if (pendingAttachments.length >= ATTACH_LIMIT) {
      toastError(t("attachTooMany"));
      break;
    }
    if (file.size > ATTACH_MAX_BYTES) {
      toastError(t("attachTooLarge", file.name));
      continue;
    }
    const dataB64 = await fileToBase64(file);
    if (!dataB64) continue;
    pendingAttachments.push({
      name: file.name,
      mime: file.type || "application/octet-stream",
      size: file.size,
      dataB64,
    });
  }
  renderAttachmentChips();
}

function fileToBase64(file) {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => {
      const raw = String(reader.result || "");
      const comma = raw.indexOf(",");
      resolve(comma === -1 ? "" : raw.slice(comma + 1));
    };
    reader.onerror = () => resolve("");
    reader.readAsDataURL(file);
  });
}

function renderAttachmentChips() {
  const list = document.getElementById("__dp-attach-list");
  if (!list) return;
  list.innerHTML = "";
  if (!pendingAttachments.length) {
    list.classList.add("__dp-hidden");
    return;
  }
  list.classList.remove("__dp-hidden");
  pendingAttachments.forEach((att, index) => {
    const chip = document.createElement("span");
    chip.className = "__dp-attach-chip";
    const name = document.createElement("span");
    name.className = "__dp-attach-name";
    name.textContent = att.name;
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "__dp-attach-remove";
    remove.title = t("attachRemove");
    remove.textContent = "×";
    remove.addEventListener("click", () => {
      pendingAttachments.splice(index, 1);
      renderAttachmentChips();
    });
    chip.appendChild(name);
    chip.appendChild(remove);
    list.appendChild(chip);
  });
}

// 登录成功：隐藏提示 → 自动重发一次刚才失败的消息
function onWebLoginSuccess() {
  showLoginNotice(false);
  const quick = document.getElementById("__dp-quick-actions");
  if (quick) quick.classList.remove("__dp-hidden");
  if (!_pendingRetry) return;
  const pending = _pendingRetry;
  _pendingRetry = null;
  sendMessage({
    prompt: pending.text,
    thinking: pending.thinking,
    attachments: pending.attachments,
  });
}
