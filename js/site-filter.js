// ==============================================
// DeepPage — 站点黑名单过滤（域名 + 端口规则）
// 纯函数模块：解析规则 / 校验 / 匹配当前 URL
//
// 规则语法（一行一条）：
//   example.com          → 精确匹配该域名（任意端口）
//   *.example.com        → 匹配 example.com 及其所有子域名（任意端口）
//   localhost:3000       → 精确匹配端口
//   localhost:3000-3999  → 匹配端口闭区间（含两端）
//   # 开头 → 注释；空行 → 忽略
// 不支持协议 / 路径 / 查询参数（写入时即校验拒绝）
//
// 使用方式：经典 script 加载（content script / options 页）→ window.__dpSiteFilter
// ==============================================

// 「禁用所有本地地址」快捷按钮填入的规则
const LOCAL_ADDRESS_RULES = ["localhost", "127.0.0.1", "[::1]", "0.0.0.0"];

// 普通主机名：小写字母/数字/中划线/点，不允许首尾中划线、连续点
const HOST_RE = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*$/;
// IPv6 字面量（Chrome location.hostname 带方括号，如 [::1]）
const IPV6_RE = /^\[[0-9a-f:]+\]$/;
// 端口：纯数字或 a-b 区间
const PORT_RE = /^([0-9]{1,5})(?:-([0-9]{1,5}))?$/;

const MAX_PORT = 65535;

function isValidHost(host) {
  if (!host) return false;
  if (host.length > 253) return false;
  return HOST_RE.test(host) || IPV6_RE.test(host);
}

// 解析单行规则。
// 成功 → { host, subdomains, port: null | {min,max}, raw }
// 失败 → { error: "invalid-host" | "invalid-port" | "port-range" }
// 空行/纯注释 → null（调用方已过滤）
function parseSiteRule(line) {
  const raw = String(line).trim().toLowerCase();
  if (!raw || raw.startsWith("#")) return null;

  let hostPart;
  let portPart = null;
  if (raw.startsWith("[")) {
    // IPv6 字面量：[::1] 或 [::1]:3000
    const close = raw.indexOf("]");
    if (close === -1) return { error: "invalid-host" };
    hostPart = raw.slice(0, close + 1);
    const rest = raw.slice(close + 1);
    if (rest) {
      if (!rest.startsWith(":")) return { error: "invalid-port" };
      portPart = rest.slice(1);
    }
  } else {
    const idx = raw.indexOf(":");
    if (idx !== -1) {
      hostPart = raw.slice(0, idx);
      portPart = raw.slice(idx + 1);
    } else {
      hostPart = raw;
    }
  }

  // 主机名部分
  let host = hostPart;
  let subdomains = false;
  if (host.startsWith("*.")) {
    subdomains = true;
    host = host.slice(2);
  }
  if (!isValidHost(host)) return { error: "invalid-host" };

  // 端口部分（null = 任意端口）
  let port = null;
  if (portPart !== null) {
    if (portPart === "") return { error: "invalid-port" };
    const m = portPart.match(PORT_RE);
    if (!m) return { error: "invalid-port" };
    const a = parseInt(m[1], 10);
    if (a > MAX_PORT) return { error: "port-range" };
    if (m[2] !== undefined) {
      const b = parseInt(m[2], 10);
      if (b > MAX_PORT || a > b) return { error: "port-range" };
      port = { min: a, max: b };
    } else {
      port = { min: a, max: a };
    }
  }

  return { host, subdomains, port, raw };
}

// 解析整段规则文本（多行）。
// 返回 { rules: [...], errors: [{ line, code }] }（line 为原始行号，1-based）
function parseSiteRules(text) {
  const rules = [];
  const errors = [];
  const lines = String(text || "").split("\n");
  lines.forEach((line, i) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) return;
    const parsed = parseSiteRule(trimmed);
    if (!parsed) return;
    if (parsed.error) {
      errors.push({ line: i + 1, code: parsed.error });
    } else {
      rules.push(parsed);
    }
  });
  return { rules, errors };
}

// 匹配：当前页面 (hostname, port) 是否命中任意规则。
// hostname：location.hostname（小写）；port：数字（默认端口由调用方换算）
function siteMatches(rules, hostname, port) {
  const host = String(hostname || "").toLowerCase();
  if (!host) return false;
  const p = Number(port);
  for (const rule of rules) {
    // 域名匹配
    let hostOk;
    if (rule.subdomains) {
      hostOk = host === rule.host || host.endsWith("." + rule.host);
    } else {
      hostOk = host === rule.host;
    }
    if (!hostOk) continue;
    // 端口匹配（规则无端口 = 任意端口）
    if (rule.port === null) return true;
    if (Number.isFinite(p) && p >= rule.port.min && p <= rule.port.max) return true;
  }
  return false;
}

// 当前页面端口 → 数字（location.port 对默认端口返回 ""，按协议换算）
function currentPortNumber(protocol, portStr) {
  const p = parseInt(portStr, 10);
  if (Number.isFinite(p) && p > 0) return p;
  return protocol === "https:" ? 443 : 80;
}

const SiteFilter = {
  LOCAL_ADDRESS_RULES,
  parseSiteRule,
  parseSiteRules,
  siteMatches,
  currentPortNumber,
};

if (typeof window !== "undefined") {
  window.__dpSiteFilter = SiteFilter;
}
