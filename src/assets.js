/* 汉典查字 · 静态资源层
 * 原插件由 Node 宿主代理 mp3 / 笔顺 GIF。Obsidian 没有这个 HTTP 服务，
 * 因此在渲染进程用 requestUrl 取回字节，再转成 Blob URL 交给 <audio> / <img>。
 * 只允许汉典的图片域名，避免插件变成任意 URL 的转发器。
 */

const ORIGIN = "https://www.zdic.net";
const ASSET_TIMEOUT = 15000;
const ALLOWED_ASSET_HOSTS = new Set(["img.zdic.net"]);
const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) " +
  "Chrome/120.0.0.0 Safari/537.36";

let assetTransport = null;
let generation = 0;
const cache = new Map();
const objectUrls = new Set();

/** 注入二进制请求器：async (url, { method, headers, timeout }) => { status, headers, arrayBuffer } */
export function setAssetTransport(fn) {
  assetTransport = typeof fn === "function" ? fn : null;
  clearAssetCache();
}

function headerValue(headers, name) {
  if (!headers) return "";
  if (typeof headers.get === "function") return headers.get(name) || "";
  const wanted = name.toLowerCase();
  const keys = Object.keys(headers);
  for (let index = 0; index < keys.length; index += 1) {
    if (keys[index].toLowerCase() === wanted) {
      const value = headers[keys[index]];
      return value === null || value === undefined ? "" : String(value);
    }
  }
  return "";
}

function guessMime(target) {
  const path = target.pathname.toLowerCase();
  if (path.endsWith(".gif")) return "image/gif";
  if (path.endsWith(".png")) return "image/png";
  if (path.endsWith(".jpg") || path.endsWith(".jpeg")) return "image/jpeg";
  if (path.endsWith(".webp")) return "image/webp";
  if (path.endsWith(".svg")) return "image/svg+xml";
  if (path.endsWith(".mp3")) return "audio/mpeg";
  if (path.endsWith(".ogg") || path.endsWith(".oga")) return "audio/ogg";
  if (path.endsWith(".wav")) return "audio/wav";
  if (path.endsWith(".m4a")) return "audio/mp4";
  return "application/octet-stream";
}

/**
 * 按原始 URL 取回资源并缓存 Blob URL。
 * @param {string} rawUrl 汉典页面上的音频 / GIF 地址（可为协议相对地址）
 * @returns {Promise<string>} 可交给 Audio、img 的 blob: 地址
 */
export function loadAsset(rawUrl) {
  return new Promise(function (resolve, reject) {
    let target;
    try {
      target = new URL(String(rawUrl || ""), ORIGIN);
    } catch {
      reject(new Error("资源地址不合法"));
      return;
    }
    if (target.protocol !== "https:" && target.protocol !== "http:") {
      reject(new Error("资源地址不合法"));
      return;
    }
    if (!ALLOWED_ASSET_HOSTS.has(target.hostname)) {
      reject(new Error("资源地址不合法"));
      return;
    }
    resolve(target);
  }).then(function (target) {
    const key = target.href;
    const existing = cache.get(key);
    if (existing !== undefined) return existing;

    const thisGeneration = generation;
    const pending = Promise.resolve()
      .then(function () {
        if (typeof assetTransport !== "function") throw new Error("尚未配置资源传输");
        return assetTransport(key, {
          method: "GET",
          headers: { referer: ORIGIN + "/", "user-agent": USER_AGENT },
          timeout: ASSET_TIMEOUT,
        });
      })
      .then(function (response) {
        if (thisGeneration !== generation) throw new Error("资源缓存已清理");
        if (!response || response.status < 200 || response.status >= 300) {
          throw new Error("资源返回 HTTP " + (response ? response.status : "无响应"));
        }
        if (!(response.arrayBuffer instanceof ArrayBuffer) && !ArrayBuffer.isView(response.arrayBuffer)) {
          throw new Error("资源为空");
        }
        const bytes = response.arrayBuffer instanceof ArrayBuffer
          ? new Uint8Array(response.arrayBuffer)
          : new Uint8Array(response.arrayBuffer.buffer, response.arrayBuffer.byteOffset, response.arrayBuffer.byteLength);
        if (bytes.byteLength === 0) throw new Error("资源为空");
        let type = headerValue(response.headers, "content-type").split(";")[0].trim().toLowerCase();
        if (type === "" || type === "application/octet-stream") type = guessMime(target);
        const blob = new Blob([bytes], { type: type });
        const objectUrl = URL.createObjectURL(blob);
        if (thisGeneration !== generation) {
          URL.revokeObjectURL(objectUrl);
          throw new Error("资源缓存已清理");
        }
        objectUrls.add(objectUrl);
        return objectUrl;
      })
      .catch(function (error) {
        if (cache.get(key) === pending) cache.delete(key);
        throw error;
      });
    cache.set(key, pending);
    return pending;
  });
}

/** 释放所有 blob URL，并作废仍在路上的资源请求。 */
export function clearAssetCache() {
  generation += 1;
  cache.clear();
  objectUrls.forEach(function (url) {
    try { URL.revokeObjectURL(url); } catch { /* 已释放 */ }
  });
  objectUrls.clear();
}
