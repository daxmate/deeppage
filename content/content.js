// ==============================================
// DeepPage — Entry Point
// Styles are injected by manifest content_scripts.css (content.css)
// This file only boots up the chat panel
// ==============================================

// 站点黑名单过滤：命中规则 → 不创建任何 UI（注入后判断，见 Q5 方案 A）
function isCurrentSiteBlocked(blockedSites) {
  const { rules, errors } = parseSiteRules((blockedSites || []).join("\n"));
  // 存储前已校验，非法规则理论上不可达；防御：有非法规则时视为不拦截
  if (errors.length) return false;
  const port = currentPortNumber(location.protocol, location.port);
  return siteMatches(rules, location.hostname, port);
}

function maybeCreateButton() {
  if (document.getElementById("__dp-btn")) return;
  chrome.storage.sync.get("blockedSites", (result) => {
    if (isCurrentSiteBlocked(result.blockedSites)) return;
    createButton();
  });
}

// 实时生效（双向）：黑名单变更 → 已打开页面立即应用/恢复，无需刷新
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "sync" || !changes.blockedSites) return;
  const blocked = isCurrentSiteBlocked(changes.blockedSites.newValue);
  if (blocked) {
    destroyDeepPage();
  } else if (!document.getElementById("__dp-btn")) {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", createButton, { once: true });
    } else {
      createButton();
    }
  }
});

// DeepPage 依赖 HTML innerHTML 渲染界面。XML/SVG/XHTML 等文档对 innerHTML
// 做 XML 严格解析，注入的 HTML 模板（含 <br> 等未闭合标签）会抛
// "Failed to set the 'innerHTML' ... invalid XML" SyntaxError，直接跳过。
// 注意：content script 顶层不能写 return（Illegal return statement），用 if/else。
if (document.contentType && document.contentType !== "text/html") {
  // 非 HTML 文档：不注入
} else if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", maybeCreateButton);
} else {
  maybeCreateButton();
}
