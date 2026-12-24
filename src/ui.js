/* 汉典查字 · 界面层
 * 本文件从 dsh-zdic/lib/client.js 原样移植：字段、文案、DOM 结构、交互状态保持一致。
 * 宿主能力由 main.js 通过 runtime 注入；React 由 esbuild 打进 main.js，无需外部依赖。
 */
import React from "react";
import { createRoot } from "react-dom/client";
import { lookupWord } from "./service.js";
import { loadAsset as defaultLoadAsset } from "./assets.js";

  var DEFAULT_OPEN = { jbjs: true, xxjs: true, gyjs: true };

  var SELECT_KEY = "dsh-zdic:select-on-click";
  var SELECT_MAX_LENGTH = 8;

  var selectionBus = { word: "", seq: 0, listeners: [] };

  function readSelectOn() {
    try {
      return window.localStorage.getItem(SELECT_KEY) !== "0";
    } catch {
      return true;
    }
  }

  function writeSelectOn(on) {
    try {
      window.localStorage.setItem(SELECT_KEY, on ? "1" : "0");
    } catch {
      /* 写不进去也不影响本次会话 */
    }
  }

  // ---- 字号：A− / A+ 两个按钮，值存 localStorage；默认为 null，跟随外观设置 ----
  var FONT_KEY = "dsh-zdic:font-size";
  var FONT_MIN = 11;
  var FONT_MAX = 20;
  var FONT_FALLBACK = 13;

  function readFontSize() {
    try {
      var raw = window.localStorage.getItem(FONT_KEY);
      if (raw === null) return null;
      var px = Number(raw);
      if (!isFinite(px)) return null;
      return Math.max(FONT_MIN, Math.min(FONT_MAX, Math.round(px)));
    } catch {
      return null;
    }
  }

  function writeFontSize(px) {
    try {
      if (px === null) window.localStorage.removeItem(FONT_KEY);
      else window.localStorage.setItem(FONT_KEY, String(px));
    } catch {
      /* 写不进去也不影响本次会话 */
    }
  }

  /** 外观设置里的正文字号；拿不到时用兜底值。 */
  function appearanceFontSize() {
    try {
      if (typeof window.getComputedStyle === "function" && activeDocument.body) {
        var raw = window.getComputedStyle(activeDocument.body).getPropertyValue("--font-text-size");
        var px = parseFloat(raw);
        if (isFinite(px) && px >= FONT_MIN && px <= FONT_MAX) return px;
      }
    } catch {
      /* 拿不到就用兜底值 */
    }
    return FONT_FALLBACK;
  }

  function publishWord(word) {
    selectionBus.word = word;
    selectionBus.seq += 1;
    selectionBus.listeners.slice().forEach(function (listener) {
      try {
        listener(selectionBus.word, selectionBus.seq);
      } catch {
        /* 单个订阅者出错不影响别人 */
      }
    });
  }

  function subscribeWord(listener) {
    selectionBus.listeners.push(listener);
    return function () {
      var index = selectionBus.listeners.indexOf(listener);
      if (index >= 0) selectionBus.listeners.splice(index, 1);
    };
  }

  /** 只认汉字（含扩展 A、兼容区、々〇）：选中一段长句、英文、数字都放过去。 */
  function looksLikeWord(text) {
    return /^[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF々〇]+$/.test(text);
  }

  /** 读当前选区；落输入框、面板自身、可编辑区里的选区一律不算。 */
  function readSelectedWord() {
    var selection = typeof window.getSelection === "function" ? window.getSelection() : null;
    if (selection === null || selection.isCollapsed === true || selection.rangeCount === 0) return "";
    var text = String(selection.toString() || "").replace(/\s+/g, "");
    if (text.length === 0 || text.length > SELECT_MAX_LENGTH) return "";
    if (!looksLikeWord(text)) return "";
    var node = selection.anchorNode;
    var element = node && node.nodeType === 1 ? node : node && node.parentElement ? node.parentElement : null;
    if (element && typeof element.closest === "function") {
      if (element.closest("input, textarea, select, [contenteditable=''], [contenteditable='true'], [contenteditable='plaintext-only'], .dzd, .dzd *") !== null) {
        return "";
      }
    }
    return text;
  }

  function makeClient(runtime) {
    runtime = runtime || {};
    var lookup = typeof runtime.lookup === "function" ? runtime.lookup : lookupWord;
    var loadAsset = typeof runtime.loadAsset === "function" ? runtime.loadAsset : defaultLoadAsset;
    var h = React.createElement;
    var useState = React.useState;
    var useEffect = React.useEffect;
    var useRef = React.useRef;

    /** 一条释义行：形如「例如 …」「书证 …」的行弱化显示。 */
    function line(line, index) {
      var labelled = /^(例如|书证|英文|反义词|近义词|国际音标|方言读音)\b/.test(line);
      return h("p", {
        key: index,
        className: "dzd-line" + (labelled ? " dzd-line--label" : ""),
      }, line);
    }

    /** 一个义项：编号靠左、正文靠右，中间夹「例如」小标签与例句。 */
    function senseItem(item, index) {
      var children = [
        h("span", { key: "num", className: "dzd-item-num" }, String(index + 1)),
      ];
      var text = [];
      if (item.pos) text.push(h("span", { key: "pos", className: "dzd-item-pos" }, item.pos));
      if (item.def) text.push(h("span", { key: "def", className: "dzd-item-def" }, item.def));
      if (item.eg) {
        text.push(h("span", { key: "tag", className: "dzd-item-tag" }, item.egLabel || "例如"));
        text.push(h("span", { key: "eg", className: "dzd-item-eg" }, item.eg));
      }
      if (item.english) {
        text.push(h("span", { key: "en-tag", className: "dzd-item-tag" }, "英文"));
        text.push(h("span", { key: "en", className: "dzd-item-eg" }, item.english));
      }
      var body = [h("p", { key: "text", className: "dzd-item-text" }, text)];
      var citations = item.citations || [];
      var shown = citations.slice(0, 3);
      for (var citeIndex = 0; citeIndex < shown.length; citeIndex += 1) {
        var citation = shown[citeIndex];
        body.push(h("div", { key: "cite" + citeIndex, className: "dzd-cite" },
          citation.text,
          citation.source ? " —— " : "",
          citation.source ? h("cite", { className: "dzd-cite-src" }, citation.source) : null,
        ));
      }
      if (citations.length > shown.length) {
        body.push(h("div", { key: "cite-more", className: "dzd-cite-more" }, "另有 " + String(citations.length - shown.length) + " 处书证"));
      }
      children.push(h("div", { key: "body", className: "dzd-item-body" }, body));
      return h("li", { key: index, className: "dzd-item" }, children);
    }

    /** 一个栏目：可折叠，默认按栏目 id 决定展不展开。 */
    function Section(props) {
      var section = props.section;
      var name = typeof props.name === "string" ? props.name : "";
      var items = section.items || [];
      var initial = DEFAULT_OPEN[section.id] === true;
      var pair = useState(initial);
      var open = pair[0];
      var setOpen = pair[1];
      var count = items.length > 0 ? items.length : section.lines.length;
      return h("section", { className: "dzd-section" },
        h("button", {
          type: "button",
          className: "dzd-section-head",
          "aria-expanded": open ? "true" : "false",
          onClick: function () { setOpen(!open); },
        },
          h("span", { className: "dzd-caret" + (open ? " dzd-caret--open" : ""), "aria-hidden": "true" }, "▶"),
          name !== "" ? h("span", { className: "dzd-section-char" }, name) : null,
          h("span", null, section.title),
          h("span", { className: "dzd-count" }, String(count) + " 条"),
        ),
        open
          ? (items.length > 0
            ? h("ol", { className: "dzd-list" }, items.map(senseItem))
            : h("div", { className: "dzd-lines" }, section.lines.map(line)))
          : null,
      );
    }

    // ---- 读音：汉典页面上给了 mp3 直链，点小喇叭就放 ----
    // 词语页的 data-audio 是逗号分隔的多个音节（"//img…/chéng.mp3,//img…/yǔ.mp3"），
    // 所以这里统一按数组处理，逐段接着播。
    var audioPlaying = null;
    var strokeTimer = null;

    function audioUrls(value) {
      if (Array.isArray(value)) {
        return value.filter(function (item) { return typeof item === "string" && item !== ""; });
      }
      if (typeof value === "string" && value !== "") return [value];
      return [];
    }

    /** 汉典静态资源（mp3 / 笔顺 gif）都只认自家 referer，统一由 assets.js 经宿主取回并转成 blob URL。 */
    var audioToken = 0;

    function playUrls(urls, index, token) {
      if (token !== audioToken || index >= urls.length) return;
      Promise.resolve(loadAsset(urls[index]))
        .then(function (url) {
          if (token !== audioToken) return;
          var element = new window.Audio(url);
          audioPlaying = element;
          element.onended = function () { playUrls(urls, index + 1, token); };
          var started = element.play();
          if (started && typeof started.catch === "function") started.catch(function () { /* 自动播放被拦，忽略 */ });
        })
        .catch(function () { /* 取不到读音不影响查词 */ });
    }

    function playAudio(value) {
      var urls = audioUrls(value);
      if (urls.length === 0) return;
      try {
        if (typeof window.Audio !== "function") return;
        audioToken += 1;
        if (audioPlaying !== null) {
          try { audioPlaying.pause(); } catch { /* 上一段可能已经播完 */ }
        }
        playUrls(urls, 0, audioToken);
      } catch {
        /* 播放不了就当没这回事，不影响查词 */
      }
    }

    function speakerIcon() {
      return h("svg", { viewBox: "0 0 16 16", "aria-hidden": "true", focusable: "false" },
        h("path", { d: "M8 2.4 4.9 5H2.6v6h2.3L8 13.6z", fill: "currentColor" }),
        h("path", {
          d: "M10.5 5.3a3.5 3.5 0 0 1 0 5.4M12.3 3.5a6 6 0 0 1 0 9",
          fill: "none", stroke: "currentColor", strokeWidth: "1.3", strokeLinecap: "round",
        }),
      );
    }

    function playIcon() {
      return h("svg", { viewBox: "0 0 16 16", "aria-hidden": "true", focusable: "false" },
        h("path", { d: "M4.8 2.9 12.9 8l-8.1 5.1z", fill: "currentColor" }));
    }

    /** 播放中角标：两笔叠加，示意「笔顺」。 */
    function strokeIcon() {
      return h("svg", { viewBox: "0 0 16 16", "aria-hidden": "true", focusable: "false" },
        h("path", {
          d: "M4 12.4 7.6 8.6M9.2 8.6 12.2 5.2",
          fill: "none", stroke: "currentColor", strokeWidth: "1.9", strokeLinecap: "round",
        }),
        h("circle", { cx: "7.6", cy: "8.6", r: "1.2", fill: "currentColor" }));
    }

    function speakerButton(value) {
      if (audioUrls(value).length === 0) return null;
      return h("button", {
        type: "button",
        className: "dzd-speaker",
        title: "播放读音",
        onClick: function () { playAudio(value); },
      }, speakerIcon());
    }

    /**
     * 一行读音。多音字会给出好几条（隹 → zhuī / cuī / wéi），
     * 每条都带自己的小喇叭；只有一条时就和普通排版没区别。
     * values: [{ text, audio }]
     */
    function readingsRow(label, cls, values) {
      var shown = values.filter(function (item) { return item.text; });
      if (shown.length === 0) return null;
      return h("div", { className: "dzd-reading" },
        h("span", { className: "dzd-label" }, label),
        h("span", { className: "dzd-reading-values" }, shown.map(function (item, index) {
          return h("span", { className: "dzd-reading-value", key: index },
            h("span", { className: cls }, item.text),
            speakerButton(item.audio));
        })),
      );
    }

    /** 词条的语言行：优先用宿主给的 readings（多音字多条），老数据退回单条。 */
    function readingsOf(data, audio) {
      if (Array.isArray(data.readings) && data.readings.length > 0) return data.readings;
      if (!data.pinyin && !data.zhuyin) return [];
      return [{ pinyin: data.pinyin || "", zhuyin: data.zhuyin || "", audio: audio }];
    }

    /** 词条详情：卡片头（字 + 读音 + 属性 + 异体）＋ 释义栏目。 */
    function Entry(props) {
      var data = props.data;
      var meta = Array.isArray(data.meta) ? data.meta : [];
      var sections = Array.isArray(data.sections) ? data.sections : [];
      var audio = data.audio !== null && typeof data.audio === "object" ? data.audio : {};
      var readings = readingsOf(data, audio);
      var pinyinValues = readings.map(function (item) {
        return {
          text: item.pinyin || "",
          audio: (item.audio && item.audio.pinyin) || (readings.length === 1 ? audio.pinyin : []),
        };
      });
      var zhuyinValues = readings.map(function (item) {
        return {
          text: item.zhuyin || "",
          audio: (item.audio && item.audio.zhuyin) || (readings.length === 1 ? audio.zhuyin : []),
        };
      });
      var traditional = Array.isArray(data.traditional) ? data.traditional : [];
      var variantChars = (Array.isArray(data.variants) ? data.variants : []).filter(function (item) {
        return traditional.indexOf(item) < 0;
      });
      var name = data.headword || data.word || "";
      // 一个字 → 用方块字卡（字大、带角标播放键）；多字词 → 按词语排版，繁体跟在词头后面
      var isWord = Array.prototype.slice.call(name).length > 1;
      var inlineTraditional = isWord ? traditional : [];
      var listedTraditional = isWord ? [] : traditional;
      var hasVariants = listedTraditional.length > 0 || variantChars.length > 0;
      // 笔顺动画：值非空时表示正在播放，数字是时间戳（用来让 GIF 从头重播）
      var strokePair = useState(null);
      var strokeStamp = strokePair[0];
      var setStrokeStamp = strokePair[1];
      var strokeUrlPair = useState("");
      var strokeUrl = strokeUrlPair[0];
      var setStrokeUrl = strokeUrlPair[1];
      var strokeRequestRef = useRef(0);
      var strokeGif = typeof data.strokeGif === "string" ? data.strokeGif : "";
      var strokeable = !isWord && strokeGif.length > 0;
      // 宿主按 GIF 帧延迟算好了一整遍的时长，播完自动退回文字（不循环）
      var strokeDuration = typeof data.strokeDuration === "number" && data.strokeDuration > 0
        ? data.strokeDuration
        : 3200;
      function playStroke() {
        var token = strokeRequestRef.current + 1;
        strokeRequestRef.current = token;
        Promise.resolve(loadAsset(strokeGif))
          .then(function (url) {
            if (strokeRequestRef.current !== token) return;
            var stamp = Date.now();
            setStrokeUrl(url);
            setStrokeStamp(stamp);
            if (strokeTimer !== null) window.clearTimeout(strokeTimer);
            strokeTimer = window.setTimeout(function () {
              strokeTimer = null;
              setStrokeStamp(function (current) { return current === stamp ? null : current; });
            }, strokeDuration);
          })
          .catch(function () { /* 取不到 GIF 时保留文字，不显示破图 */ });
      }
      useEffect(function () {
        return function () {
          strokeRequestRef.current += 1;
          if (strokeTimer !== null) {
            window.clearTimeout(strokeTimer);
            strokeTimer = null;
          }
        };
      }, []);
      return h("article", null,
        h("section", { className: "dzd-card" },
          h("header", { className: "dzd-head" + (isWord ? " dzd-head--word" : "") },
            isWord
              ? h("div", { className: "dzd-word" },
                h("span", { className: "dzd-word-text" }, name),
                inlineTraditional.length > 0
                  ? h("span", { className: "dzd-word-trad" }, "（" + inlineTraditional.join(" ") + "）")
                  : null,
              )
              : h("div", { className: "dzd-glyph" + (strokeStamp !== null ? " dzd-glyph--playing" : "") },
                // 只有真的有笔顺动画才显示左上角圆钮；没有就干脆不挂角标（读音用右边的喇叭）
                strokeable
                  ? h("button", {
                    type: "button",
                    className: "dzd-play",
                    title: strokeStamp === null ? "播放笔顺动画" : "重播笔顺动画",
                    onClick: playStroke,
                  }, strokeStamp === null ? playIcon() : strokeIcon())
                  : null,
                strokeStamp !== null
                  ? h("img", {
                    key: "gif-" + strokeStamp,
                    className: "dzd-glyph-img",
                    src: strokeUrl,
                    alt: name,
                  })
                  : h("span", { className: "dzd-glyph-char" }, name),
              ),
            h("div", { className: "dzd-readings" },
              readingsRow("拼音", "dzd-py", pinyinValues),
              readingsRow("注音", "dzd-zy", zhuyinValues),
            ),
          ),
          meta.length > 0
            ? h("div", { className: "dzd-meta" }, meta.map(function (item, index) {
              return h("span", { className: "dzd-meta-item", key: index },
                h("span", { className: "dzd-label" }, item.label),
                h("span", {
                  className: "dzd-meta-value" + (item.label === "部首" ? " dzd-meta-value--big" : ""),
                }, item.value));
            }))
            : null,
          hasVariants
            ? h("div", { className: "dzd-variants" },
              listedTraditional.length > 0 ? h("span", { className: "dzd-label" }, "繁体") : null,
              listedTraditional.length > 0
                ? h("span", { className: "dzd-variant-chars" }, listedTraditional.join(" "))
                : null,
              variantChars.length > 0 ? h("span", { className: "dzd-label" }, "异体") : null,
              variantChars.length > 0
                ? h("span", { className: "dzd-variant-chars" }, variantChars.join(" "))
                : null,
            )
            : null,
        ),
        sections.length > 0
          ? sections.map(function (section) {
            return h(Section, { key: section.id || section.title, section: section, name: name });
          })
          : h("div", { className: "dzd-hint" }, "这一条没有可显示的释义栏目。"),
        h("footer", { className: "dzd-foot" },
          h("a", { href: data.url, target: "_blank", rel: "noreferrer" }, "在汉典中打开 ↗"),
          h("span", null, "来源：汉典 zdic.net"),
        ),
      );
    }

    /** 侧边栏里的汉典面板。 */
    function ZdicPanel(props) {
      var useStateFn = useState;
      var queryPair = useStateFn("");
      var query = queryPair[0];
      var setQuery = queryPair[1];
      var statePair = useStateFn({ status: "idle", data: null, error: "" });
      var state = statePair[0];
      var setState = statePair[1];
      var selectPair = useStateFn(readSelectOn);
      var selectOn = selectPair[0];
      var setSelectOn = selectPair[1];
      var fontPair = useStateFn(readFontSize);
      var storedFont = fontPair[0];
      var fontSize = typeof storedFont === "number" && isFinite(storedFont) ? storedFont : null;
      var setFontSize = fontPair[1];
      var abortRef = useRef(null);
      var runSearchRef = useRef(null);
      var lastIncomingRef = useRef(0);


      useEffect(function () {
        return function () {
          if (abortRef.current !== null) {
            try { abortRef.current.abort(); } catch { /* 已结束 */ }
          }
        };
      }, []);

      var runSearch = function (raw) {
        var word = String(raw === undefined || raw === null ? "" : raw).trim();
        if (word === "") return;
        setQuery(word);
        if (abortRef.current !== null) {
          try { abortRef.current.abort(); } catch { /* 已结束 */ }
        }
        var controller = typeof AbortController === "function" ? new AbortController() : null;
        abortRef.current = controller;
        setState({ status: "loading", data: null, error: "" });
        Promise.resolve()
          .then(function () { return lookup(word); })
          .then(function (payload) {
            if (controller !== null && controller.signal.aborted) return;
            if (payload !== null && payload !== undefined && payload.ok === true) {
              setState({ status: "done", data: payload, error: "" });
              return;
            }
            setState({
              status: "error",
              data: null,
              error: payload && payload.error ? payload.error : "查询失败",
            });
          })
          .catch(function (error) {
            if (controller !== null && controller.signal.aborted) return;
            setState({
              status: "error",
              data: null,
              error: "请求失败：" + (error && error.message ? error.message : String(error)),
            });
          });
      };

      runSearchRef.current = runSearch;

      // 订阅「划词」广播：先订阅再补查一次，面板刚被划词唤起时也不漏掉那一次。
      useEffect(function () {
        var handle = function (word, seq) {
          if (seq === lastIncomingRef.current) return;
          lastIncomingRef.current = seq;
          if (runSearchRef.current !== null && word !== "") runSearchRef.current(word);
        };
        var unsubscribe = subscribeWord(handle);
        if (selectionBus.seq > 0 && selectionBus.seq !== lastIncomingRef.current) {
          lastIncomingRef.current = selectionBus.seq;
          if (runSearchRef.current !== null && selectionBus.word !== "") runSearchRef.current(selectionBus.word);
        }
        return function () {
          unsubscribe();
        };
      }, []);

      var onSubmit = function (event) {
        if (event && event.preventDefault) event.preventDefault();
        runSearch(query);
      };

      var busy = state.status === "loading";

      var stepFont = function (delta) {
        // 从存储里取最新值：连点两下时也不会因为闭包里的旧值只动一格。
        var stored = readFontSize();
        var current = stored === null ? appearanceFontSize() : stored;
        var next = Math.max(FONT_MIN, Math.min(FONT_MAX, Math.round(current) + delta));
        setFontSize(next);
        writeFontSize(next);
      };
      var resetFont = function () {
        setFontSize(null);
        writeFontSize(null);
      };
      var rootStyle = fontSize === null ? undefined : { "--dzd-base": fontSize + "px" };
      var fontLabel = String(Math.round(fontSize === null ? appearanceFontSize() : fontSize));

      return h("div", { className: "dzd", style: rootStyle },
        h("form", { className: "dzd-search", onSubmit: onSubmit },
          h("input", {
            className: "dzd-input",
            value: query,
            placeholder: "输入汉字或词语，回车查询",
            spellCheck: false,
            autoComplete: "off",
            autoCorrect: "off",
            autoCapitalize: "off",
            onChange: function (event) { setQuery(event.target.value); },
          }),
          h("button", { type: "submit", className: "dzd-submit", disabled: busy },
            busy ? "…" : "查"),
        ),
        h("div", { className: "dzd-tools" },
          h("label", {
            className: "dzd-toggle",
            title: "在页面任意位置用左键选中 1–8 个汉字，右侧边栏会自动打开并显示读音释义",
          },
            h("input", {
              type: "checkbox",
              checked: selectOn === true,
              onChange: function (event) {
                var next = event.target.checked === true;
                setSelectOn(next);
                writeSelectOn(next);
              },
            }),
            "选中字词自动查",
          ),
          h("div", { className: "dzd-font" },
            h("button", {
              type: "button",
              className: "dzd-font-btn",
              title: "缩小字号",
              onClick: function () { stepFont(-1); },
            }, "A−"),
            h("button", {
              type: "button",
              className: "dzd-font-value" + (fontSize === null ? "" : " dzd-font-value--custom"),
              title: fontSize === null ? "跟随外观设置，点击固定当前字号" : "已自定义，点击恢复跟随外观设置",
              onClick: resetFont,
            }, fontLabel),
            h("button", {
              type: "button",
              className: "dzd-font-btn",
              title: "放大字号",
              onClick: function () { stepFont(1); },
            }, "A+"),
          ),
        ),
        h("div", { className: "dzd-body" },
          state.status === "idle"
            ? h("div", { className: "dzd-hint" },
              "输入一个字、一个词或一条成语。例：汉、成语、龘。",
              h("br"),
              "也可以直接在页面上用左键选中字词，右侧边栏会自动查。",
              h("br"),
              "释义取自汉典（zdic.net），界面内不跳转。")
            : null,
          state.status === "loading" ? h("div", { className: "dzd-loading" }, "正在查汉典…") : null,
          state.status === "error" ? h("div", { className: "dzd-error" }, state.error) : null,
          state.status === "done" && state.data !== null ? h(Entry, { key: state.data.url || state.data.word, data: state.data }) : null,
        ),
      );
    }

    function mount(mountPoint) {
      var root = createRoot(mountPoint);
      root.render(h(ZdicPanel));
      return function () { root.unmount(); };
    }

    return { mount: mount, ZdicPanel: ZdicPanel };
  }

  export function mountZdic(mountPoint, runtime) {
    return makeClient(runtime || {}).mount(mountPoint);
  }

  export {
    readSelectOn,
    writeSelectOn,
    publishWord,
    subscribeWord,
    looksLikeWord,
    readSelectedWord,
    readFontSize,
    writeFontSize,
    appearanceFontSize,
  };
