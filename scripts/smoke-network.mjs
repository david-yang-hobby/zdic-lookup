/* 真实网络冒烟（可选）：用 Node fetch 模拟 Obsidian requestUrl 的返回形状，
 * 验证当前汉典页面仍能解析，笔顺 GIF 与读音 MP3 仍能经资源白名单取回。
 * 只读、不写任何数据；离线或汉典改版时会失败，这是有意义的信号。
 */
import * as service from '../src/service.js'
import { createObsidianTransport } from '../src/transport.js'
import * as assets from '../src/assets.js'

const headers = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'Accept-Language': 'zh-CN,zh;q=0.9',
}
async function requestUrl(params) {
  const response = await fetch(params.url, { method: params.method || 'GET', headers: { ...headers, ...(params.headers || {}) } })
  return { status: response.status, headers: Object.fromEntries(response.headers), arrayBuffer: await response.arrayBuffer() }
}
const transport = createObsidianTransport(requestUrl)
service.setZdicTransport(transport)
assets.setAssetTransport(transport)

let failed = false
for (const word of ['汉', '成语']) {
  const result = await service.lookupWord(word)
  if (!result.ok) {
    console.error(`✗ ${word}：${result.error}`)
    failed = true
    continue
  }
  const cached = await service.lookupWord(word)
  const durationOk = word === '汉' ? result.strokeDuration > 0 : true
  let strokeAsset = '不适用'
  if (result.strokeGif) {
    const url = await assets.loadAsset(result.strokeGif)
    strokeAsset = 'GIF ✓'
    URL.revokeObjectURL(url)
  }
  let audioAsset = '无音频'
  const firstAudio = result.audio && result.audio.pinyin && result.audio.pinyin[0]
  if (firstAudio) {
    const url = await assets.loadAsset(firstAudio)
    audioAsset = 'MP3 ✓'
    URL.revokeObjectURL(url)
  }
  console.log(`✓ ${word}：${result.pinyin} ${result.zhuyin}，${result.sections.length} 个栏目，笔顺 ${result.strokeDuration || 0}ms，${strokeAsset}，${audioAsset}，第二次 cached=${cached.cached}`)
  if (cached.cached !== true || !durationOk) {
    console.error(`  ✗ 预期第二次 cached=true${word === '汉' ? ' 且笔顺时长大于 0' : ''}`)
    failed = true
  }
}
assets.clearAssetCache()
process.exitCode = failed ? 1 : 0
