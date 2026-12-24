/* 汉典查字 · 网络传输层
 * fetch 在 Obsidian 渲染进程受 CORS 限制，且没有 Node 的 http 代理可用。
 * Obsidian 的 requestUrl 在主进程发请求，不受 CORS 限制，因此统一改走它。
 * requestUrl 没有 signal / 超时参数，这里用 Promise.race 语义模拟原插件的 15 秒超时。
 */

export function createObsidianTransport(requestUrl) {
  if (typeof requestUrl !== "function") throw new Error("缺少 Obsidian requestUrl");

  return function zdicRequest(url, options) {
    options = options || {};
    const timeout = typeof options.timeout === "number" && options.timeout > 0 ? options.timeout : 15000;
    return new Promise(function (resolve, reject) {
      let settled = false;
      const timer = window.setTimeout(function () {
        if (settled) return;
        settled = true;
        const error = new Error("汉典请求超时");
        error.name = "AbortError";
        reject(error);
      }, timeout);

      const finish = function (fn, value) {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        fn(value);
      };

      let pending;
      try {
        pending = requestUrl({
          url: url,
          method: options.method || "GET",
          headers: options.headers || {},
          throw: false,
        });
      } catch (error) {
        finish(reject, error);
        return;
      }

      Promise.resolve(pending).then(
        function (response) {
          if (settled) return;
          try {
            if (!response) throw new Error("汉典无响应");
            const bytes = response.arrayBuffer;
            finish(resolve, {
              status: response.status,
              headers: response.headers || {},
              arrayBuffer: bytes,
            });
          } catch (error) {
            finish(reject, error);
          }
        },
        function (error) {
          finish(reject, error);
        }
      );
    });
  };
}
