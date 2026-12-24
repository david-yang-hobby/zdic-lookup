# Zdic Lookup

Zdic Lookup brings the Chinese dictionary [Zdic](https://www.zdic.net/) into an Obsidian sidebar. Search characters, words, and idioms; read definitions and citations; hear pronunciations; and play stroke-order animations. Selecting Chinese text in a note can trigger a lookup automatically.

This is an independent Obsidian port of the `dsh-zdic` panel. It is not affiliated with or endorsed by Zdic.

## Features

- **Right-sidebar panel**: open it from the ribbon book icon or the **Open Zdic Lookup** command. It does not open or make network requests on startup.
- **Manual lookup**: type a character, word, or idiom and press Enter.
- **Select-to-look-up**: select 1–8 Han characters in a note or page with the left mouse button; 180 ms after release, the sidebar opens and shows the entry. Moving the selection with `Shift + Arrow` and then releasing `Shift` also triggers a lookup.
  - Only Han characters are accepted, including CJK Extension A, compatibility ideographs, `々`, and `〇`. Latin text, digits, long sentences, and empty selections are ignored.
  - Selections inside inputs, editable areas, or the panel itself do not trigger a lookup.
  - Opening or revealing the panel does not steal focus or the selection from the editor.
  - The **Automatically look up selected text** switch at the top of the panel disables this behavior. Its state is persisted in `localStorage`.
- **Font size**: the `A−` and `A+` buttons in the top-right change the text size by 1 px per click (range 11–20 px). Clicking the number between them follows Obsidian's body font size again. A custom value is persisted.
- **Pronunciation**: the speaker button after each pinyin or zhuyin reading plays the corresponding Zdic audio. Polyphonic characters list every reading with its own speaker; a word's syllables play in sequence.
- **Stroke order**: single characters with a stroke-order GIF show a round button at the top-left. Clicking it plays the animation, returns to the text when done, and restarts on another click. The duration is calculated from the GIF frame delays; if the GIF is unavailable, the text stays visible.
- **All dictionary sections**: basic definitions, detailed explanations, Kangxi dictionary, Shuowen Jiezi, phonology and dialects, synonyms and antonyms, translations, and the other sections from the original panel. Their default collapsed state is preserved.
- **Light and dark themes**: the panel lives in a Shadow DOM with isolated styles and follows Obsidian's `theme-dark` class with the original dark palette.
- **Cache**: query results are cached in memory for 6 hours, with at most 200 entries, for the current Obsidian session. The cache is cleared when Obsidian exits.

## Installation

The built plugin needs `main.js`, `manifest.json`, and `styles.css`. Keeping `versions.json`, `icon.svg`, and `LICENSE` is recommended.

1. Place `main.js`, `manifest.json`, and `styles.css` in `<vault>/.obsidian/plugins/zdic-lookup/`.
2. In Obsidian, open **Settings → Community plugins**, turn off Restricted mode if it is on, and enable **Zdic Lookup**.
3. Click the book icon in the ribbon, or run **Open Zdic Lookup** from the command palette.

Release files are also available from [GitHub Releases](https://github.com/david-yang-hobby/zdic-lookup/releases).

## Relationship to the original plugin

| Original `dsh-zdic` | Obsidian plugin |
| --- | --- |
| DSH welcome card / right-sidebar tab | Ribbon icon + command → right-sidebar `ItemView` (`zdic-view`) |
| Node host `/dsh-zdic/lookup` fetch and parse | Original parser in `src/service.js` + `src/transport.js` using `requestUrl` (no CORS, 15-second timeout) |
| Node host `/dsh-zdic/asset` asset proxy | `src/assets.js` fetches bytes with `requestUrl` and returns a blob URL (still limited to `img.zdic.net`, with Zdic Referer) |
| React panel, styles, and switches in `lib/client.js` | Original UI in `src/ui.js` and `src/ui.css`, bundled in `main.js` and mounted in a Shadow DOM |
| Host page-selection listener | The same `mouseup` / `keyup(shiftKey)` listeners and 180 ms debounce in `src/plugin.js` |

Deliberately unchanged: selection rules and exclusions, `lastWord` deduplication, resetting on empty selection, default labels, font-size range, audio and stroke-order timing, error messages, the 24-character lookup limit (automatic selection still takes only 1–8 characters), parsed HTML results, interface palette, and the `localStorage` keys `dsh-zdic:select-on-click` and `dsh-zdic:font-size`. The parser fixtures come from the original project.

Obsidian-specific adapters are required because DSH's local HTTP routes do not exist there: networking uses Obsidian `requestUrl`, audio/GIF data uses blob URLs, the entry point is a right-sidebar view, and the theme selector maps DSH's `body[data-ds-dark-theme]` to Obsidian's `theme-dark`.

## Development

Requires Node.js 20+ (tested on Node 22).

```powershell
# In the repository directory
npm install --ignore-scripts --no-audit --no-fund
npm run build        # scripts/build.mjs: native esbuild CLI → main.js
npm run check        # verify main.js matches src + run tests
npm run lint         # official Obsidian ESLint rules
npm run smoke        # optional: real Zdic lookup, audio, GIF, and cache check
```

`npm run build` invokes esbuild's native executable (`node_modules/@esbuild/<platform>/esbuild[.exe]`); it needs no external service. `main.js` is generated from `src/`; do not edit it directly.

`npm run smoke` uses Node's `fetch` to emulate the shape returned by Obsidian `requestUrl`. It runs live lookups for 「汉」 and 「成语」, so it needs network access and may fail if Zdic changes its site. The regular `npm run check` is offline.

### Automated tests

`npm test` contains 26 offline checks:

- **Parser regressions**: compare each field against the original `dsh-zdic/test/fixtures.json` outputs for the stored 汉 and 成语 pages.
- **Lookup, cache, and error messages**: stubbed networking verifies URLs, request headers, the 15-second timeout, the 350 ms GIF duration, 6-hour cache hits, and 404/HTTP errors.
- **Asset layer**: host allow-list, Referer, MIME completion, cache deduplication, not caching failures, invalidating in-flight requests when clearing the cache, and blob release.
- **Full plugin under jsdom**: loads the bundled `main.js` and verifies ribbon activation, the right sidebar, Shadow DOM and theme switching, font size, manual lookups, stroke-order playback and fallback, audio playback, automatic left-click and Shift-key selection lookup, exclusion of editable areas and duplicate selections, switch persistence, error state, and cleanup on unload.

Network and `Audio` are in-memory stubs in the tests. They cannot replace manual acceptance testing in a real Obsidian window.

## Data source and license

Dictionary content, audio, and stroke images come from [Zdic](https://www.zdic.net/) and are requested only when a lookup needs them. The plugin does not embed pages or execute remote scripts; definitions are rendered as plain text. Requests go only to `www.zdic.net` and `img.zdic.net`.

This is an independent project with no affiliation with or endorsement by Zdic, and it does not use Zdic's official logo. The directory name is **Zdic Lookup**; the panel keeps the original Chinese title 「汉典查字」.

MIT, see [LICENSE](LICENSE). The original `dsh-zdic` MIT copyright notice is preserved.

---

# Zdic Lookup · 汉典查字（中文说明）

把 DeepSeek Harness 中的 `dsh-zdic` 汉典面板搬进 Obsidian：右侧边栏查字、查词，读拼音/注音、看释义与书证，左键划词自动查询，单字可播放笔顺，点小喇叭听真人读音。本插件是独立作品，与汉典网站没有隶属或背书关系。

- **查词**：输入一个字、词或成语后回车；也可以左键划选 1–8 个汉字（松开 180ms 后）或按住 Shift 调整选区后松开来自动查询。输入框、可编辑区和面板内的选区不会触发；右上开关可关闭并记住选择。
- **字号**：`A−` / `A+` 每次调 1px（11–20px），点中间数字恢复跟随 Obsidian 外观字号，自定义值会持久化。
- **读音与笔顺**：多音字列出全部读音，各带小喇叭，词语按音节连续播放；有笔顺 GIF 的单字左上角显示圆钮，按帧延时播放，播完退回文字。
- **词典栏目**：基本解释、详细解释、康熙字典、说文解字、音韵方言、近反义词、翻译等，默认折叠状态与原插件一致。
- **主题与缓存**：Shadow DOM 隔离样式，随 Obsidian `theme-dark` 切换原深色配色；会话内存缓存 6 小时、最多 200 条。

## 安装

将 `main.js`、`manifest.json`、`styles.css` 放入 `<vault>/.obsidian/plugins/zdic-lookup/`，然后在 Obsidian 的「设置 → 第三方插件」中启用 **Zdic Lookup**。点击左侧功能区书本图标，或执行「打开汉典查字」命令。发布文件也可从 [GitHub Releases](https://github.com/david-yang-hobby/zdic-lookup/releases) 获取。

## 实现对应与开发

| 原 `dsh-zdic` | Obsidian 插件 |
| --- | --- |
| DSH 的侧栏标签与卡片 | 功能区图标 + 命令 → 右侧边栏 `ItemView`（`zdic-view`） |
| Node 宿主抓取/解析与资源代理 | `src/service.js` 原解析器 + `src/transport.js` 的 `requestUrl`；`src/assets.js` 取回字节并转 blob URL |
| `lib/client.js` 的 React 面板与样式 | `src/ui.js`、`src/ui.css` 打包进 `main.js` 并挂到 Shadow DOM |
| 页面选区监听 | `src/plugin.js` 中相同的监听与 180ms 去抖 |

划词规则、去重、错误文案、字号范围、音频/笔顺时序、查询上限 24 字（划词 1–8 字）、解析结果和界面配色均与原插件一致。Obsidian 端用 `requestUrl`、blob URL、右侧栏 `ItemView` 和 `theme-dark` 映射替换 DSH 的宿主层。

需要 Node.js 20+（在 Node 22 上测试）。`npm run build` 生成 `main.js`，`npm run check` 校验构建并运行 26 项离线自动测试，`npm run lint` 运行官方 Obsidian ESLint，`npm run smoke` 可选地真实访问汉典验证解析、音频和笔顺 GIF。测试覆盖解析器回归、查询/缓存/错误、资源白名单与 blob 释放，以及在 jsdom 中加载打包插件验证功能区、Shadow DOM、主题、字号、查词、笔顺、音频、划词自动查询、开关持久化和卸载清理；测试中的网络与 Audio 是内存桩，不能替代真实 Obsidian 窗口中的人工验收。

## 数据来源与许可

词典内容、音频与笔顺图片来自 [汉典](https://www.zdic.net/)，仅在查询时按需请求；不内嵌网页、不执行远端脚本，释义以纯文本渲染。请求只发往 `www.zdic.net` 和 `img.zdic.net`。目录名为 `Zdic Lookup`，面板内保留原中文名「汉典查字」。MIT 许可，见 [LICENSE](LICENSE)；原 `dsh-zdic` 的 MIT 版权声明一并保留。
