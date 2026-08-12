// DeepPage — 站点黑名单过滤：纯函数单元测试
// 通过 node:vm 加载 js/site-filter.js（经典 script，无 export），在隔离上下文执行
import vm from "node:vm";
import fs from "node:fs";
import { test, expect } from "playwright/test";

const src = fs.readFileSync(new URL("../js/site-filter.js", import.meta.url), "utf8");
const ctx = vm.createContext({});
vm.runInContext(src, ctx);
const { parseSiteRule, parseSiteRules, siteMatches } = ctx;

// ---- 解析：合法规则 ----
test("解析合法规则", () => {
  const cases = [
    ["localhost", { host: "localhost", subdomains: false, port: null }],
    ["example.com", { host: "example.com", subdomains: false, port: null }],
    ["*.example.com", { host: "example.com", subdomains: true, port: null }],
    ["localhost:3000", { host: "localhost", subdomains: false, port: { min: 3000, max: 3000 } }],
    [
      "localhost:3000-3999",
      { host: "localhost", subdomains: false, port: { min: 3000, max: 3999 } },
    ],
    ["[::1]", { host: "[::1]", subdomains: false, port: null }],
    ["[::1]:8080", { host: "[::1]", subdomains: false, port: { min: 8080, max: 8080 } }],
    ["127.0.0.1", { host: "127.0.0.1", subdomains: false, port: null }],
    ["0.0.0.0", { host: "0.0.0.0", subdomains: false, port: null }],
    ["*.localhost", { host: "localhost", subdomains: true, port: null }],
  ];
  for (const [input, want] of cases) {
    const got = parseSiteRule(input);
    expect(got.error, `应成功解析: ${input}`).toBeUndefined();
    expect({ host: got.host, subdomains: got.subdomains, port: got.port }).toEqual(want);
  }
});

test("大小写与空白归一化", () => {
  expect(parseSiteRule("  Example.COM  ")).toMatchObject({ host: "example.com" });
  expect(parseSiteRule("LOCALHOST:3000")).toMatchObject({
    host: "localhost",
    port: { min: 3000, max: 3000 },
  });
  expect(parseSiteRule("*.EXAMPLE.com")).toMatchObject({ host: "example.com", subdomains: true });
});

test("空行与注释返回 null", () => {
  expect(parseSiteRule("")).toBeNull();
  expect(parseSiteRule("   ")).toBeNull();
  expect(parseSiteRule("# 这是注释")).toBeNull();
});

// ---- 解析：非法规则 ----
test("拒绝非法规则", () => {
  const invalid = [
    "http://example.com", // 协议
    "https://example.com",
    "example.com/admin", // 路径
    "example.com?x=1", // 查询参数
    "example.com#frag", // 片段
    "localhost:99999", // 端口越界
    "localhost:3000-2999", // 区间倒挂
    "localhost:abc", // 非数字端口
    "localhost:", // 空端口
    "*.", // 空通配
    "*example.com", // 非前缀通配
    "-example.com", // 前导中划线
    "example-.com", // 尾随中划线
    "example..com", // 连续点
    "*example.com", // 非前缀通配
    "[::1", // IPv6 缺右括号
    "", // 空（在文本解析中忽略，但单行解析返回 null）
  ];
  for (const input of invalid) {
    const got = parseSiteRule(input);
    if (got === null) continue; // 空行
    expect(got.error, `应拒绝: ${input}`).toBeTruthy();
  }
});

test("端口区间边界 0 与 65535 合法，越界拒绝", () => {
  expect(parseSiteRule("localhost:0")).toMatchObject({ port: { min: 0, max: 0 } });
  expect(parseSiteRule("localhost:65535")).toMatchObject({ port: { min: 65535, max: 65535 } });
  expect(parseSiteRule("localhost:0-65535")).toMatchObject({ port: { min: 0, max: 65535 } });
  expect(parseSiteRule("localhost:65536")).toMatchObject({ error: "port-range" });
  expect(parseSiteRule("localhost:1-65536")).toMatchObject({ error: "port-range" });
});

// ---- 解析：整段文本 ----
test("parseSiteRules：多行解析 + 行号报告", () => {
  const text = [
    "localhost",
    "",
    "# 注释行",
    "*.example.com",
    "bad-rule:99999",
    "example.com:3000-2999",
  ].join("\n");
  const { rules, errors } = parseSiteRules(text);
  expect(rules).toHaveLength(2);
  expect(rules.map((r) => r.host)).toEqual(["localhost", "example.com"]);
  expect(errors).toEqual([
    { line: 5, code: "port-range" },
    { line: 6, code: "port-range" },
  ]);
});

// ---- 匹配：域名 ----
test("精确匹配不含子域名", () => {
  const { rules } = parseSiteRules("example.com");
  expect(siteMatches(rules, "example.com", 80)).toBe(true);
  expect(siteMatches(rules, "www.example.com", 80)).toBe(false);
  expect(siteMatches(rules, "example.org", 80)).toBe(false);
});

test("通配符匹配根域与所有子域", () => {
  const { rules } = parseSiteRules("*.example.com");
  expect(siteMatches(rules, "example.com", 80)).toBe(true);
  expect(siteMatches(rules, "www.example.com", 80)).toBe(true);
  expect(siteMatches(rules, "a.b.example.com", 80)).toBe(true);
  expect(siteMatches(rules, "example.org", 80)).toBe(false);
  expect(siteMatches(rules, "notexample.com", 80)).toBe(false);
});

test("通配符不影响精确规则", () => {
  const { rules } = parseSiteRules(["example.com", "*.other.org"].join("\n"));
  expect(siteMatches(rules, "www.example.com", 80)).toBe(false);
  expect(siteMatches(rules, "other.org", 80)).toBe(true);
});

// ---- 匹配：端口 ----
test("无端口规则匹配任意端口", () => {
  const { rules } = parseSiteRules("localhost");
  expect(siteMatches(rules, "localhost", 3000)).toBe(true);
  expect(siteMatches(rules, "localhost", 80)).toBe(true);
  expect(siteMatches(rules, "localhost", 443)).toBe(true);
});

test("精确端口匹配", () => {
  const { rules } = parseSiteRules("localhost:3000");
  expect(siteMatches(rules, "localhost", 3000)).toBe(true);
  expect(siteMatches(rules, "localhost", 3001)).toBe(false);
  expect(siteMatches(rules, "localhost", 80)).toBe(false);
});

test("端口闭区间匹配", () => {
  const { rules } = parseSiteRules("localhost:3000-3999");
  expect(siteMatches(rules, "localhost", 3000)).toBe(true);
  expect(siteMatches(rules, "localhost", 3500)).toBe(true);
  expect(siteMatches(rules, "localhost", 3999)).toBe(true);
  expect(siteMatches(rules, "localhost", 2999)).toBe(false);
  expect(siteMatches(rules, "localhost", 4000)).toBe(false);
});

test("端口规则不影响域名匹配", () => {
  const { rules } = parseSiteRules("example.com:8080");
  expect(siteMatches(rules, "example.com", 8080)).toBe(true);
  expect(siteMatches(rules, "www.example.com", 8080)).toBe(false);
});

// ---- 匹配：IPv6 / 空 host ----
test("IPv6 与空 host", () => {
  const { rules } = parseSiteRules("[::1]");
  expect(siteMatches(rules, "[::1]", 80)).toBe(true);
  expect(siteMatches(rules, "localhost", 80)).toBe(false);
  expect(siteMatches(rules, "", 80)).toBe(false);
});

// ---- 匹配：空规则集 ----
test("空规则集不拦截任何页面", () => {
  expect(siteMatches([], "localhost", 3000)).toBe(false);
  expect(siteMatches([], "example.com", 80)).toBe(false);
});
