// ==============================================
// DeepPage — isolated world relay for chat.deepseek.com
// 职责：SW <-> 页面 MAIN world 的唯一转手中继。
//   port（chrome.runtime.onConnect, name="deepseek-web"）<-> window.postMessage
// SW 用 chrome.tabs.connect(tabId, {name:"deepseek-web"}) 接入。
// ==============================================
(() => {
  "use strict";

  const PORT_NAME = "deepseek-web";

  function isToIsolated(data) {
    return data && typeof data === "object" && data.__dpWeb === true && data.dir === "to-isolated";
  }

  // SW 主动连接（每个 chat 一个 port；SW 休眠时 port 断开，静默不下线）
  const ports = new Set();

  chrome.runtime.onConnect.addListener((port) => {
    if (port.name !== PORT_NAME) return;
    ports.add(port);
    port.onDisconnect.addListener(() => ports.delete(port));
    port.onMessage.addListener((msg) => {
      if (!msg || typeof msg !== "object") return;
      // SW 侧消息不带信封字段，由中继补全（protocol 约定见 main.js 头注释）
      window.postMessage({ ...msg, __dpWeb: true, dir: "to-main" }, location.origin);
    });
  });

  window.addEventListener("message", (event) => {
    if (event.source !== window) return;
    const data = event.data;
    if (!isToIsolated(data)) return;
    for (const port of ports) {
      try {
        port.postMessage(data);
      } catch {
        // port 已断开：静默丢弃，等 SW 重新连接
      }
    }
  });
})();
