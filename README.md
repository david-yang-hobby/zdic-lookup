# Zdic Lookup · 汉典查字

Zdic Lookup brings the Chinese dictionary [Zdic](https://www.zdic.net/) into an Obsidian sidebar. Search characters, words, and idioms; read definitions and citations; hear pronunciations; and play stroke-order animations. Selecting Chinese text in a note can trigger a lookup automatically. This plugin is an independent port of the `dsh-zdic` panel and is not affiliated with or endorsed by Zdic.

把我在 DeepSeek Harness 里做的 `dsh-zdic` 汉典面板原样搬进 Obsidian：右侧边栏查字、查词，读拼音/注音、看释义与书证，左键划词自动查询，单字可播放笔顺，点小喇叭听真人读音。

面板的结构、文案、交互、解析器和配色都来自原插件；只替换了宿主接入层（Obsidian 的侧栏视图、`requestUrl` 与 blob 资源地址）。

## 功能

- **右侧边栏面板**：功能区「汉典查字」按钮，或命令面板里的「打开汉典查字」。默认不主动打开，也不联网。
- **手动查词**：输入一个字、词或成语，回车查询。
- **划词即查**：在笔记/页面正文中左键划选 1–8 个汉字，松开鼠标 180ms 后自动在右侧边栏查询并显示；`Shift + 方向键` 调整选区后松开 `Shift` 也会触发。
  - 只认汉字（含扩展 A、兼容区、々、〇）；英文、数字、长句、空选区不触发。
  - 输入框、可编辑区和面板自身里的选区不触发。
  - 自动打开/切换标签时不会抢走编辑区焦点和选区。
  - 面板顶部「选中字词自动查」开关可关闭，状态写入 `localStorage` 并持久化。
- **字号**：右上角 `A−` / `A+` 每次调 1px（11–20px），点中间数字恢复跟随 Obsidian 外观正文字号；自定义值持久化。
- **读音**：拼音、注音后的小喇叭播放汉典音频；多音字列出全部读音，每个读音各带喇叭；词语按音节连续播放。
- **笔顺**：有笔顺 GIF 的单字左上角显示圆钮，点击后播放，播完自动退回文字，连点从头重播；时长按 GIF 帧延时计算，取不到 GIF 时保持文字。
- **全部栏目**：基本解释、详细解释、康熙字典、说文解字、音韵方言、近反义词、翻译等，折叠状态与原插件一致。
- **深浅主题跟随**：面板放在 Shadow DOM 中隔离样式，并随 Obsidian 的 `theme-dark` 切换原有深色配色。
- **缓存**：与原来一样在本次会话内存中缓存查询结果 6 小时、最多 200 条；退出 Obsidian 后清空。

## 安装

构建后的插件只需要以下文件：`main.js`、`manifest.json`、`styles.css`（`versions.json`、`icon.svg`、`LICENSE` 一并保留更完整）。

1. 在 vault 的 `.obsidian/plugins/zdic-lookup/` 下放入 `main.js`、`manifest.json`、`styles.css`。
2. 打开 Obsidian → 设置 → 第三方插件，关闭「安全模式」（如已开启），启用「Zdic Lookup」。
3. 点击左侧功能区的书本图标，或在命令面板执行「打开汉典查字」。

发布文件也可从 [GitHub Releases](https://github.com/david-yang-hobby/zdic-lookup/releases) 下载。

## 与原插件的对应关系

| 原 `dsh-zdic` | Obsidian 插件 |
| --- | --- |
| DSH 引导页卡片 / 右侧边栏标签 | 功能区图标 + 命令 → 右侧边栏 `ItemView`（`zdic-view`） |
| Node 宿主 `/dsh-zdic/lookup` 抓取与解析 | `src/service.js` 原解析器 + `src/transport.js` 用 `requestUrl` 取页面（无 CORS、15 秒超时） |
| Node 宿主 `/dsh-zdic/asset` 资源代理 | `src/assets.js` 用 `requestUrl` 取字节 → blob URL（仍只放行 `img.zdic.net`，带汉典 Referer） |
| `lib/client.js` 的 React 面板、样式与开关 | `src/ui.js`、`src/ui.css` 原 UI，打包进 `main.js` 并挂到 Shadow DOM |
| 宿主里的页面选区监听 | `src/plugin.js` 中相同的 `mouseup` / `keyup(shiftKey)` 监听与 180ms 去抖 |

与原插件有意保持一致的地方：划词规则与排除规则、`lastWord` 去重、空选区重置、默认文案、字号范围、音频/笔顺时序、错误提示、查询上限 24 字（划词仍只取 1–8 字）、HTML 解析结果、界面配色。`localStorage` 键沿用 `dsh-zdic:select-on-click` 与 `dsh-zdic:font-size`。

Obsidian 端必须存在的适配：没有 DSH 的本地 HTTP 路由，因此网络改走 Obsidian `requestUrl`，音频/GIF 改为 blob URL；入口改为右侧栏视图；主题类名从 DSH 的 `body[data-ds-dark-theme]` 映射为 Obsidian 的 `theme-dark`。

## 开发

需要 Node.js 20+（已在 Node 22 上测试）。

```powershell
# 在 zdic-lookup/ 仓库目录
npm install --ignore-scripts --no-audit --no-fund
npm run build        # scripts/build.mjs：原生 esbuild 命令行 → main.js
npm run check        # 校验 main.js 与 src 一致 + 跑自动测试
npm run lint         # 官方 Obsidian ESLint 规则
npm run smoke        # 可选：真实访问汉典，验证页面解析、笔顺 GIF、读音 MP3 与缓存
```

`npm run build` 调用 esbuild 的原生可执行文件（`node_modules/@esbuild/<platform>/esbuild[.exe]`）；不需要外部服务。`main.js` 由 `src/` 生成，不要直接改。

`npm run smoke` 用 Node 的 `fetch` 模拟 Obsidian `requestUrl` 的返回形状，以「汉」「成语」为例跑一遍当前真实的汉典服务；它需要联网，汉典改版时可能失败，用于快速确认数据源仍然可用。日常 `npm run check` 不依赖网络。

### 自动测试

`npm test` 共 26 项，全部离线：

- **解析器回归**：用原先抓取的汉、成语页面，对 `dsh-zdic/test/fixtures.json` 的输出逐字段比对。
- **查词/缓存/错误文案**：用桩网络验证 URL、请求头、15 秒超时、GIF 时长 350ms、6 小时缓存命中、404/HTTP 错误。
- **资源层**：域名白名单、Referer、MIME 补全、缓存去重、失败不缓存、清缓存使在途请求失效、blob 释放。
- **完整插件（jsdom 模拟 Obsidian）**：加载打包后的 `main.js`，验证功能区打开右侧栏、Shadow DOM 与主题切换、字号、手动查词、笔顺播放与到时回退、音频播放、左键划词自动查询、Shift 键划词、可编辑区/重复选区排除、开关持久化、错误状态、卸载清理。

测试中的网络和 `Audio` 是内存桩，不访问 zdic.net，也不能替代在真实 Obsidian 窗口中的人工验收。

## 数据来源与许可

词典内容与音频、笔顺图片来自 [汉典 zdic.net](https://www.zdic.net/)；只在查询时按需请求，不内嵌网页、不执行远端脚本，释义以纯文本渲染。网络请求仅发往 `www.zdic.net` 与 `img.zdic.net`。

本插件为独立作品，与汉典网站没有隶属或背书关系，也未使用汉典的官方标识。目录中使用的名称是 `Zdic Lookup`（Obsidian 社区目录要求显示名尽量使用英文字符）；面板内保留原插件的中文名称「汉典查字」。

MIT，见 [LICENSE](LICENSE)。原 `dsh-zdic` 的 MIT 版权声明一并保留。
