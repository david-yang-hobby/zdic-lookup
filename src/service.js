/* 汉典查字 · 抓取与解析服务层
 * 解析逻辑逐行移植自 dsh-zdic/lib/index.js。仅将 Node 宿主的 fetch/路由替换为
 * Obsidian 的 requestUrl 传输（由 main.js 注入）；结果结构与错误文案保持不变。
 */

let requestBinary = null

/** 注入二进制请求器：async (url, { headers, timeout }) => { status, headers, arrayBuffer } */
export function setZdicTransport(fn) {
  requestBinary = fn
}

function requireTransport() {
  if (requestBinary === null) throw new Error('尚未配置汉典请求传输')
  return requestBinary
}

const ORIGIN = 'https://www.zdic.net'
const MAX_WORD_LENGTH = 24
const CACHE_TTL = 6 * 60 * 60 * 1000
const CACHE_MAX = 200
const REQUEST_TIMEOUT = 15000

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) ' +
  'Chrome/120.0.0.0 Safari/537.36'

/** 音频代理只允许这些域名，避免变成任意 URL 的转发器。 */
const ALLOWED_ASSET_HOSTS = new Set(['img.zdic.net'])

/** 这些栏目要么是图片墙（字源字形），要么要二次联网（百科），面板里不展示。 */
const SKIP_SECTIONS = new Set(['wikt', 'wiki', 'zyzx'])

const NAMED_ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ensp: ' ', emsp: ' ',
  thinsp: ' ', middot: '·', hellip: '…', mdash: '—', ndash: '–', minus: '−',
  ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’', laquo: '«', raquo: '»',
  times: '×', divide: '÷', deg: '°', plusmn: '±', frac12: '½', sect: '§', para: '¶',
  bull: '•', prime: '′', Prime: '″', copy: '©', reg: '®', trade: '™',
  euro: '€', pound: '£', yen: '¥', cent: '¢', micro: 'µ', sup2: '²', sup3: '³',
  iexcl: '¡', iquest: '¿', shy: '', dagger: '†', permil: '‰',
}

const cache = new Map()

/** HTML 实体解码（数字引用 + 常见命名实体；未知实体原样保留）。 */
function decodeEntities(input) {
  if (input.indexOf('&') < 0) return input
  return input
    .replace(/&#x([0-9a-f]+);/gi, (whole, hex) => safeCodePoint(parseInt(hex, 16), whole))
    .replace(/&#(\d+);/g, (whole, dec) => safeCodePoint(parseInt(dec, 10), whole))
    .replace(/&([a-z][a-z0-9]*);/gi, (whole, name) => {
      const hit = NAMED_ENTITIES[name]
      return hit === undefined ? whole : hit
    })
}

function safeCodePoint(code, fallback) {
  try {
    return String.fromCodePoint(code)
  } catch {
    return fallback
  }
}

/** 去掉标签后的单行文本。 */
function plainText(html) {
  return decodeEntities(String(html).replace(/<[^>]*>/g, ''))
    .replace(/[\s\u00a0]+/g, ' ')
    .trim()
}

/** plainText 之后再做一点汉典特有的清理：引号内侧的空格（原文用 span 隔开）。 */
function tidyText(html) {
  return plainText(html)
    .replace(/“\s+/g, '“')
    .replace(/\s+”/g, '”')
    .replace(/（\s+/g, '（')
    .replace(/\s+）/g, '）')
}

const BLOCK_END = /<\/(?:p|div|li|h[1-6]|dt|dd|tr|blockquote|ol|ul|section|article|header|footer|figure|figcaption|table|caption|pre|address)>/gi

/**
 * 一段 HTML → 若干行纯文本。
 * 块级标签当作软换行，行内标签连写（汉典的正文基本都是这种形状）。
 */
function toLines(html) {
  const text = String(html)
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<img\b[^>]*>/gi, '')
    .replace(/<button\b[\s\S]*?<\/button>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(BLOCK_END, '\n')
    .replace(/<\/(span|a|cite|em|strong|small|b|i|sup|sub|code)>/gi, '$& ')
    .replace(/<[^>]*>/g, '')

  const lines = []
  for (const raw of decodeEntities(text).split('\n')) {
    const line = raw.replace(/[\s\u00a0]+/g, ' ').trim()
    if (line === '') continue
    if (/^(反馈|反馈纠错|我要反馈|展开|收起)$/.test(line)) continue
    lines.push(line)
    if (lines.length >= 400) break
  }
  return lines
}

/**
 * 按 `</section>` 深度切片，取出每个 `section.dict-section`。
 * 汉典的「详细解释」里嵌着 `<section class="xxjs-pos-section">`，
 * 简单的首个 `</section>` 会切在半截上，所以这里要数层数。
 */
function extractSections(html) {
  const sections = []
  const tag = /<section\b([^>]*)>|<\/section>/gi
  let depth = 0
  let current = null
  let match
  while ((match = tag.exec(html)) !== null) {
    const attrs = match[1]
    if (attrs !== undefined) {
      if (depth === 0 && /\bdict-section\b/.test(attrs)) {
        const id = (attrs.match(/\bid="([^"]*)"/) || [])[1] || ''
        const title = (attrs.match(/\bdata-section="([^"]*)"/) || [])[1] || ''
        if (!SKIP_SECTIONS.has(id)) current = { id, title, from: tag.lastIndex }
      }
      depth += 1
    } else {
      depth -= 1
      if (current !== null && depth === 0) {
        const inner = html.slice(current.from, match.index)
        sections.push({
          id: current.id,
          title: current.title,
          lines: sectionLines(inner),
          items: extractSenseItems(current.id, inner),
        })
        current = null
      }
      if (depth < 0) depth = 0
    }
  }
  return sections.filter(section => section.lines.length > 0)
}

/** 取某个 class 的元素内文（只用单层，足够应付汉典的扁平结构）。 */
function pickClass(html, tag, className) {
  const pattern = new RegExp('<' + tag + '[^>]*class="' + className + '"[^>]*>([\\s\\S]*?)<\\/' + tag + '>', 'i')
  const match = pattern.exec(html)
  return match ? plainText(match[1]) : ''
}

/**
 * 释义条目：基本解释是「1..N 义项 + 例如」，详细解释是「按词性分组 + 书证」。
 * 结构化之后面板才能排成截图里的编号列表，而不是糊成一行的文本。
 */
function extractSenseItems(sectionId, html) {
  if (sectionId === 'jbjs') return extractBasicItems(html)
  if (sectionId === 'xxjs') return extractDetailItems(html)
  return []
}

function extractBasicItems(html) {
  const items = []
  const pattern = /<li[^>]*class="jbjs-item"[^>]*>([\s\S]*?)<\/li>/gi
  let match
  while ((match = pattern.exec(html)) !== null) {
    const inner = match[1]
    const def = tidyText(pickClass(inner, 'span', 'jbjs-item__def'))
    if (def === '') continue
    items.push({
      def,
      egLabel: pickClass(inner, 'span', 'jbjs-item__eg-label'),
      eg: tidyText(pickClass(inner, 'span', 'jbjs-item__eg')),
      pos: '',
      citations: [],
    })
  }
  return items
}

function extractDetailItems(html) {
  const items = []
  const source = String(html)
  const groups = source.split(/<section class="xxjs-pos-section"/)
  // 词语页没有词性分组，条目直接挂在 sense-group 下，这时整段当一个组
  const chunksList = groups.length > 1 ? groups.slice(1) : [source]
  for (const group of chunksList) {
    const pos = pickClass(group, 'span', 'xxjs-pos-badge')
    // 按条目切段：条目里嵌着书证的 <li>，正则直接找 </li> 会切在半截上
    const chunks = group.split(/<li[^>]*class="xxjs-item"[^>]*>/)
    for (let chunkIndex = 1; chunkIndex < chunks.length; chunkIndex += 1) {
      const inner = chunks[chunkIndex]
      const def = tidyText(pickClass(inner, 'div', 'xxjs-item__def'))
      if (def === '') continue
      const citations = []
      const citePattern = /<span class="xxjs-citation__text">([\s\S]*?)<\/span>\s*<span class="xxjs-citation__dash">[^<]*<\/span>\s*<cite class="xxjs-citation__source">([\s\S]*?)<\/cite>/gi
      let citeMatch
      while ((citeMatch = citePattern.exec(inner)) !== null) {
        citations.push({ text: tidyText(citeMatch[1]), source: tidyText(citeMatch[2]) })
      }
      items.push({
        def,
        egLabel: '',
        eg: '',
        pos,
        citations,
        english: tidyText(pickClass(inner, 'span', 'xxjs-english__text')),
      })
    }
  }
  return items
}

/** 一个栏目的正文：去掉标题行与页脚「反馈」，再文本化。 */
function sectionLines(html) {
  return toLines(
    String(html)
      .replace(/<header class="dict-section__header"[\s\S]*?<\/header>/i, '')
      .replace(/<div class="dict-section__footer"[\s\S]*?<\/div>/i, '')
      .replace(/<div class="dict-section__footer"[\s\S]*?<\/section>/i, ''),
  )
}

/** 卡头里的「拼音 / 注音 / 部首 …」：标签在 meta-badge，值在 meta-value 或 meta-radical。 */
function extractMeta(article) {
  const meta = []
  const seen = new Set()
  const row = /<span class="meta-badge"[^>]*>([^<]*)<\/span>\s*(?:<a[^>]*class="meta-radical"[^>]*>([^<]*)<\/a>|<span[^>]*class="meta-value[^"]*"[^>]*>([^<]*)<\/span>)/gi
  let match
  while ((match = row.exec(article)) !== null) {
    const label = plainText(match[1])
    const value = plainText(match[2] !== undefined && match[2] !== null ? match[2] : match[3])
    if (label === '' || value === '') continue
    if (label === '拼音' || label === '注音') continue
    const key = label + '\u0000' + value
    if (seen.has(key)) continue
    seen.add(key)
    meta.push({ label, value })
  }
  return meta
}

/** 繁体 / 异体：按分节徽章把 variant-link 的 title 归到各自名下。 */
function extractVariants(article) {
  const start = article.search(/class="char-card__variants"/)
  if (start < 0) return { traditional: [], variants: [] }
  const chunks = article.slice(start).split(/<span class="meta-badge"[^>]*>(繁体|异体)<\/span>/)
  const traditional = []
  const variants = []
  for (let index = 1; index + 1 < chunks.length; index += 2) {
    const label = chunks[index]
    const block = chunks[index + 1]
    const titles = []
    const link = /class="variant-link"[^>]*title="([^"]*)"/gi
    let match
    while ((match = link.exec(block)) !== null) {
      const title = plainText(match[1])
      if (title !== '' && !titles.includes(title)) titles.push(title)
    }
    if (label === '繁体') traditional.push(...titles)
    else variants.push(...titles)
  }
  return { traditional, variants }
}

/**
 * 词语页没有 char-card 的繁体块，繁体写在词头后面的括号里：
 * <span class="word-headword-variant">（<a title="繁体字形">古文觀止</a>）</span>
 */
function extractWordVariants(article) {
  const match = /<span class="word-headword-variant">([\s\S]*?)<\/span>/i.exec(article)
  if (match === null) return { traditional: [] }
  const traditional = []
  const link = /<a[^>]*title="繁体字形"[^>]*>([\s\S]*?)<\/a>/gi
  let found
  while ((found = link.exec(match[1])) !== null) {
    const text = plainText(found[1])
    if (text !== '' && !traditional.includes(text)) traditional.push(text)
  }
  return { traditional }
}

/**
 * 词语页每个释义栏的第一行都是「词 拼音 注音」的回声，和卡片头重复，
 * 只在这一行与头部完全一致时删掉，避免误伤正常释义。
 */
function stripEchoLine(lines, word, echo) {
  if (lines.length === 0) return lines
  const first = lines[0].replace(/\s+/g, ' ').trim()
  if (first === word) return lines.slice(1)
  if (echo !== '' && first === echo.replace(/\s+/g, ' ').trim()) return lines.slice(1)
  return lines
}

/** 从一段 HTML 里取出 data-audio 的多个 mp3 地址。 */
function audioList(inner) {
  const match = /data-audio="([^"]+)"/i.exec(inner)
  if (match === null) return []
  return decodeEntities(match[1])
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item !== '')
    // 词语页给的链接偶尔是协议相对的 //img.zdic.net/…，浏览器里要补成 https
    .map((item) => (item.startsWith('//') ? 'https:' + item : item))
}

/**
 * 多音字会有好几个「拼音 / 注音」行（隹 → zhuī / cuī / wéi），
 * 按出现顺序配对成一条条读音。
 */
function extractReadings(article) {
  const pinyins = []
  const zhuyins = []
  let match
  const pyRe = /<span class="meta-pinyin">([\s\S]*?)<\/span>/gi
  while ((match = pyRe.exec(article)) !== null) {
    pinyins.push({ text: plainText(match[1]), audio: audioList(match[1]) })
  }
  const zyRe = /<span class="meta-zhuyin">([\s\S]*?)<\/span>/gi
  while ((match = zyRe.exec(article)) !== null) {
    zhuyins.push({ text: plainText(match[1]), audio: audioList(match[1]) })
  }
  const readings = []
  const count = Math.max(pinyins.length, zhuyins.length)
  for (let index = 0; index < count; index += 1) {
    const py = pinyins[index] || { text: '', audio: [] }
    const zy = zhuyins[index] || { text: '', audio: [] }
    if (py.text === '' && zy.text === '') continue
    readings.push({ pinyin: py.text, zhuyin: zy.text, audio: { pinyin: py.audio, zhuyin: zy.audio } })
  }
  return readings
}

/**
 * 汉典页面 → 词条对象。
 * @param word 查询词（回显用）
 * @param html 页面 HTML
 */
export function parseZdicPage(word, html) {
  const page = String(html)
  const articleMatch = /<article[^>]*class="char-card"[\s\S]*?<\/article>/i.exec(page)
  const article = articleMatch === null ? '' : articleMatch[0]

  const sections = extractSections(page)
  if (article === '' && sections.length === 0) {
    return { ok: false, reason: 'not-found', error: '汉典未收录「' + word + '」' }
  }

  const headword =
    plainText((/<div class="char-meta"[^>]*\bcontent="([^"]*)"/i.exec(article) || [])[1] || '') ||
    plainText((/<span class="dict-section__char"[^>]*>([\s\S]*?)<\/span>/i.exec(article) || [])[1] || '') ||
    word

  const unicode = plainText((/<meta itemprop="termCode" content="([^"]*)"/i.exec(article) || [])[1] || '')
  // 笔顺动画：汉字卡片的 <img id="glyph-img" data-gif="…/kai/jbh/<码位>.gif">
  const glyphTag = (/<img[^>]*id="glyph-img"[^>]*>/i.exec(article) || [])[0] || ''
  const strokeGif = (/data-gif="([^"]*)"/i.exec(glyphTag) || [])[1] || ''
  const charVariants = extractVariants(article)
  const wordVariants = extractWordVariants(article)
  const traditional = wordVariants.traditional.concat(charVariants.traditional).filter((item, index, list) => {
    return list.indexOf(item) === index
  })
  const variants = charVariants.variants
  const readings = extractReadings(article)
  const echo = readings.length > 0 ? word + ' ' + readings[0].pinyin + ' ' + readings[0].zhuyin : ''
  const shownSections = sections.map((section) => ({ ...section, lines: stripEchoLine(section.lines, word, echo) }))

  return {
    ok: true,
    word,
    headword,
    pinyin: readings.length > 0 ? readings[0].pinyin : '',
    zhuyin: readings.length > 0 ? readings[0].zhuyin : '',
    readings,
    strokeGif,
    audio: {
      pinyin: readings.length > 0 ? readings[0].audio.pinyin : [],
      zhuyin: readings.length > 0 ? readings[0].audio.zhuyin : [],
    },
    unicode,
    meta: extractMeta(article),
    traditional,
    variants,
    sections: shownSections,
    url: ORIGIN + '/hans/' + encodeURIComponent(word),
    source: '汉典 zdic.net',
  }
}

/** 抓一页。返回 { status, html }；超时/网络错误向上抛。 */
async function fetchPage(word) {
  const response = await requireTransport()(ORIGIN + '/hans/' + encodeURIComponent(word), {
    headers: {
      'user-agent': USER_AGENT,
      accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'accept-language': 'zh-CN,zh;q=0.9,en;q=0.6',
    },
    timeout: REQUEST_TIMEOUT,
  })
  return { status: response.status, html: new TextDecoder().decode(new Uint8Array(response.arrayBuffer)) }
}

function cacheGet(word) {
  const hit = cache.get(word)
  if (hit === undefined) return undefined
  if (Date.now() - hit.at > CACHE_TTL) {
    cache.delete(word)
    return undefined
  }
  // 触碰一下，让 Map 保持「最近使用在后」的顺序。
  cache.delete(word)
  cache.set(word, hit)
  return hit
}

function cacheSet(word, data) {
  cache.set(word, { at: Date.now(), data })
  while (cache.size > CACHE_MAX) {
    const oldest = cache.keys().next()
    if (oldest.done === true) break
    cache.delete(oldest.value)
  }
}

/** 查一个词：先看缓存，再抓汉典。 */
export async function lookupWord(rawWord) {
  const word = String(rawWord === undefined || rawWord === null ? '' : rawWord).trim()
  if (word === '') return { ok: false, error: '请给出要查的字或词' }
  if (Array.from(word).length > MAX_WORD_LENGTH) {
    return { ok: false, error: '最多查询 ' + MAX_WORD_LENGTH + ' 个字' }
  }
  const cached = cacheGet(word)
  if (cached !== undefined) return { ...cached.data, cached: true }

  let page
  try {
    page = await fetchPage(word)
  } catch (error) {
    const message = error && error.name === 'AbortError'
      ? '访问汉典超时（' + REQUEST_TIMEOUT / 1000 + ' 秒）'
      : '访问汉典失败：' + (error && error.message ? error.message : String(error))
    return { ok: false, error: message }
  }

  if (page.status === 404) return { ok: false, error: '汉典未收录「' + word + '」' }
  if (page.status < 200 || page.status >= 300) {
    return { ok: false, error: '汉典返回 HTTP ' + page.status }
  }

  let data
  try {
    data = parseZdicPage(word, page.html)
  } catch (error) {
    return { ok: false, error: '解析汉典页面失败：' + (error && error.message ? error.message : String(error)) }
  }
  if (data.ok !== true) return data
  if (data.strokeGif !== '' && Array.from(word).length === 1) {
    data.strokeDuration = await measureGif(data.strokeGif)
  }
  cacheSet(word, data)
  return { ...data, cached: false }
}

/** 读 GIF 的 Graphic Control Extension 帧延迟，累加出一遍动画的时长（毫秒）。失败返回 0。 */
function measureGif(rawUrl) {
  let target = null
  try {
    target = new URL(rawUrl)
  } catch {
    return 0
  }
  if (target.protocol !== 'https:' && target.protocol !== 'http:') return 0
  if (!ALLOWED_ASSET_HOSTS.has(target.hostname)) return 0
  return measureGifAsync(target)
}

async function measureGifAsync(target) {
  try {
    const response = await requireTransport()(target.href, {
      headers: { referer: ORIGIN + '/', 'user-agent': USER_AGENT },
      timeout: REQUEST_TIMEOUT,
    })
    if (response.status < 200 || response.status >= 300) return 0
    return gifDuration(new Uint8Array(response.arrayBuffer))
  } catch {
    return 0
  }
}

function gifDuration(bytes) {
  if (bytes.length < 14 || bytes[0] !== 0x47 || bytes[1] !== 0x49 || bytes[2] !== 0x46) return 0
  let total = 0
  // 跳过 Header(6) + Logical Screen Descriptor(7)
  let pos = 13
  const packed = bytes[10]
  if ((packed & 0x80) === 0x80) pos += 3 * Math.pow(2, (packed & 0x07) + 1)
  while (pos < bytes.length) {
    const block = bytes[pos]
    if (block === 0x21) {
      // Extension
      const label = bytes[pos + 1]
      pos += 2
      if (label === 0xF9 && bytes[pos] >= 4) {
        // Graphic Control Extension: 延迟是第 2、3 字节（小端，单位 10ms）
        const delay = bytes[pos + 2] | (bytes[pos + 3] << 8)
        total += delay * 10
      }
      pos = skipSubBlocks(bytes, pos)
      continue
    }
    if (block === 0x2C) {
      // Image Descriptor
      const localPacked = bytes[pos + 9]
      pos += 10
      if ((localPacked & 0x80) === 0x80) pos += 3 * Math.pow(2, (localPacked & 0x07) + 1)
      pos += 1 // LZW minimum code size
      pos = skipSubBlocks(bytes, pos)
      continue
    }
    if (block === 0x3B) break // Trailer
    pos += 1
  }
  return total
}

/** 跳过 GIF 数据子块（每块首字节是长度，0 结束），返回下一个块的起点。 */
function skipSubBlocks(bytes, pos) {
  let cursor = pos
  while (cursor < bytes.length) {
    const size = bytes[cursor]
    cursor += 1 + size
    if (size === 0) break
  }
  return cursor
}

export { gifDuration }
