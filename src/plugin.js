/* 汉典查字 · Obsidian 插件入口
 * 把原本跑在 DSH 宿主里的 dsh-zdic 面板、划词查询、读音与笔顺动画接到 Obsidian：
 *  - 面板：ItemView 右侧边栏 + Shadow DOM（完全沿用原 UI 与样式）
 *  - 网络：Obsidian requestUrl（绕过渲染进程 CORS）
 *  - 划词：原插件的 1–8 个汉字自动查询，保持编辑区焦点
 */

import { ItemView, Plugin, requestUrl } from "obsidian";
import { setZdicTransport } from "./service.js";
import { clearAssetCache, loadAsset, setAssetTransport } from "./assets.js";
import { createObsidianTransport } from "./transport.js";
import {
  looksLikeWord,
  mountZdic,
  publishWord,
  readSelectedWord,
  readSelectOn,
} from "./ui.js";
import panelStyles from "./ui.css";

export const VIEW_TYPE = "zdic-view";
const RIBBON_ICON = "book-open-text";
const RIBBON_TITLE = "汉典查字";
const SELECT_DEBOUNCE = 180;

export class ZdicView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.unmount = null;
    this.themeObserver = null;
    this.shadow = null;
    this.wrap = null;
  }

  getViewType() {
    return VIEW_TYPE;
  }

  getDisplayText() {
    return "汉典";
  }

  getIcon() {
    return RIBBON_ICON;
  }

  async onOpen() {
    const root = this.contentEl;
    root.empty();

    const host = activeDocument.createElement("div");
    host.className = "zdic-view-host";
    root.appendChild(host);

    // Shadow DOM 让原插件的 .dzd 样式与 Obsidian 主题、其他插件完全隔离。
    const shadow = host.attachShadow({ mode: "open" });
    const style = activeDocument.createElement("style");
    style.textContent = panelStyles;
    shadow.appendChild(style);

    const wrap = activeDocument.createElement("div");
    wrap.className = "zdic-shadow-root";
    shadow.appendChild(wrap);
    this.shadow = shadow;
    this.wrap = wrap;

    const syncTheme = () => {
      wrap.classList.toggle("zdic-theme-dark", activeDocument.body.classList.contains("theme-dark"));
    };
    syncTheme();
    const observer = new MutationObserver(syncTheme);
    observer.observe(activeDocument.body, { attributes: true, attributeFilter: ["class"] });
    this.themeObserver = observer;

    this.unmount = mountZdic(wrap, { loadAsset });
  }

  async onClose() {
    if (this.unmount !== null) {
      try { this.unmount(); } catch (error) { console.error("[汉典查字] 卸载面板失败", error); }
      this.unmount = null;
    }
    if (this.themeObserver !== null) {
      this.themeObserver.disconnect();
      this.themeObserver = null;
    }
    this.shadow = null;
    this.wrap = null;
    this.contentEl.empty();
  }
}

export default class ZdicPlugin extends Plugin {
  async onload() {
    const transport = createObsidianTransport(requestUrl);
    setZdicTransport(transport);
    setAssetTransport(transport);

    this.lastWord = "";
    this.selectTimer = null;
    this.panelQueue = Promise.resolve();

    this.registerView(VIEW_TYPE, (leaf) => new ZdicView(leaf, this));

    this.addRibbonIcon(RIBBON_ICON, RIBBON_TITLE, () => {
      void this.openPanel({ focus: true });
    });

    this.addCommand({
      id: "open-zdic",
      name: "打开汉典查字",
      callback: () => { void this.openPanel({ focus: true }); },
    });

    // 与原插件一致：左键 mouseup、Shift+方向键 keyup 触发；180ms 去抖。
    this.registerDomEvent(activeDocument, "mouseup", (event) => {
      if (event && typeof event.button === "number" && event.button !== 0) return;
      this.scheduleSelection();
    }, true);
    this.registerDomEvent(activeDocument, "keyup", (event) => {
      if (event && event.shiftKey !== true) return;
      this.scheduleSelection();
    }, true);

    this.register(() => {
      if (this.selectTimer !== null) {
        window.clearTimeout(this.selectTimer);
        this.selectTimer = null;
      }
      clearAssetCache();
    });
  }

  scheduleSelection() {
    if (readSelectOn() !== true) return;
    if (this.selectTimer !== null) window.clearTimeout(this.selectTimer);
    this.selectTimer = window.setTimeout(() => {
      this.selectTimer = null;
      this.inspectSelection();
    }, SELECT_DEBOUNCE);
  }

  inspectSelection() {
    const word = readSelectedWord();
    if (word === "") {
      // 选区清掉后再选同一个词，还应能再次触发。
      this.lastWord = "";
      return;
    }
    if (word === this.lastWord) return;
    this.lastWord = word;
    publishWord(word);
    void this.openPanel({ focus: false });
  }

  /**
   * 确保右侧边栏显示汉典，并且是当前标签。
   * focus=true 走官方 revealLeaf（从功能区/命令打开时把焦点交给面板）；
   * focus=false 只展开并选择标签，不调用 containerEl.focus()，以免划词时丢掉编辑区选区与焦点。
   */
  openPanel(options) {
    const focus = !!(options && options.focus);
    this.panelQueue = this.panelQueue
      .catch(() => undefined)
      .then(() => this.revealPanel(focus))
      .catch((error) => {
        console.error("[汉典查字] 打开右侧边栏失败", error);
        return null;
      });
    return this.panelQueue;
  }

  async revealPanel(focus) {
    const workspace = this.app.workspace;
    let leaf = workspace.getLeavesOfType(VIEW_TYPE)[0];
    if (!leaf) {
      leaf = workspace.getRightLeaf(false) || workspace.getRightLeaf(true);
      if (!leaf) throw new Error("右侧边栏不可用");
      // 注意不能传 active:true：setViewState 会调用 setActiveLeaf(..., {focus:true})，划词时会把焦点抢走。
      await leaf.setViewState({ type: VIEW_TYPE });
    }

    if (focus) {
      await workspace.revealLeaf(leaf);
    } else {
      const root = leaf.getRoot();
      if (root && typeof root.expand === "function") root.expand();
      if (leaf.parent && typeof leaf.parent.selectTab === "function") leaf.parent.selectTab(leaf);
      if (typeof leaf.loadIfDeferred === "function") await leaf.loadIfDeferred();
    }
    return leaf;
  }
}

// 便于单元测试复用纯判断；正常加载时 Obsidian 只消费 default export。
export { looksLikeWord };
