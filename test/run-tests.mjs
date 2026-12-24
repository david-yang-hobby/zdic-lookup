/* 汉典查字 · 自动回归测试
 * 运行：npm test（需先 npm run build；npm run check 会先构建再跑本文件）
 * 不访问网络：解析样本来自 dsh-zdic 已抓取的页面，网络/资源用内存桩代替。
 */
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import Module from "node:module";
import { JSDOM } from "jsdom";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (relative) => readFileSync(path.join(root, relative), "utf8");
const readJson = (relative) => JSON.parse(read(relative));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(check, label, timeout = 3000) {
  const start = Date.now();
  let lastError = null;
  for (;;) {
    try {
      const value = check();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    if (Date.now() - start > timeout) {
      throw new Error(`等待超时：${label}${lastError ? `（${lastError.message}）` : ""}`);
    }
    await sleep(20);
  }
}

function sourceModule(relative) {
  const code = read(relative);
  return import("data:text/javascript;base64," + Buffer.from(code, "utf8").toString("base64"));
}

function bytesOf(text) {
  const bytes = new TextEncoder().encode(text);
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
}

function makeGif(milliseconds) {
  const delay = Math.round(milliseconds / 10);
  return new Uint8Array([
    0x47, 0x49, 0x46, 0x38, 0x39, 0x61, // GIF89a
    1, 0, 1, 0, 0, 0, 0, // logical screen descriptor（无全局色表）
    0x21, 0xf9, 0x04, 0x00, delay & 0xff, (delay >> 8) & 0xff, 0x00, 0x00, // 一帧的延时
    0x3b,
  ]);
}

const cases = [];
function test(name, fn) {
  cases.push({ name, fn });
}

/* ------------------------------------------------------------------ */
/* 打包清单与产物                                                       */
/* ------------------------------------------------------------------ */

test("清单、版本、必需文件齐全", () => {
  const manifest = readJson("manifest.json");
  const pkg = readJson("package.json");
  const versions = readJson("versions.json");
  assert.equal(manifest.id, "zdic-lookup");
  assert.equal(manifest.name, "Zdic Lookup");
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
  assert.equal(manifest.version, pkg.version);
  assert.equal(versions[manifest.version], manifest.minAppVersion);
  assert.equal(manifest.isDesktopOnly, true);
  assert.ok(manifest.description.length > 10);
  for (const file of ["main.js", "manifest.json", "styles.css", "versions.json", "README.md", "LICENSE", "icon.svg"]) {
    assert.ok(existsSync(path.join(root, file)), `缺少 ${file}`);
  }
  assert.match(read("icon.svg"), /<svg[\s>]/);
  assert.match(read("LICENSE"), /MIT License/);
});

test("打包产物是只依赖 obsidian 的 CJS 单文件，并内嵌原面板样式", () => {
  const bundle = read("main.js");
  assert.ok(bundle.length > 100000, "main.js 过小，可能未打入 React 与样式");
  const required = new Set();
  const re = /require\(["']([^"']+)["']\)/g;
  let match;
  while ((match = re.exec(bundle)) !== null) required.add(match[1]);
  assert.deepEqual([...required], ["obsidian"]);
  assert.ok(bundle.includes("--dzd-paper"));
  assert.ok(bundle.includes(".dzd-search"));
  assert.ok(bundle.includes("汉典查字"));
  const rootStyle = read("styles.css");
  assert.ok(rootStyle.includes('data-type="zdic-view"'));
  assert.ok(rootStyle.includes(".zdic-view-host"));
});

/* ------------------------------------------------------------------ */
/* 解析、查词、GIF 时长                                                 */
/* ------------------------------------------------------------------ */

const service = await sourceModule("src/service.js");
const assets = await sourceModule("src/assets.js");
// 传输层按 Obsidian 要求使用 window 定时器；jsdom 稍后才接管 window，先给 Node 测试桩。
Object.defineProperty(globalThis, "window", {
  value: { setTimeout, clearTimeout },
  configurable: true,
  writable: true,
});
const { createObsidianTransport } = await sourceModule("src/transport.js");
const hanHtml = read("test/fixtures/zdic-han.html");
const idiomHtml = read("test/fixtures/zdic-idiom.html");
const parsed = readJson("test/fixtures/parsed.json");
const gifBytes = makeGif(350);

function withoutRuntime(payload) {
  const copy = { ...payload };
  delete copy.cached;
  delete copy.strokeDuration;
  return copy;
}

test("解析器：单字「汉」与原插件输出逐字段一致", () => {
  const actual = service.parseZdicPage("汉", hanHtml);
  const expected = { ...parsed.han };
  delete expected.cached;
  delete expected.strokeDuration;
  assert.equal(actual.ok, true);
  assert.deepEqual(withoutRuntime(actual), expected);
});

test("解析器：词语「成语」与原插件输出逐字段一致", () => {
  const actual = service.parseZdicPage("成语", idiomHtml);
  const expected = { ...parsed.idiom };
  delete expected.cached;
  delete expected.strokeDuration;
  assert.equal(actual.ok, true);
  assert.deepEqual(withoutRuntime(actual), expected);
});

test("gifDuration：按帧延时累加，坏数据返回 0", () => {
  assert.equal(service.gifDuration(makeGif(4440)), 4440);
  assert.equal(service.gifDuration(makeGif(1560)), 1560);
  assert.equal(service.gifDuration(makeGif(350)), 350);
  assert.equal(service.gifDuration(new Uint8Array()), 0);
  assert.equal(service.gifDuration(new TextEncoder().encode("not a gif at all")), 0);
});

test("lookupWord：空输入与超过 24 个字在请求前就被拒绝（8 字限制只用于划词）", async () => {
  service.setZdicTransport(async () => { throw new Error("不应发请求"); });
  assert.deepEqual(await service.lookupWord(""), { ok: false, error: "请给出要查的字或词" });
  assert.deepEqual(await service.lookupWord("   "), { ok: false, error: "请给出要查的字或词" });
  assert.deepEqual(await service.lookupWord("汉".repeat(25)), { ok: false, error: "最多查询 24 个字" });
});

test("lookupWord：走注入的网络层、解析、量 GIF 并缓存 6h 命中", async () => {
  const calls = [];
  service.setZdicTransport(async (url, options) => {
    calls.push({ url, options });
    if (url.includes("/hans/")) return { status: 200, headers: {}, arrayBuffer: bytesOf(hanHtml) };
    return { status: 200, headers: {}, arrayBuffer: makeGif(350).buffer.slice(0) };
  });
  const first = await service.lookupWord("汉");
  assert.equal(first.ok, true);
  assert.equal(first.cached, false);
  assert.equal(first.strokeDuration, 350);
  assert.equal(first.headword, "汉");
  assert.equal(calls.length, 2, "一次页面请求 + 一次 GIF 时长请求");
  assert.equal(calls[0].url, "https://www.zdic.net/hans/%E6%B1%89");
  assert.equal(calls[0].options.timeout, 15000);
  assert.match(calls[0].options.headers["user-agent"], /Mozilla\/5\.0/);
  assert.match(calls[0].options.headers.accept, /text\/html/);
  assert.equal(calls[1].url, "https://img.zdic.net/kai/jbh/6C49.gif");
  assert.equal(calls[1].options.headers.referer, "https://www.zdic.net/");
  const second = await service.lookupWord("汉");
  assert.equal(second.cached, true);
  assert.equal(second.strokeDuration, 350);
  assert.equal(calls.length, 2, "缓存命中后不应再次请求");
});

test("lookupWord：404、HTTP 错误、超时和网络失败文案保持原样", async () => {
  service.setZdicTransport(async () => ({ status: 404, headers: {}, arrayBuffer: new ArrayBuffer(0) }));
  assert.deepEqual(await service.lookupWord("龘"), { ok: false, error: "汉典未收录「龘」" });
  service.setZdicTransport(async () => ({ status: 500, headers: {}, arrayBuffer: new ArrayBuffer(0) }));
  assert.deepEqual(await service.lookupWord("龘"), { ok: false, error: "汉典返回 HTTP 500" });
  service.setZdicTransport(async () => {
    const error = new Error("timed out");
    error.name = "AbortError";
    throw error;
  });
  assert.deepEqual(await service.lookupWord("龘"), { ok: false, error: "访问汉典超时（15 秒）" });
  service.setZdicTransport(async () => { throw new Error("socket closed"); });
  assert.deepEqual(await service.lookupWord("龘"), { ok: false, error: "访问汉典失败：socket closed" });
});

/* ------------------------------------------------------------------ */
/* Obsidian requestUrl 适配层                                           */
/* ------------------------------------------------------------------ */

test("createObsidianTransport：规范参数、拆出 arrayBuffer、不抛 HTTP 错误", async () => {
  const seen = [];
  const transport = createObsidianTransport(async (options) => {
    seen.push(options);
    return { status: 200, headers: { "content-type": "text/plain" }, arrayBuffer: new ArrayBuffer(3) };
  });
  const response = await transport("https://example.test/x", {
    method: "POST",
    headers: { a: "b" },
    timeout: 100,
  });
  assert.equal(response.status, 200);
  assert.equal(response.arrayBuffer.byteLength, 3);
  assert.equal(response.headers["content-type"], "text/plain");
  assert.equal(seen[0].url, "https://example.test/x");
  assert.equal(seen[0].method, "POST");
  assert.deepEqual(seen[0].headers, { a: "b" });
  assert.equal(seen[0].throw, false);
  assert.equal(typeof seen[0].signal, "undefined");
});

test("createObsidianTransport：用 AbortError 模拟 15 秒超时，并可传播网络错误", async () => {
  assert.throws(() => createObsidianTransport(null), /缺少 Obsidian requestUrl/);
  const transport = createObsidianTransport(() => new Promise(() => {}));
  const started = Date.now();
  await assert.rejects(transport("https://example.test/slow", { timeout: 30 }), (error) => {
    assert.equal(error.name, "AbortError");
    assert.equal(error.message, "汉典请求超时");
    return true;
  });
  assert.ok(Date.now() - started < 1000);
  const offline = createObsidianTransport(async () => { throw new Error("offline"); });
  await assert.rejects(offline("https://example.test/x"), /offline/);
});

/* ------------------------------------------------------------------ */
/* 静态资源（音频 / 笔顺 GIF）                                          */
/* ------------------------------------------------------------------ */

const realCreateObjectURL = URL.createObjectURL;
const realRevokeObjectURL = URL.revokeObjectURL;
const blobRecords = new Map();
const revoked = new Set();
let blobSeq = 0;
URL.createObjectURL = function (blob) {
  const objectUrl = `blob:zdic-test-${++blobSeq}`;
  blobRecords.set(objectUrl, blob);
  return objectUrl;
};
URL.revokeObjectURL = function (objectUrl) {
  revoked.add(objectUrl);
};

test("loadAsset：只取汉典图片域名，带鉴权头，blob 类型正确并去重缓存", async () => {
  const calls = [];
  const gifUrl = "https://img.zdic.net/kai/jbh/6C49.gif";
  assets.setAssetTransport(async (url, options) => {
    calls.push({ url, options });
    return { status: 200, headers: { "Content-Type": "image/gif; charset=binary" }, arrayBuffer: gifBytes.buffer.slice(0) };
  });
  const [first, second] = await Promise.all([assets.loadAsset(gifUrl), assets.loadAsset(gifUrl)]);
  assert.equal(first, second);
  assert.match(first, /^blob:/);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, gifUrl);
  assert.equal(calls[0].options.timeout, 15000);
  assert.equal(calls[0].options.headers.referer, "https://www.zdic.net/");
  assert.match(calls[0].options.headers["user-agent"], /Mozilla\/5\.0/);
  const blob = blobRecords.get(first);
  assert.equal(blob.type, "image/gif");
  assert.equal(blob.size, gifBytes.length);
  assets.clearAssetCache();
  assert.equal(revoked.has(first), true);
  const third = await assets.loadAsset(gifUrl);
  assert.notEqual(third, first);
  assert.equal(calls.length, 2);
});

test("loadAsset：拒绝非白名单主机、相对地址与非 http(s) 协议", async () => {
  let called = 0;
  assets.setAssetTransport(async () => { called += 1; return { status: 200, headers: {}, arrayBuffer: new ArrayBuffer(1) }; });
  for (const bad of [
    "https://evil.example/a.gif",
    "https://img.zdic.net.evil.example/a.gif",
    "http://www.zdic.net/a.gif",
    "/relative.gif",
    "javascript:alert(1)",
    "data:image/gif;base64,R0lGODlh",
    "",
  ]) {
    await assert.rejects(assets.loadAsset(bad), /资源地址不合法/, bad);
  }
  assert.equal(called, 0);
});

test("loadAsset：octet-stream 按扩展名补 MIME；空响应与非 2xx 不带缓存", async () => {
  let call = 0;
  assets.setAssetTransport(async () => {
    call += 1;
    return { status: 200, headers: { "content-type": "application/octet-stream" }, arrayBuffer: new Uint8Array([1, 2, 3]).buffer };
  });
  const mp3 = await assets.loadAsset("https://img.zdic.net/audio/zd/py/test.mp3");
  assert.equal(blobRecords.get(mp3).type, "audio/mpeg");

  let failures = 0;
  assets.setAssetTransport(async () => {
    failures += 1;
    return { status: 404, headers: {}, arrayBuffer: new ArrayBuffer(0) };
  });
  for (let i = 0; i < 2; i += 1) {
    await assert.rejects(assets.loadAsset("https://img.zdic.net/missing.gif"), /资源返回 HTTP 404/);
  }
  assert.equal(failures, 2, "失败的请求不应留在缓存里");

  assets.setAssetTransport(async () => ({ status: 200, headers: { "content-type": "image/gif" }, arrayBuffer: new ArrayBuffer(0) }));
  await assert.rejects(assets.loadAsset("https://img.zdic.net/empty.gif"), /资源为空/);

  assets.setAssetTransport(async () => { throw new Error("offline"); });
  await assert.rejects(assets.loadAsset("https://img.zdic.net/offline.gif"), /offline/);
});

test("loadAsset：清缓存会让仍在路上的请求失效，且不交出旧 blob", async () => {
  let release = null;
  assets.setAssetTransport(() => new Promise((resolve) => { release = resolve; }));
  const pending = assets.loadAsset("https://img.zdic.net/slow.gif");
  await waitFor(() => typeof release === "function", "资源请求发起");
  assets.clearAssetCache();
  release({ status: 200, headers: { "content-type": "image/gif" }, arrayBuffer: gifBytes.buffer.slice(0) });
  await assert.rejects(pending, /资源缓存已清理/);
});

/* ------------------------------------------------------------------ */
/* 完整插件：加载进 jsdom 模拟的 Obsidian                              */
/* ------------------------------------------------------------------ */

const dom = new JSDOM(
  `<!doctype html><html><body class="theme-dark" style="--font-text-size:18px">
    <div id="read-only-1">汉</div>
    <div id="read-only-2">成语</div>
    <div id="editable" contenteditable="true">成语</div>
  </body></html>`,
  { url: "https://obsidian.test/", pretendToBeVisual: true }
);
const w = dom.window;
const globalKeys = [
  "window", "document", "activeDocument", "HTMLElement", "HTMLInputElement", "HTMLIFrameElement", "Node", "MutationObserver",
  "Event", "MouseEvent", "KeyboardEvent", "InputEvent", "Element", "SVGElement", "DocumentFragment", "Range",
  "getComputedStyle", "localStorage", "sessionStorage", "requestAnimationFrame", "cancelAnimationFrame",
];
for (const key of globalKeys) {
  Object.defineProperty(globalThis, key, {
    value: key === "window" ? w : key === "document" || key === "activeDocument" ? w.document : w[key],
    configurable: true,
    writable: true,
  });
}
Object.defineProperty(globalThis, "navigator", { value: w.navigator, configurable: true, writable: true });
w.HTMLElement.prototype.empty = function empty() { this.innerHTML = ""; };

const audioInstances = [];
w.Audio = class MockAudio {
  constructor(url) {
    this.src = url;
    this.played = false;
    this.paused = false;
    this.onended = null;
    audioInstances.push(this);
  }
  play() { this.played = true; return Promise.resolve(); }
  pause() { this.paused = true; }
  end() { if (typeof this.onended === "function") this.onended(); }
};

const state = {
  requests: [],
  requestHandler: null,
  ribbons: [],
  commands: [],
  leaves: [],
  detachCalls: 0,
  revealCalls: 0,
  expandCalls: 0,
  loadCalls: 0,
  selectTabCalls: 0,
  rightLeafSides: [],
  rightLeaf: null,
};
const tabs = {
  leaves: [],
  active: null,
  selectTab(leaf) { state.selectTabCalls += 1; this.active = leaf; },
};
const app = {
  _creators: new Map(),
  workspace: {
    getLeavesOfType(type) {
      return state.leaves.filter((leaf) => leaf.view && typeof leaf.view.getViewType === "function" && leaf.view.getViewType() === type);
    },
    getRightLeaf(side) {
      state.rightLeafSides.push(side);
      if (!state.rightLeaf) state.rightLeaf = new MockLeaf(app, null);
      return state.rightLeaf;
    },
    async revealLeaf(leaf) {
      state.revealCalls += 1;
      if (leaf.view && leaf.view.containerEl && typeof leaf.view.containerEl.focus === "function") leaf.view.containerEl.focus();
      return Promise.resolve();
    },
    detachLeavesOfType(type) {
      state.detachCalls += 1;
      const targets = state.leaves.filter((leaf) => leaf.view && typeof leaf.view.getViewType === "function" && leaf.view.getViewType() === type);
      for (const leaf of targets) {
        const view = leaf.view;
        leaf.view = null;
        if (leaf.widgetEl && leaf.widgetEl.parentNode) leaf.widgetEl.parentNode.removeChild(leaf.widgetEl);
        if (view && typeof view.onClose === "function") void view.onClose();
      }
      state.leaves = state.leaves.filter((leaf) => !targets.includes(leaf));
    },
  },
};

class MockItemView {
  constructor(leaf) {
    this.leaf = leaf;
    this.app = leaf.app;
    this.containerEl = w.document.createElement("div");
    this.containerEl.className = "workspace-leaf-content";
    this.contentEl = w.document.createElement("div");
    this.contentEl.className = "view-content";
    this.containerEl.appendChild(this.contentEl);
  }
}

class MockLeaf {
  constructor(appInstance, view) {
    this.app = appInstance;
    this.view = view;
    this.parent = tabs;
    this.expanded = false;
    this.loaded = false;
    this.setViewStateCalls = [];
    this.widgetEl = null;
    if (view) this.attachView(view);
  }
  attachView(view) {
    this.view = view;
    this.widgetEl = view.containerEl;
    w.document.body.appendChild(this.widgetEl);
    tabs.leaves.push(this);
    state.leaves.push(this);
  }
  getRoot() {
    return { expand: () => { this.expanded = true; state.expandCalls += 1; } };
  }
  async loadIfDeferred() {
    this.loaded = true;
    state.loadCalls += 1;
  }
  async setViewState(nextState) {
    this.setViewStateCalls.push(nextState);
    if (!nextState || !nextState.type) return;
    const creator = this.app._creators.get(nextState.type);
    if (typeof creator !== "function") throw new Error("未注册的视图类型：" + nextState.type);
    const view = creator(this);
    this.attachView(view);
    await view.onOpen();
  }
}

class MockPlugin {
  constructor(appInstance, manifest) {
    this.app = appInstance;
    this.manifest = manifest;
    this._cleanups = [];
  }
  registerView(type, creator) { this.app._creators.set(type, creator); }
  addRibbonIcon(icon, title, callback) {
    const item = { icon, title, callback };
    state.ribbons.push(item);
    return w.document.createElement("div");
  }
  addCommand(command) { state.commands.push(command); return command; }
  registerDomEvent(element, type, callback, capture) {
    element.addEventListener(type, callback, !!capture);
    this._cleanups.push(() => element.removeEventListener(type, callback, !!capture));
  }
  register(callback) { this._cleanups.push(callback); }
}

const audioBytes = new Uint8Array([0x49, 0x44, 0x33, 1, 2, 3, 4]);
state.requestHandler = (options) => {
  const url = options.url;
  const html = (text) => ({ status: 200, headers: { "content-type": "text/html; charset=utf-8" }, arrayBuffer: bytesOf(text) });
  if (url === "https://www.zdic.net/hans/%E6%B1%89") return html(hanHtml);
  if (url === "https://www.zdic.net/hans/%E6%88%90%E8%AF%AD") return html(idiomHtml);
  if (url.startsWith("https://www.zdic.net/hans/")) {
    return { status: 404, headers: { "content-type": "text/html" }, arrayBuffer: bytesOf("<html>not found</html>") };
  }
  if (url === "https://img.zdic.net/kai/jbh/6C49.gif") {
    return { status: 200, headers: { "content-type": "image/gif" }, arrayBuffer: gifBytes.buffer.slice(0) };
  }
  if (url.startsWith("https://img.zdic.net/audio/")) {
    return { status: 200, headers: { "content-type": "audio/mpeg" }, arrayBuffer: audioBytes.buffer.slice(0) };
  }
  return { status: 404, headers: {}, arrayBuffer: new ArrayBuffer(0) };
};

const obsidianMock = {
  ItemView: MockItemView,
  Plugin: MockPlugin,
  requestUrl(options) {
    state.requests.push(options);
    return Promise.resolve().then(() => state.requestHandler(options));
  },
};

const originalLoad = Module._load;
Module._load = function patchedLoad(request, parent, isMain) {
  if (request === "obsidian") return obsidianMock;
  return originalLoad.apply(this, arguments);
};
const require = Module.createRequire(import.meta.url);
let pluginModule;
try {
  pluginModule = require("../main.js");
} finally {
  Module._load = originalLoad;
}
assert.equal(typeof pluginModule.default, "function");
assert.equal(pluginModule.VIEW_TYPE, "zdic-view");
assert.equal(typeof pluginModule.ZdicView, "function");
const ZdicPlugin = pluginModule.default;
const plugin = new ZdicPlugin(app, readJson("manifest.json"));
await plugin.onload();

let view;
let viewRoot;
let viewShadow;
const shadowQuery = (selector) => viewShadow && viewShadow.querySelector(selector);
const inputValue = (element, value) => {
  const setter = Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype, "value").set;
  setter.call(element, value);
  element.dispatchEvent(new w.Event("input", { bubbles: true }));
};
async function submitSearch(text) {
  const input = shadowQuery(".dzd-input");
  inputValue(input, text);
  await sleep(30);
  const form = shadowQuery(".dzd-search");
  form.dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true }));
}
function selectText(id) {
  const target = w.document.getElementById(id);
  const range = w.document.createRange();
  range.selectNodeContents(target);
  const selection = w.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
  return selection;
}
function dispatchMouseup(target) {
  target.dispatchEvent(new w.MouseEvent("mouseup", { bubbles: true, button: 0 }));
}
function dispatchShiftKeyup(target) {
  target.dispatchEvent(new w.KeyboardEvent("keyup", { bubbles: true, shiftKey: true }));
}

test("完整插件：onload 注册右侧边栏视图、功能区按钮、命令与划词监听", async () => {
  assert.equal(app._creators.has("zdic-view"), true);
  assert.equal(state.ribbons.length, 1);
  assert.equal(state.ribbons[0].icon, "book-open-text");
  assert.equal(state.ribbons[0].title, "汉典查字");
  assert.equal(typeof state.ribbons[0].callback, "function");
  assert.ok(state.commands.some((command) => command.id === "open-zdic" && command.name === "打开汉典查字"));
  assert.equal(state.requests.length, 0, "打开插件不应预先请求汉典");
});

test("完整插件：功能区打开右侧栏，Shadow DOM 隔离样式并跟随明暗主题", async () => {
  state.ribbons[0].callback();
  await waitFor(() => state.rightLeaf && state.rightLeaf.view && state.rightLeaf.view.shadow, "右侧栏视图创建");
  view = state.rightLeaf.view;
  viewRoot = view.contentEl;
  viewShadow = view.shadow;
  assert.equal(state.revealCalls, 1, "功能区主动打开时才把焦点交给侧栏");
  assert.deepEqual(state.rightLeafSides, [false], "优先复用右侧边栏已有叶子，不另开分栏");
  assert.equal(view.getViewType(), "zdic-view");
  assert.equal(view.getDisplayText(), "汉典");
  assert.equal(view.getIcon(), "book-open-text");
  assert.equal(viewRoot.style.padding, "");
  assert.equal(viewRoot.style.overflow, "");
  const host = viewRoot.querySelector(".zdic-view-host");
  assert.ok(host);
  assert.ok(host.shadowRoot.querySelector("style").textContent.includes(".dzd"));
  assert.ok(host.shadowRoot.querySelector(".zdic-shadow-root"));
  assert.ok(shadowQuery(".dzd"), "React 面板应挂载成功");
  assert.ok(viewShadow.querySelector(".zdic-shadow-root").classList.contains("zdic-theme-dark"));
  w.document.body.classList.remove("theme-dark");
  await waitFor(() => !viewShadow.querySelector(".zdic-shadow-root").classList.contains("zdic-theme-dark"), "跟随浅色主题");
  w.document.body.classList.add("theme-dark");
  await waitFor(() => viewShadow.querySelector(".zdic-shadow-root").classList.contains("zdic-theme-dark"), "跟随深色主题");
  assert.equal(shadowQuery(".dzd-input").placeholder, "输入汉字或词语，回车查询");
  assert.match(shadowQuery(".dzd-body").textContent, /输入一个字、一个词或一条成语/);
  assert.equal(shadowQuery(".dzd-toggle input").checked, true);
  assert.equal(w.localStorage.getItem("dsh-zdic:select-on-click"), null);
});

test("完整插件：字号 A−/A+ 每次 1px，范围 11–20，中间数字恢复跟随外观", async () => {
  assert.equal(shadowQuery(".dzd-font-value").textContent, "18");
  const buttons = viewShadow.querySelectorAll(".dzd-font-btn");
  assert.equal(buttons.length, 2);
  buttons[1].click();
  await waitFor(() => shadowQuery(".dzd-font-value").textContent === "19", "A+ → 19");
  assert.equal(w.localStorage.getItem("dsh-zdic:font-size"), "19");
  assert.equal(shadowQuery(".dzd").style.getPropertyValue("--dzd-base"), "19px");
  shadowQuery(".dzd-font-value").click();
  await waitFor(() => shadowQuery(".dzd-font-value").textContent === "18", "恢复跟随外观 → 18");
  assert.equal(w.localStorage.getItem("dsh-zdic:font-size"), null);
  assert.equal(shadowQuery(".dzd").style.getPropertyValue("--dzd-base"), "");
  buttons[0].click();
  await waitFor(() => shadowQuery(".dzd-font-value").textContent === "17", "A− → 17");
  assert.equal(w.localStorage.getItem("dsh-zdic:font-size"), "17");
  shadowQuery(".dzd-font-value").click();
  await waitFor(() => shadowQuery(".dzd-font-value").textContent === "18", "再次恢复跟随外观");
});

test("完整插件：手动查「汉」走 requestUrl，正文/读音/栏目渲染与原插件一致", async () => {
  const before = state.requests.length;
  await submitSearch("汉");
  await waitFor(() => shadowQuery(".dzd-glyph-char") && shadowQuery(".dzd-glyph-char").textContent === "汉", "渲染汉");
  assert.equal(shadowQuery(".dzd-py").textContent, parsed.han.pinyin);
  assert.equal(shadowQuery(".dzd-zy").textContent, parsed.han.zhuyin);
  assert.ok(shadowQuery(".dzd-meta"));
  assert.equal(shadowQuery(".dzd-meta .dzd-meta-value").textContent, "氵");
  assert.ok(shadowQuery(".dzd-section"));
  assert.ok(viewShadow.querySelectorAll(".dzd-section").length >= 1);
  assert.ok(shadowQuery(".dzd-play"), "有笔顺 GIF 的单字应显示笔顺圆钮");
  assert.equal(shadowQuery(".dzd-input").value, "汉");
  assert.ok(shadowQuery(".dzd-foot a").href.startsWith("https://www.zdic.net/hans/"));
  const pageRequest = state.requests[before];
  assert.equal(pageRequest.url, "https://www.zdic.net/hans/%E6%B1%89");
  assert.equal(pageRequest.method, "GET");
  assert.equal(pageRequest.throw, false);
  assert.match(pageRequest.headers["user-agent"], /Mozilla\/5\.0/);
  assert.ok(state.requests.some((request) => request.url === "https://img.zdic.net/kai/jbh/6C49.gif"), "应通过 requestUrl 读取 GIF 帧延时");
});

test("完整插件：笔顺圆钮异步取 GIF、换 blob 地址、到时自动退回文字", async () => {
  const gifRequestBefore = state.requests.filter((request) => request.url.endsWith("/6C49.gif")).length;
  shadowQuery(".dzd-play").click();
  const img = await waitFor(() => shadowQuery(".dzd-glyph-img") || null, "笔顺 GIF 出现");
  assert.equal(img.getAttribute("alt"), "汉");
  assert.match(img.getAttribute("src"), /^blob:/);
  assert.equal(viewShadow.querySelectorAll(".dzd-glyph-char").length, 0);
  assert.equal(shadowQuery(".dzd-play").title, "重播笔顺动画");
  const gifRequests = state.requests.filter((request) => request.url.endsWith("/6C49.gif"));
  assert.ok(gifRequests.length > gifRequestBefore, "loadAsset 应经 requestUrl 再取一次 GIF 字节");
  assert.equal(gifRequests[gifRequests.length - 1].headers.referer, "https://www.zdic.net/");
  await waitFor(() => shadowQuery(".dzd-glyph-char") && shadowQuery(".dzd-glyph-char").textContent === "汉", "按 GIF 帧延时 350ms 后回退文字", 1600);
});

test("完整插件：点读音喇叭经资源层换 blob 地址后交给 Audio 播放", async () => {
  assert.ok(shadowQuery(".dzd-speaker"));
  const before = audioInstances.length;
  shadowQuery(".dzd-speaker").click();
  await waitFor(() => audioInstances.length > before, "Audio 播放");
  const played = audioInstances[audioInstances.length - 1];
  assert.match(played.src, /^blob:/);
  assert.equal(played.played, true);
  const audioRequests = state.requests.filter((request) => request.url.startsWith("https://img.zdic.net/audio/"));
  assert.equal(audioRequests[0].headers.referer, "https://www.zdic.net/");
});

test("完整插件：左键划选「成语」自动在右侧查词，不调用 revealLeaf、不丢失选区", async () => {
  const before = state.requests.length;
  const selection = selectText("read-only-2");
  assert.equal(selection.toString(), "成语");
  dispatchMouseup(w.document.getElementById("read-only-2"));
  await waitFor(() => plugin.lastWord === "成语", "180ms 去抖后记录划词");
  await waitFor(() => shadowQuery(".dzd-word-text") && shadowQuery(".dzd-word-text").textContent === "成语", "自动查词并渲染词语卡");
  assert.equal(state.revealCalls, 1, "划词唤起不调用 workspace.revealLeaf，避免抢编辑区焦点");
  assert.ok(state.expandCalls >= 1, "应展开右栏根容器");
  assert.ok(state.selectTabCalls >= 1, "应选中汉典标签");
  assert.ok(state.loadCalls >= 1, "应对延迟加载的叶子调用 loadIfDeferred");
  assert.equal(w.getSelection().toString(), "成语", "自动查词后原选区仍在");
  assert.notEqual(w.document.activeElement, view.containerEl, "焦点不应转到侧栏");
  assert.equal(shadowQuery(".dzd-word-text").textContent, "成语");
  assert.equal(shadowQuery(".dzd-py").textContent, parsed.idiom.pinyin);
  assert.equal(state.requests[before].url, "https://www.zdic.net/hans/%E6%88%90%E8%AF%AD");
  assert.equal(shadowQuery(".dzd-play"), null, "词语不出单字笔顺圆钮");
});

test("完整插件：同一选区重复 mouseup 不重复查，开关关闭后不再自动查", async () => {
  selectText("read-only-2");
  const requestsBeforeDuplicate = state.requests.length;
  const audioBefore = audioInstances.length;
  dispatchMouseup(w.document.getElementById("read-only-2"));
  await sleep(280);
  assert.equal(state.requests.length, requestsBeforeDuplicate, "相同词被 lastWord 去重");
  assert.equal(audioInstances.length, audioBefore);

  const checkbox = shadowQuery(".dzd-toggle input");
  checkbox.click();
  await waitFor(() => w.localStorage.getItem("dsh-zdic:select-on-click") === "0", "开关状态写入 localStorage");
  assert.equal(checkbox.checked, false);
  const requestsBeforeOff = state.requests.length;
  selectText("read-only-1");
  dispatchMouseup(w.document.getElementById("read-only-1"));
  await sleep(280);
  assert.equal(plugin.lastWord, "成语", "关闭自动查后不再检查新选区");
  assert.equal(state.requests.length, requestsBeforeOff);

  checkbox.click();
  await waitFor(() => w.localStorage.getItem("dsh-zdic:select-on-click") === "1", "重新打开自动查");
  assert.equal(checkbox.checked, true);
});

test("完整插件：Shift+方向键的 keyup 也触发查词，且不改写选区", async () => {
  const selection = selectText("read-only-1");
  assert.equal(selection.toString(), "汉");
  dispatchShiftKeyup(w.document.getElementById("read-only-1"));
  await waitFor(() => plugin.lastWord === "汉", "keyup(shiftKey) 触发去抖检查");
  await waitFor(() => shadowQuery(".dzd-glyph-char") && shadowQuery(".dzd-glyph-char").textContent === "汉", "切换回汉");
  assert.equal(w.getSelection().toString(), "汉");
  assert.equal(state.revealCalls, 1);
});

test("完整插件：可编辑区里的选区不触发，面板内选区不算（readSelectedWord 规则）", async () => {
  const before = state.requests.length;
  selectText("editable");
  dispatchShiftKeyup(w.document.getElementById("editable"));
  await sleep(280);
  assert.equal(plugin.lastWord, "", "空结果会重置 lastWord");
  assert.equal(state.requests.length, before, "可编辑区选区不发请求");
  assert.equal(shadowQuery(".dzd-glyph-char").textContent, "汉", "界面保持上一次结果");
});

test("完整插件：手动查未收录词显示汉典原错误文案，不残留旧卡片", async () => {
  await submitSearch("龘");
  await waitFor(() => shadowQuery(".dzd-error") && shadowQuery(".dzd-error").textContent === "汉典未收录「龘」", "未收录提示");
  assert.equal(shadowQuery(".dzd-glyph-char"), null);
  assert.equal(shadowQuery(".dzd-word-text"), null);
  assert.equal(shadowQuery(".dzd-submit").disabled, false);
  assert.equal(shadowQuery(".dzd-input").value, "龘");
});

test("完整插件：卸载时清理计时器/监听器/资源并卸载 React，不主动移动叶子", async () => {
  const viewInstance = view;
  assert.equal(state.detachCalls, 0, "插件卸载时不应主动分离右侧栏叶子");
  for (const cleanup of plugin._cleanups.splice(0)) cleanup();
  await viewInstance.onClose();
  await waitFor(() => viewInstance.unmount === null, "视图 onClose 被调用");
  await waitFor(() => viewInstance.contentEl.childElementCount === 0, "视图内容清空");
  const pluginBlobUrls = [...blobRecords.keys()].filter((url) => !revoked.has(url));
  for (const url of pluginBlobUrls) assert.equal(revoked.has(url), true, `卸载后应释放 ${url}`);
  const before = state.requests.length;
  selectText("read-only-2");
  dispatchMouseup(w.document.getElementById("read-only-2"));
  await sleep(240);
  assert.equal(state.requests.length, before, "卸载后 document 上的划词监听应已移除");
  dom.window.close();
  URL.createObjectURL = realCreateObjectURL;
  URL.revokeObjectURL = realRevokeObjectURL;
});

/* ------------------------------------------------------------------ */
/* 执行                                                                 */
/* ------------------------------------------------------------------ */

let failed = 0;
for (const item of cases) {
  try {
    await item.fn();
    console.log(`  ✓ ${item.name}`);
  } catch (error) {
    failed += 1;
    console.error(`  ✗ ${item.name}`);
    console.error(String(error && error.stack ? error.stack : error).split("\n").map((line) => "      " + line).join("\n"));
  }
}
console.log(`\n${cases.length - failed}/${cases.length} 项通过${failed ? `，${failed} 项失败` : ""}`);
if (failed > 0) process.exitCode = 1;
