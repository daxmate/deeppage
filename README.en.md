# DeepPage

Chat with DeepSeek while browsing — summarize, outline, translate, and ask questions.

> [中文版](./README.md)

![DeepPage inline chat panel: select text and ask, reasoning streams in](./docs/images/panel.png)

## Usage

1. Install the extension and visit any web page
2. Click the DeepSeek icon at the bottom-right to open the chat panel
3. On first use, configure your API Key:
   - Right-click the extension icon → **Options**
   - Enter your [DeepSeek API Key](https://platform.deepseek.com/api_keys)
   - Click **Save**
4. Use the quick action buttons or type your own questions

> **Keyless mode**: switch **API Provider** to **DeepSeek Web** in Options, log in to [chat.deepseek.com](https://chat.deepseek.com) in the browser, then click **Check login**. Summaries, translations and Q&A then reuse that session — no API Key required.

![DeepPage options page: web login, deep thinking and request parameters](./docs/images/options.png)

### PDF reading

Links ending in `.pdf` are taken over into the built-in reader (pdf.js, selectable text). The floating button works as usual — summarize the paper or ask about a selection. The toolbar handles paging/zoom; "Open in Chrome" falls back to the native viewer, and the takeover can be turned off in Options → Site access. Scanned (image-only) PDFs are not text-extracted yet.

![DeepPage PDF reader: paper rendering with the chat entry point](./docs/images/pdf.png)

## Features

- **Inline Chat Panel** — Click the floating button to open a chat bubble on any page; **fullscreen mode** (header button / Esc toggle, fills viewport with 24px margin) for deeper long conversations
- **Provider Status Indicator** — The floating button icon switches to the current AI provider's logo; hover to see the full "provider · model", refreshed live when settings change
- **Quick Actions** — Customizable buttons for summarize, outline, translate, or anything you define; reorder buttons by drag-and-drop in the options page
- **Full Page Context** — Automatically extracts page content as conversation context
- **Conversation Memory** — Chat history persists per page, survives panel close
- **Chat History** — Auto-saved conversations, browse/switch/delete/rename from history list, with keyword search (matches titles or message content); auto-generates an AI title after the first reply
- **Page Context Persistence** — Saved with conversations, survives panel reloads
- **Copy Replies** — Hover AI messages → copy button, one-click clipboard copy
- **Streaming Output** — Real-time token-by-token rendering, typewriter effect without waiting for full response; can be disabled in options for APIs that only support non-streaming responses
- **Optimized Streaming Rendering** — rAF frame batching + long-text decimation keeps very long replies smooth
- **Selection Query** — Select text on any page to reveal a floating button; uses page context + AI knowledge to explain the selection
- **Conversation Trimming** — Auto-trims oldest message rounds (default 20) to avoid token limits; configurable via options
- **Configurable Page Context Limit** — Max characters of page text sent to the AI is adjustable (default 15000, range 2000-50000); long pages no longer get a one-size-fits-all cut
- **Clear Context** — One-click button in the panel header to reset conversation while keeping the latest message
- **Export Conversation** — Export button: copy Markdown, copy plain text (markdown syntax auto-stripped), download .md, download PDF (bubble-style A4, CJK-friendly), or download Word document (standard .docx, monospace code blocks), with page title and URL
- **Draggable / Resizable** — Panel position and size are freely adjustable; initial vertical centering
- **Markdown Rendering** — Full GFM support via marked (headings, lists, tables, code blocks, blockquotes, task lists)
- **Multi-language** — 10 languages with on-the-fly switching via panel or options
- **Dark Mode** — Auto-adapts to system theme; manual toggle from panel or options
- **Multi-API** — OpenAI-compatible (DeepSeek, Ollama, Groq, etc.) and Anthropic native format
- **DeepSeek Web (no API key)** — Reuses your chat.deepseek.com login session for summaries, translations and Q&A without an API Key
- **Custom Base URL** — Point to any server for self-hosted or third-party backends (all built-in provider domains are pre-authorized; self-hosted servers must allow cross-origin requests)
- **Site Blacklist** — Exclude sites where DeepPage should not appear (Options → Site Access): exact domains, `*.` wildcard subdomains, `:port` and port ranges, `#` comments; one-click "Block all local addresses" for localhost / 127.0.0.1 / etc.; changes apply instantly to open pages

## Privacy

- The extension only reads text content from the current page (no images, styles, or scripts)
- Page content is sent only to your chosen AI provider's API, never to any third party
- You use your own API Key — data never passes through any intermediary

## Architecture

```
┌──────────────────────┐   chrome.runtime   ┌──────────────────────┐
│  Content Script      │ ──────────────────→│  Service Worker      │
│  (Inline Chat UI)    │                    │  (API Calls)         │
│  Extract Content     │ ←──────────────────│  Fetch Response      │
│  User Interaction    │                    │  api.deepseek.com    │
└──────────────────────┘                    └──────────┬───────────┘
                                                       │
                                                POST /v1/chat/completions
                                                       │
                                                ┌──────▼──────┐
                                                │  DeepSeek   │
                                                │  Official   │
                                                │  API        │
                                                └─────────────┘
```

- Direct DeepSeek API calls (OpenAI-compatible interface)
- Supports `deepseek-v4-flash` and other DeepSeek models (model name customizable in options)
- No hidden tabs, no PoW anti-scraping

## Development

Pure Chrome Extension (Manifest V3) — no build step required.

```bash
git clone https://github.com/daxmate/deeppage.git
```

Open `chrome://extensions` → **Load unpacked** → select the project directory.

### Running Tests

The project ships a Playwright E2E test framework (mock server simulating an OpenAI-compatible API — no real key needed):

```bash
npm install
npm test        # runs i18n validation + 39 E2E cases
```

> Full development guide (adding API providers / writing tests / i18n / releasing) → [docs/DEVELOPMENT.md](./docs/DEVELOPMENT.md)

### Project Structure

```
├── background/             # Service worker (API calls)
│   └── background.js
├── content/                # Content scripts (panel UI injected into pages)
│   ├── content.js          # Entry (boots the panel)
│   ├── sidebar.js          # Panel UI + drag + selection button
│   ├── chat.js             # Chat management + API calls + export
│   ├── spa-patch.js        # SPA navigation patch (main world, cleans up selection button)
│   └── content.css         # Chat panel styles (injected via manifest)
├── options/                # Options page
│   ├── options.html
│   ├── options.css
│   └── options.js
├── js/                     # Shared modules
│   ├── i18n.js             # Translation loader (data in i18n-data/)
│   ├── utils.js            # Utility functions
│   ├── providers.js        # API provider config (single source of truth, shared by background/options)
│   └── provider-icons.js   # Provider icon map (floating button status indicator)
├── lib/                    # Third-party deps
│   ├── marked.umd.min.js   # Markdown renderer (marked v15)
│   ├── html2pdf.bundle.min.js  # PDF export
│   ├── docx.bundle.min.js   # Word export (docx.js, standard .docx)
│   ├── pdf.min.mjs          # PDF rendering (PDF.js, Apache-2.0)
│   └── pdf.worker.min.mjs   # PDF.js worker (same)
├── i18n-data/              # Translation data (standard messages.json format, 10 languages)
│   └── <lang>.json
├── _locales/               # Standard Chrome i18n dir (default_locale, used for manifest localization)
│   └── zh_CN/messages.json
├── tests/                  # Playwright E2E tests (40 cases)
│   ├── mock-server.js      # OpenAI-compatible mock API
│   └── fixtures.mjs        # Extension context / storage / mock control fixtures
├── scripts/
│   ├── check-i18n.mjs      # i18n validation (i18n-data structure/emptiness/references)
│   └── migrate-i18n.mjs    # One-time TRANSLATIONS → i18n-data migration
├── manifest.json           # Extension manifest
├── icons/                  # DeepSeek icons
└── .github/workflows/      # CI release config (auto-release on tag push)
```

### Adding a Language

1. Create `i18n-data/<code>.json` with the same key set as existing languages (copy `i18n-data/zh_CN.json` and translate)
2. Add the language display name to the `LANGUAGES` array in `js/i18n.js` (used by the language selector)
3. Update `detectLanguage()` in `js/i18n.js` if auto-detection is needed

After changes, run `npm run check:i18n` to validate key-set consistency across the 10 language files (also runs automatically with `npm test`).

## Contributing

Issues and Pull Requests are welcome! Please keep these conventions in mind:

- **Align before coding**: for larger changes, explain your approach before writing code
- **Don't reinvent the wheel**: prefer proven solutions for common needs (e.g. marked for markdown)
- **Test coverage**: add E2E tests for new features/fixes; cover every branch of menu-style multi-option features
- **Changelog on every release**: CHANGELOG.md + bilingual GitHub Release notes
- **i18n**: new UI strings must cover all 10 languages; run `npm run check:i18n`

> Full development guide (adding API providers / writing tests / i18n) → [docs/DEVELOPMENT.md](./docs/DEVELOPMENT.md)

## Made by

This extension started as a tool for myself — a way to chat with DeepSeek while browsing.

Maintained by [daxmate](https://github.com/daxmate). If you find it useful, consider giving it a [star](https://github.com/daxmate/deeppage) or sharing your thoughts in [Issues](https://github.com/daxmate/deeppage/issues).

## License

MIT

Third-party dependencies keep their own licenses: marked (MIT), html2pdf.js (MIT), docx (MIT), SweetAlert2 (MIT), **PDF.js (Apache-2.0, see `lib/pdfjs.LICENSE.txt`)**.
