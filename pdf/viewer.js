// ==============================================
// DeepPage — 内置 PDF 阅读页
// - 复用 content script 的悬浮按钮 / 聊天面板（createButton）
// - pdf.js 渲染 canvas + TextLayer（文字可选中）
// - 逐页抽取文字，注入 window.__dpPageContextProvider 作为页面上下文
// ==============================================
import * as pdfjsLib from "../lib/pdf.min.mjs";

pdfjsLib.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL("lib/pdf.worker.min.mjs");

const ZOOM_MIN = 0.25;
const ZOOM_MAX = 4;
const PAGE_MARGIN = 16; // #dpv-pages 左右 padding
const TOOLBAR_GUARD = 60; // 页码判定：工具栏遮挡区高度

const els = {
  title: document.getElementById("dpv-title"),
  pageLabel: document.getElementById("dpv-page-label"),
  zoomLabel: document.getElementById("dpv-zoom-label"),
  zoomIn: document.getElementById("dpv-zoom-in"),
  zoomOut: document.getElementById("dpv-zoom-out"),
  fit: document.getElementById("dpv-fit"),
  native: document.getElementById("dpv-native"),
  status: document.getElementById("dpv-status"),
  pages: document.getElementById("dpv-pages"),
};

const state = {
  url: parsePdfUrl(),
  title: "",
  doc: null,
  totalPages: 0,
  pages: [], // Promise<PDFPageProxy>
  pageEls: [],
  scale: 1,
  fitScale: 1,
  fitMode: true,
  generation: 0,
  text: "",
  textReady: Promise.resolve(""),
  observer: null,
  allowCred: false,
};

// 从 ?file=<原始 URL> 取原始地址。
// 注意：不能用 URLSearchParams —— 原始 URL 里的 ? & 会被当成参数分隔符。
function parsePdfUrl() {
  const href = location.href;
  const idx = href.indexOf("file=");
  if (idx < 0) return "";
  const raw = href.slice(idx + "file=".length);
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function fileName(url) {
  try {
    const clean = url.split("#")[0].split("?")[0];
    const name = clean.slice(clean.lastIndexOf("/") + 1);
    return name || "PDF";
  } catch {
    return "PDF";
  }
}

function label(key, fallback, ...args) {
  const value = typeof t === "function" ? t(key, ...args) : "";
  return value && value !== key ? value : fallback;
}

function applyLabels() {
  els.zoomIn.title = label("pdfZoomIn", "Zoom in");
  els.zoomOut.title = label("pdfZoomOut", "Zoom out");
  els.fit.title = label("pdfFitWidth", "Fit width");
  els.native.textContent = label("pdfOpenNative", "Open in Chrome");
  els.native.title = label("pdfOpenNative", "Open in Chrome");
  updateZoomLabel();
  updatePageLabel(currentPage());
}

function setStatus(text, isError = false) {
  if (!text) {
    els.status.hidden = true;
    els.status.textContent = "";
    els.status.classList.remove("--error");
    return;
  }
  els.status.hidden = false;
  els.status.textContent = text;
  els.status.classList.toggle("--error", !!isError);
}

// ---- 上下文 provider：面板打开 / 发送消息时读取 ----
function pageContextProvider() {
  const text =
    typeof truncateContextText === "function" ? truncateContextText(state.text) : state.text;
  return {
    title: state.title || fileName(state.url),
    url: state.url || location.href,
    text,
  };
}

// ---- 文字抽取（逐页累加，供 provider 读取部分结果）----
async function extractText(doc) {
  let out = "";
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    let pageText = "";
    for (const item of content.items) {
      if (!item || typeof item.str !== "string") continue;
      pageText += item.str + (item.hasEOL ? "\n" : " ");
    }
    pageText = pageText
      .replace(/[ \t]+/g, " ")
      .replace(/ *\n */g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    if (pageText) out += (out ? "\n\n" : "") + pageText;
    state.text = out;
  }
  return out;
}

// ---- 布局与渲染 ----
function fitScaleFor(page) {
  const view = page.getViewport({ scale: 1 });
  const available = els.pages.clientWidth - PAGE_MARGIN * 2;
  const scale = available > 0 ? available / view.width : 1;
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, scale));
}

function ensureObserver() {
  if (state.observer) state.observer.disconnect();
  state.observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) renderPage(entry.target);
      }
    },
    { rootMargin: "800px 0px" }
  );
}

async function layout() {
  const generation = ++state.generation;
  state.pageEls = [];
  els.pages.innerHTML = "";

  const pages = await Promise.all(state.pages);
  if (generation !== state.generation) return;

  for (let i = 0; i < pages.length; i++) {
    const view = pages[i].getViewport({ scale: state.scale });
    const el = document.createElement("div");
    el.className = "dpv-page";
    el.dataset.page = String(i + 1);
    el.style.width = Math.ceil(view.width) + "px";
    el.style.height = Math.ceil(view.height) + "px";
    els.pages.appendChild(el);
    state.pageEls.push(el);
  }

  ensureObserver();
  for (const el of state.pageEls) state.observer.observe(el);

  updateZoomLabel();
  updatePageLabel(currentPage());
}

async function renderPage(el) {
  if (!el.isConnected || el.dataset.rendered === "1") return;
  el.dataset.rendered = "1";

  const index = Number(el.dataset.page) - 1;
  const page = await state.pages[index];
  if (!el.isConnected) return;

  const viewport = page.getViewport({ scale: state.scale });
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  const canvas = document.createElement("canvas");
  canvas.className = "dpv-canvas";
  canvas.width = Math.floor(viewport.width * ratio);
  canvas.height = Math.floor(viewport.height * ratio);
  canvas.style.width = Math.floor(viewport.width) + "px";
  canvas.style.height = Math.floor(viewport.height) + "px";
  el.appendChild(canvas);

  const ctx = canvas.getContext("2d");
  const renderParams = { canvasContext: ctx, viewport };
  if (ratio !== 1) renderParams.transform = [ratio, 0, 0, ratio, 0, 0];
  await page.render(renderParams).promise;
  if (!el.isConnected) return;

  // 文字层：透明文字覆盖在 canvas 上，保证可选中、可被 showSelBtn 捕获
  const textDiv = document.createElement("div");
  textDiv.className = "textLayer";
  textDiv.style.setProperty("--total-scale-factor", String(state.scale));
  textDiv.style.setProperty("--scale-factor", String(state.scale));
  el.appendChild(textDiv);

  const layer = new pdfjsLib.TextLayer({
    textContentSource: await page.getTextContent(),
    container: textDiv,
    viewport,
  });
  await layer.render();
}

// ---- 页码 / 缩放 ----
function currentPage() {
  if (!state.pageEls.length) return 1;
  for (let i = 0; i < state.pageEls.length; i++) {
    const rect = state.pageEls[i].getBoundingClientRect();
    if (rect.bottom > TOOLBAR_GUARD) return i + 1;
  }
  return state.pageEls.length;
}

function updatePageLabel(page) {
  const total = state.totalPages || 0;
  if (!total) {
    els.pageLabel.textContent = "";
    return;
  }
  els.pageLabel.textContent = label("pdfPageOf", `Page ${page} / ${total}`, page, total);
}

function updateZoomLabel() {
  // 百分比相对「适配宽度」显示：pdf.js 的 scale 是相对 72dpi 原尺寸的，
  // 直接显示会出现「230%」这种让人困惑的数字，适配宽度才应该是 100%。
  const base = state.fitScale || 1;
  els.zoomLabel.textContent = Math.round((state.scale / base) * 100) + "%";
}

function zoomTo(scale) {
  state.fitMode = false;
  state.scale = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, scale));
  layout();
}

function applyFit() {
  state.scale = state.fitScale;
  layout();
}

let scrollQueued = false;
function onScroll() {
  if (scrollQueued) return;
  scrollQueued = true;
  requestAnimationFrame(() => {
    scrollQueued = false;
    updatePageLabel(currentPage());
  });
}

// 读下载流并回报进度（部分 PDF 服务器很慢：实测 neurips 单个 570KB 文件要 60s+，
// 没有进度条用户会以为卡死）。拿不到 Content-Length 就退化为普通 arrayBuffer。
async function readPdfBytes(res) {
  const total = Number(res.headers.get("content-length")) || 0;
  if (!res.body || !total) return new Uint8Array(await res.arrayBuffer());

  const reader = res.body.getReader();
  const chunks = [];
  let received = 0;
  let lastPaint = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.length;
    const now = performance.now();
    if (now - lastPaint > 120) {
      lastPaint = now;
      const pct = Math.min(99, Math.round((received / total) * 100));
      setStatus(`${label("pdfLoading", "Loading PDF…")} ${pct}%`);
    }
  }
  const out = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

// ---- 启动 ----
async function openPdf() {
  if (!state.url) {
    setStatus(label("pdfLoadFailed", "Failed to load PDF"), true);
    return;
  }

  setStatus(label("pdfLoading", "Loading PDF…"));
  try {
    // 自己先把字节抓下来再交给 pdf.js：
    // 直接传 url 时 pdf.js 会在 worker 里做 Range 请求，部分服务器（如 proceedings.neurips.cc）
    // 不支持/不回 Range，worker 里的请求会一直挂着 → 阅读页永远停在「正在加载」。
    // 抓字节在页面侧完成（有 <all_urls> host 权限，跨域可直接读），稳定且能拿到 HTTP 状态码。
    // 先按匿名请求取（最快）；401/403 再带上 cookie 重试（登录态可见的 PDF 才会走到这一步）。
    // 注意不要默认 credentials:"include"：跨域带凭据会走 CORS 慢路径，实测单个 PDF 要 37s 才返回。
    let res = await fetch(state.url);
    if ((res.status === 401 || res.status === 403) && !state.allowCred) {
      state.allowCred = true;
      res = await fetch(state.url, { credentials: "include" });
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buffer = await readPdfBytes(res);
    const doc = await pdfjsLib.getDocument({
      data: new Uint8Array(buffer),
      isEvalSupported: false,
      disableRange: true,
      disableStream: true,
    }).promise;
    state.doc = doc;
    state.totalPages = doc.numPages;
    state.pages = Array.from({ length: doc.numPages }, (_, i) => doc.getPage(i + 1));

    const first = await state.pages[0];
    state.fitScale = fitScaleFor(first);
    state.scale = state.fitScale;

    await resolveTitle(doc);
    await layout();

    setStatus("");
    updatePageLabel(1);

    state.textReady = extractText(doc);
    // 面板打开时上下文不能为空：等文字抽取完成，最多 1.5s（超大 PDF 先给部分结果）
    await Promise.race([state.textReady, new Promise((resolve) => setTimeout(resolve, 1500))]);
  } catch (err) {
    console.warn("[DeepPage] PDF 加载失败:", err);
    const reason = err && err.message ? `：${err.message}` : "";
    setStatus(label("pdfLoadFailed", "Failed to load PDF") + reason, true);
  }
}

async function resolveTitle(doc) {
  try {
    const meta = await doc.getMetadata();
    const infoTitle = meta && meta.info && meta.info.Title;
    if (infoTitle && String(infoTitle).trim()) state.title = String(infoTitle).trim();
  } catch {
    // 元数据缺失可接受
  }
  if (!state.title) state.title = fileName(state.url);
  els.title.textContent = state.title;
  els.title.title = state.title;
  document.title = state.title + " — DeepPage";
}

function bootPanel() {
  if (document.getElementById("__dp-btn")) return;
  if (typeof createButton === "function") createButton();
}

async function boot() {
  window.__dpPageContextProvider = pageContextProvider;

  els.zoomIn.addEventListener("click", () => zoomTo(state.scale * 1.25));
  els.zoomOut.addEventListener("click", () => zoomTo(state.scale / 1.25));
  els.fit.addEventListener("click", () => {
    state.fitMode = true;
    applyFit();
  });
  els.native.href = state.url
    ? state.url + (state.url.includes("?") ? "&" : "?") + "dpnative=1"
    : "#";
  els.native.addEventListener("click", (e) => {
    if (!state.url) e.preventDefault();
  });
  window.addEventListener("resize", () => {
    if (!state.fitMode || !state.doc) return;
    state.fitScale = fitScaleForFromDoc();
    applyFit();
  });
  window.addEventListener("scroll", onScroll, { passive: true });

  applyLabels();
  if (typeof loadLanguage === "function") loadLanguage(() => applyLabels());

  await openPdf();
  bootPanel();
}

// resize 时页面已加载，直接取第一页的 scale=1 宽度
function fitScaleForFromDoc() {
  const el = state.pageEls[0];
  const available = els.pages.clientWidth - PAGE_MARGIN * 2;
  if (!el || available <= 0) return state.fitScale;
  const width = parseFloat(el.style.width) / state.scale;
  if (!width) return state.fitScale;
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, available / width));
}

boot();
