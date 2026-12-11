# DeepPage

> [English README](./README.en.md) · 在浏览网页时与 DeepSeek 对话——总结全文、提炼要点、自由问答。

![DeepPage 内嵌对话面板：选中网页段落追问，思考过程流式展开](./docs/images/panel.png)

## 快速开始

### 1. 安装

目前 DeepPage 以**开发者模式**加载（尚未上架 Chrome Web Store）：

1. 打开 `chrome://extensions`
2. 开启右上角 **开发者模式**
3. 点击 **加载已解压的扩展程序**
4. 选择项目目录

### 2. 登录 DeepSeek 网页版

DeepPage 只使用 DeepSeek 网页版，复用你在 [chat.deepseek.com](https://chat.deepseek.com) 的登录态，**无需 API Key**：

1. 点击扩展栏的 DeepPage 图标 → 右键 → **选项**
2. 在「模型」页的「网页」分组点 **登录**
3. 在弹出的 chat.deepseek.com 窗口完成登录
4. 登录成功后窗口自动关闭，选项页状态变为 **已登录**

> 未登录或登录失效时，打开面板、发送消息都会自动弹出登录小窗；重新登录成功后窗口自动关闭，刚才没发出去的那条消息会自动重发一次。

![DeepPage 选项页：网页版登录、深度思考与请求参数](./docs/images/options.png)

### 3. 开始使用

- 打开任意网页，点击右下角 **DeepSeek 图标** 展开对话面板
- 点击快捷按钮：**总结全文** / **提炼要点** / **翻译**
- 或在输入框中自由提问
- 选中网页段落，自动弹出 **💬 对此段提问** 按钮，快速追问

---

### 4. 读 PDF

以 `.pdf` 结尾的链接会被自动接管到内置阅读页（pdf.js 渲染，文字可选中），右下角按钮可直接总结全文或选中追问；工具栏可翻页、缩放，「用 Chrome 原生打开」退回原生阅读器，选项页「站点访问」可关闭接管。扫描版（图片型）PDF 暂不支持文字提取。

![DeepPage PDF 阅读页：论文渲染 + 右下角对话入口](./docs/images/pdf.png)

## 功能

- **内嵌对话面板** — 点击右下角按钮，在当前页面直接展开聊天气泡；支持**全屏模式**（header 按钮 / Esc 切换，铺满视口留 24px 边距），适合深入长对话
- **一键快捷操作** — 可自定义的快捷按钮，默认支持总结全文、提炼要点、翻译；选项页支持**拖拽排序**调整按钮顺序
- **全文理解** — 自动提取页面正文作为对话上下文
- **对话记忆** — 同一页面保持完整聊天历史，关闭面板不丢失
- **聊天历史** — 自动保存所有对话记录，历史列表随时回顾/切换/删除/重命名，支持关键词搜索（匹配标题或消息内容）；首轮回复后自动生成 AI 标题
- **页面上下文保存** — 对话附带页面内容，重启面板上下文不丢
- **复制回复** — AI 回复气泡 hover 显示复制按钮，一键复制到剪贴板
- **流式输出** — AI 回复逐 token 实时显示，打字机效果无需等待完整响应
- **流式渲染优化** — rAF 帧合并 + 长文本降频，超长回复依然流畅不卡顿
- **选中文本提问** — 选中页面段落自动弹出浮动按钮，以网页内容为背景结合 AI 知识解释选中内容
- **对话上下文裁剪** — 自动裁剪最早的消息轮次（默认 20 轮，最高 100 轮），避免超出上下文限制，选项页可调整
- **页面内容截断可配置** — 发送给 AI 的页面正文最大字符数可调（默认 15000，最高 50000），长页面不再一刀切
- **一键清除上下文** — 面板标题栏清除按钮，保留最新消息，清空历史轻松重置对话
- **对话导出** — 导出按钮支持复制 Markdown / 复制纯文本 / 下载 .md 文件 / 下载 PDF（气泡截图式 A4，中文友好）/ 下载 Word 文档（标准 .docx，代码块等宽样式），含页面标题和 URL；纯文本导出自动剥离 Markdown 语法
- **操作反馈 Toast** — 导出 PDF/Word 成功与失败、复制成功、清除上下文、设置保存均有即时 Toast 提示（SweetAlert2），失败不再静默
- **可拖拽 / 可调整大小** — 面板位置随意拖动，大小自由缩放，初始垂直居中
- **Markdown 渲染** — 对话回复支持标题、列表、表格、代码块、引用、任务列表等完整 GFM（基于 marked）
- **多语言** — 内置 10 种语言（中文/English/日本語/한국어/Español/Français/Deutsch/Русский/Tiếng Việt），面板和选项页均可切换
- **Dark Mode** — 自动适配系统暗色主题，面板和选项页均可手动切换
- **DeepSeek 网页版（唯一通路，免 Key）** — 复用 chat.deepseek.com 的登录态，总结/翻译/问答都直接走网页版额度；没有 API Key、Base URL、模型选择等 API 配置
- **附件上传** — 输入区回形针可一次选择多个图片 / PDF / Office / 文本文件（单文件 ≤20MB、每条消息 ≤5 个），解析后随消息一起发送，带文件 chip 与上传进度
- **深度思考 / 联网搜索** — 面板工具条与设置页共用两个开关：深度思考走模型原生推理通道，联网搜索让 DeepSeek 回答前先联网检索；快捷动作仍可单独强制关闭思考
- **登录小窗** — 未登录或登录失效时自动弹出 chat.deepseek.com 登录小窗，登录成功自动关窗并重发刚才失败的那条消息
- **站点黑名单** — 指定不想使用 DeepPage 的网站（选项页「站点访问」）：支持精确域名 / 通配子域名 / 端口 / 端口区间，`#` 注释；「禁用所有本地地址」一键屏蔽 localhost、127.0.0.1 等本地开发地址；保存即时生效

---

## 隐私说明

- 插件仅读取当前网页的文本内容（不包含图片、样式、脚本）
- 网页内容只发往 chat.deepseek.com，并复用你自己的登录态；没有自建中转，也不涉及第三方 API Key
- 除 DeepSeek 外不向其他第三方发送数据

## Architecture

```
┌──────────────────────┐   chrome.runtime   ┌──────────────────────┐
│  Content Script      │ ──────────────────→│  Service Worker      │
│  (Inline Chat UI)    │                    │  (Transport)         │
│  Extract Content     │ ←──────────────────│  Stream Response     │
│  User Interaction    │                    │                      │
└──────────────────────┘                    └──────────┬───────────┘
                                                       │ port
                                             ┌─────────▼─────────┐
                                             │  Hidden tab       │
                                             │  chat.deepseek.com│
                                             │  (your login)     │
                                             └───────────────────┘
```

- 请求在隐藏标签页的 chat.deepseek.com 页面上下文发出，复用浏览器里已有的登录态（cookie 只在该页面可用）
- 无需 API Key、Base URL 或模型名；可用的模型与能力随网页版更新
- 不接触账号密码，只复用登录态

## 开发

纯原生 Chrome Extension（Manifest V3），无构建步骤。

```bash
git clone https://github.com/daxmate/deeppage.git
```

在 `chrome://extensions` → 加载已解压的扩展程序 → 选择项目目录。

### 运行测试

项目内置 Playwright 端到端测试框架（mock 服务器模拟 OpenAI 兼容 API，无需真实 Key）：

```bash
npm install
npm test        # 自动运行 i18n 校验 + 40 个 E2E 用例
```

> 完整开发指南（添加 API 提供商 / 写测试 / i18n）见 [docs/DEVELOPMENT.md](./docs/DEVELOPMENT.md)

### 项目结构

```
├── background/             # Service Worker（API 调用）
│   └── background.js
├── content/                # 内容脚本（注入网页的面板 UI）
│   ├── content.js          # 入口（启动面板）
│   ├── sidebar.js          # 面板 UI + 拖拽 + 选中按钮
│   ├── chat.js             # 对话管理 + API 调用 + 导出
│   ├── spa-patch.js        # SPA 导航补丁（主世界，清理选中按钮）
│   └── content.css         # 聊天面板样式（manifest 自动注入）
├── options/                # 设置页面
│   ├── options.html
│   ├── options.css
│   └── options.js
├── js/                     # 共享模块
│   ├── i18n.js             # 多语言加载器（数据在 i18n-data/）
│   ├── utils.js            # 工具函数
│   ├── providers.js        # API 提供商配置（单一数据源，background/options 共享）
│   └── provider-icons.js   # 提供商图标映射
├── lib/                    # 第三方依赖
│   ├── marked.umd.min.js   # Markdown 渲染引擎（marked v15）
│   ├── html2pdf.bundle.min.js  # PDF 导出
│   ├── docx.bundle.min.js   # Word 导出（docx.js，标准 .docx）
│   ├── pdf.min.mjs          # PDF 渲染（PDF.js，Apache-2.0）
│   └── pdf.worker.min.mjs   # PDF.js Worker（同上）
├── i18n-data/              # 翻译数据（标准 messages.json 格式，10 种语言）
│   └── <语言>.json
├── _locales/               # Chrome 标准 i18n 目录（default_locale，供 manifest 国际化）
│   └── zh_CN/messages.json
├── tests/                  # Playwright E2E 测试（40 个用例）
│   ├── mock-server.js      # OpenAI 兼容 mock API
│   └── fixtures.mjs        # 扩展 context / storage / mock 控制 fixture
├── scripts/
│   ├── check-i18n.mjs      # i18n 校验（i18n-data 结构/空值/引用）
│   └── migrate-i18n.mjs    # 旧版 TRANSLATIONS → i18n-data 一次性迁移
├── manifest.json           # 扩展配置
├── icons/                  # DeepSeek 图标
└── .github/workflows/      # CI 发布配置（push tag 自动打包发版）
```

### 添加新语言

1. 新建 `i18n-data/<code>.json`，key 集合与现有语言完全一致（可复制 `i18n-data/zh_CN.json` 后逐个翻译）
2. 在 `js/i18n.js` 的 `LANGUAGES` 数组添加语言显示名（语言选择器用）
3. 如需浏览器自动检测，更新 `detectLanguage()`

修改后运行 `npm run check:i18n` 校验 10 个语言文件 key 集合一致（`npm test` 也会自动执行）。

## 贡献

欢迎提交 Issue 或 Pull Request！参与前请先了解以下约定：

- **先对齐思路再动手**：较大的改动先说明方案再写代码
- **不造轮子**：通用需求优先用成熟方案（如 marked 做 markdown）
- **测试覆盖**：新功能/修复尽量补 E2E 用例，改菜单类多分支功能时每个分支都要覆盖
- **发版必更日志**：CHANGELOG.md + GitHub Release notes 双语
- **i18n**：新增 UI 文案必须补全 10 种语言，跑 `npm run check:i18n`

> 完整开发指南（添加 API 提供商 / 写测试 / i18n）见 [docs/DEVELOPMENT.md](./docs/DEVELOPMENT.md)

## Made by

这个扩展最初是写给自己的 —— 浏览网页时想随时和 DeepSeek 聊几句，于是就有了它。

由 [daxmate](https://github.com/daxmate) 维护，如果觉得好用，欢迎 [Star](https://github.com/daxmate/deeppage)，或在 [Issues](https://github.com/daxmate/deeppage/issues) 里聊聊你的想法。

## License

MIT

第三方依赖遵循各自许可：marked（MIT）、html2pdf.js（MIT）、docx（MIT）、SweetAlert2（MIT）、**PDF.js（Apache-2.0，见 `lib/pdfjs.LICENSE.txt`）**。
