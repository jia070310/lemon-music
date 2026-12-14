/**
 * MusicFree / BakaMusic 插件适配层
 * 协议参考：https://musicfree.catcat.work/plugin/introduction.html
 *           https://github.com/Zencok/BakaMusic/blob/main/docs/plugin-development.md
 * 落雪 / 澜音脚本仍走原运行时，本文件只识别 platform + getMediaSource/search 形态。
 */
import crypto from 'crypto'
import zlib from 'zlib'
import querystring from 'querystring'
import axios from 'axios'
import CryptoJS from 'crypto-js'
import * as cheerio from 'cheerio'
import { trackSourceAbort } from './sourceRequestScope.js'
import { assertPublicHttpUrl, createPinnedAgent, SafeHttpUrlError } from './safeHttpUrl.js'

const LEMON_QUALITYS = ['128k', '320k', 'flac', 'flac24bit', 'hires', 'atmos', 'atmos_plus', 'master']

const QUALITY_TO_PLUGIN = {
  '128k': ['128k', 'standard', 'low', '192k', '96k'],
  '320k': ['320k', 'high', '192k', 'standard'],
  flac: ['flac', 'super', 'high', '320k'],
  flac24bit: ['flac24bit', 'hires', 'flac', 'super'],
  hires: ['hires', 'flac24bit', 'flac', 'super'],
  atmos: ['atmos', 'dolby', 'flac', 'super'],
  atmos_plus: ['atmos_plus', 'atmos', 'dolby', 'super'],
  master: ['master', 'vinyl', 'hires', 'super'],
}

const PLUGIN_QUALITY_TO_LEMON = {
  low: '128k',
  standard: '128k',
  high: '320k',
  super: 'flac',
  '96k': '128k',
  '192k': '320k',
  dolby: 'atmos',
  vinyl: 'master',
}

const pluginStores = new Map()

export function unwrapMusicFreePlugin(exported) {
  if (!exported || typeof exported !== 'object') return null
  if (isMusicFreePlugin(exported)) return exported
  const def = exported.default
  if (def && typeof def === 'object' && isMusicFreePlugin(def)) return def
  return null
}

export function isMusicFreePlugin(exported) {
  if (!exported || typeof exported !== 'object') return false
  const platform = String(exported.platform || '').trim()
  if (!platform) return false
  return typeof exported.getMediaSource === 'function' || typeof exported.search === 'function'
}

export function musicFreePlatformKey(platform) {
  const name = String(platform || 'plugin').trim() || 'plugin'
  const hash = crypto.createHash('md5').update(name).digest('hex').slice(0, 8)
  return `mf${hash}`
}

function quotedAssign(text, key) {
  const re = new RegExp(
    `(?:(?:const|let|var)\\s+)?${key}\\s*[:=]\\s*['"\`]([^'"\`]{1,160})['"\`]`,
    'i',
  )
  const m = String(text || '').match(re)
  return m?.[1]?.trim() || ''
}

export function peekPluginMeta(script) {
  const text = String(script || '')
  const platformNameConst = quotedAssign(text, 'PLATFORM_NAME')
  const platformQuoted = quotedAssign(text, 'platform')
  let name = platformQuoted || platformNameConst
  if (!name && /platform\s*:\s*PLATFORM_NAME\b/.test(text) && platformNameConst) {
    name = platformNameConst
  }
  if (!name) {
    const rawName = quotedAssign(text, 'name')
    if (rawName && rawName !== 'API Key' && !/^key$/i.test(rawName)) name = rawName
  }
  return {
    name,
    version: quotedAssign(text, 'version'),
    author: quotedAssign(text, 'author'),
    homepage: quotedAssign(text, 'srcUrl') || quotedAssign(text, 'homepage'),
    description: quotedAssign(text, 'description'),
  }
}

export function tryParsePluginManifest(text, baseUrl = '') {
  const raw = String(text || '').trim()
  if (!raw.startsWith('{') && !raw.startsWith('[')) return null
  let data
  try { data = JSON.parse(raw) } catch { return null }
  const list = Array.isArray(data) ? data : data.plugins
  if (!Array.isArray(list) || !list.length) return null
  const entries = []
  for (const item of list) {
    const u = typeof item === 'string' ? item : (item?.url || item?.href || item?.src || '')
    if (!u) continue
    let href = ''
    try {
      href = new URL(String(u), baseUrl || undefined).href
    } catch {
      continue
    }
    if (!/^https?:\/\//i.test(href)) continue
    entries.push({
      url: href,
      name: typeof item === 'object' ? String(item.name || item.platform || '').trim() : '',
      version: typeof item === 'object'
        ? String(item.version || item.currentVersion || '').trim()
        : '',
      author: typeof item === 'object' ? String(item.author || '').trim() : '',
    })
  }
  return entries.length ? entries : null
}

function toLemonQuality(key) {
  const k = String(key || '').trim()
  if (LEMON_QUALITYS.includes(k)) return k
  return PLUGIN_QUALITY_TO_LEMON[k] || ''
}

function qualitiesToTry(lemonQuality) {
  const q = String(lemonQuality || '128k')
  return [...new Set([q, ...(QUALITY_TO_PLUGIN[q] || []), 'super', 'high', 'standard', '320k', '128k'])]
}

export function normalizeMusicFreeSources(plugin) {
  const name = String(plugin?.platform || '插件').trim() || '插件'
  const key = musicFreePlatformKey(name)
  const declared = Array.isArray(plugin.supportedQualities)
    ? plugin.supportedQualities.map(toLemonQuality).filter((q) => LEMON_QUALITYS.includes(q))
    : []
  const qualitys = declared.length ? [...new Set(declared)] : ['128k', '320k', 'flac']
  const actions = ['musicUrl']
  if (typeof plugin.getLyric === 'function') actions.push('lyric')
  actions.push('pic')
  return {
    [key]: {
      name,
      type: 'music',
      actions,
      qualitys,
      searchable: typeof plugin.search === 'function',
    },
  }
}

function toMusicItem(info = {}, platformName = '') {
  if (info.mfItem && typeof info.mfItem === 'object') {
    return { platform: platformName, ...info.mfItem }
  }
  const music = info.musicInfo && typeof info.musicInfo === 'object' ? info.musicInfo : info
  if (music.mfItem && typeof music.mfItem === 'object') {
    return { platform: platformName, ...music.mfItem }
  }
  const id = String(music.id || music.songId || music.songmid || music.hash || music.copyrightId || '')
  return {
    id,
    platform: platformName || music.platform || '',
    title: music.title || music.name || '',
    artist: music.artist || music.singer || '',
    album: music.album || music.albumName || '',
    artwork: music.artwork || music.img || music.picUrl || '',
    duration: Number(music.duration) || 0,
    ...music,
  }
}

function typesFromItem(item) {
  const q = item?.qualities
  const keys = q && typeof q === 'object'
    ? Object.keys(q)
    : ['128k', '320k']
  const types = []
  const seen = new Set()
  for (const raw of keys) {
    const type = toLemonQuality(raw) || (LEMON_QUALITYS.includes(raw) ? raw : '')
    if (!type || seen.has(type)) continue
    seen.add(type)
    const size = q?.[raw]?.size
    types.push(size ? { type, size: String(size) } : { type })
  }
  if (!types.length) types.push({ type: '128k' }, { type: '320k' })
  return types
}

function formatInterval(sec) {
  const n = Number(sec)
  if (!Number.isFinite(n) || n <= 0) return ''
  const s = Math.round(n)
  const m = Math.floor(s / 60)
  const r = s % 60
  return `${m}:${String(r).padStart(2, '0')}`
}

function looksLikeMusicFreeAlbum(item) {
  if (!item || typeof item !== 'object') return false
  if (item.extra?.bookContainer || item.extra?.isAudio === false) return true
  const works = Number(item.worksNum || item.trackCount || item.tracksCount || 0)
  if (works > 0 && !(Number(item.duration) > 0)) return true
  return false
}

export function mapMusicFreeSearchItem(item, sourceKey, platformName) {
  if (!item || typeof item !== 'object') return null
  const id = String(item.id || item.mid || item.songmid || '')
  if (!id) return null
  const types = typesFromItem(item)
  let albumId = String(item.albumId || item.extra?.bookId || '')
  // 专辑/听书容器：补齐 albumId，供前端拆成书卡片
  if (!albumId && looksLikeMusicFreeAlbum(item)) albumId = id
  const mfItem = {
    ...item,
    platform: item.platform || platformName,
    ...(albumId ? { albumId } : {}),
  }
  return {
    id,
    name: item.title || item.name || '',
    singer: item.artist || item.singer || '',
    album: item.album || item.title || '',
    albumName: item.album || item.title || '',
    albumId: albumId || undefined,
    interval: formatInterval(item.duration),
    duration: item.duration || 0,
    source: sourceKey,
    songId: id,
    songmid: id,
    hash: item.hash || id,
    img: item.artwork || item.picUrl || '',
    picUrl: item.artwork || item.picUrl || '',
    types,
    qualitys: types.map((t) => t.type),
    mfItem,
  }
}

export function mapMusicFreeSearchResult(result, sourceKey, platformName, limit = 30, page = 1) {
  const list = Array.isArray(result?.data) ? result.data : []
  const mapped = list.map((item) => mapMusicFreeSearchItem(item, sourceKey, platformName)).filter(Boolean)
  const isEnd = result?.isEnd !== false
  const pageSize = Math.max(1, Number(limit) || 30)
  const pageNum = Math.max(1, Number(page) || 1)
  // 未知总数时用「当前页 + 1」表示还可翻，避免假 allPage=99 刷出大量空页
  const shortOrEmpty = mapped.length < pageSize
  const allPage = (isEnd || shortOrEmpty)
    ? Math.max(1, mapped.length ? pageNum : pageNum - 1)
    : pageNum + 1
  return {
    list: mapped,
    allPage,
    total: isEnd || shortOrEmpty
      ? Math.max(0, (pageNum - 1) * pageSize + mapped.length)
      : pageNum * pageSize + 1,
  }
}

async function lyricFromPlugin(plugin, musicItem) {
  if (typeof plugin.getLyric !== 'function') return null
  const lyric = await plugin.getLyric(musicItem)
  if (lyric == null) return null
  if (typeof lyric === 'string') return { lyric }
  const text = lyric.rawLrc || lyric.lyric || lyric.lrc || ''
  if (typeof text === 'string' && /^https?:\/\//i.test(text.trim())) {
    try {
      const resp = await getSafePluginAxios().get(text.trim(), { timeout: 15000, responseType: 'text' })
      return { lyric: String(resp.data || '') }
    } catch {
      return { lyric: '' }
    }
  }
  return { lyric: String(text || '') }
}

/**
 * 听书类 MusicFree 搜索常返回「整本书」（id === albumId，带封面），
 * 直接 getMediaSource 会因缺少章节 ID 失败。播放前展开为第一章。
 */
async function expandBookToChapterIfNeeded(plugin, musicItem, platformName) {
  if (!musicItem || typeof plugin?.getAlbumInfo !== 'function') return musicItem
  const id = String(musicItem.id || musicItem.songmid || musicItem.songId || '')
  const albumId = String(
    musicItem.albumId
    || musicItem.extra?.bookId
    || musicItem.extra?.albumId
    || '',
  )
  const looksLikeBook = Boolean(
    id
    && (
      (albumId && id === albumId)
      || musicItem.extra?.isAudio === false
      || musicItem.isAudio === false
    ),
  )
  if (!looksLikeBook) return musicItem

  const bookKey = albumId || id
  try {
    const result = await plugin.getAlbumInfo(
      {
        id: bookKey,
        albumId: bookKey,
        title: musicItem.title || musicItem.name || '',
        artist: musicItem.artist || musicItem.singer || '',
        artwork: musicItem.artwork || musicItem.img || musicItem.picUrl || '',
        platform: platformName,
        extra: musicItem.extra || {},
      },
      1,
    )
    const list = Array.isArray(result?.musicList)
      ? result.musicList
      : (Array.isArray(result?.list) ? result.list : [])
    const chapter = list.find((ch) => {
      const cid = String(ch?.id || '')
      return cid && cid !== bookKey
    }) || list[0]
    if (!chapter?.id) return musicItem
    return {
      ...musicItem,
      ...chapter,
      id: String(chapter.id),
      albumId: String(chapter.albumId || bookKey),
      title: chapter.title || musicItem.title || musicItem.name || '',
      artist: chapter.artist || musicItem.artist || musicItem.singer || '',
      artwork: chapter.artwork || musicItem.artwork || musicItem.img || '',
      platform: platformName || musicItem.platform || '',
      extra: {
        ...(musicItem.extra || {}),
        ...(chapter.extra || {}),
        bookId: bookKey,
      },
    }
  } catch {
    return musicItem
  }
}

export function createMusicFreeHandler(plugin) {
  const platformName = String(plugin.platform || '').trim()
  return async ({ action, info = {} }) => {
    const musicItem = toMusicItem(info, platformName)
    const quality = info.type || info.quality || '128k'

    if (action === 'musicUrl') {
      if (typeof plugin.getMediaSource !== 'function') throw new Error('该插件不支持获取播放链接')
      const playItem = await expandBookToChapterIfNeeded(plugin, musicItem, platformName)
      let lastErr = null
      for (const q of qualitiesToTry(quality)) {
        try {
          const result = await plugin.getMediaSource(playItem, q)
          const url = result?.url || (typeof result === 'string' ? result : '')
          if (url) {
            if (result && typeof result === 'object') return result
            return url
          }
        } catch (e) {
          lastErr = e
        }
      }
      throw lastErr || new Error('未获取到URL')
    }
    if (action === 'lyric') {
      const lyric = await lyricFromPlugin(plugin, musicItem)
      if (!lyric?.lyric) throw new Error('该插件未返回歌词')
      return lyric
    }
    if (action === 'pic') {
      const art = musicItem.artwork || musicItem.img || musicItem.picUrl
      if (art) return art
      if (typeof plugin.getMusicInfo === 'function') {
        const extra = await plugin.getMusicInfo(musicItem)
        if (extra?.artwork) return extra.artwork
      }
      throw new Error('该插件不支持获取封面')
    }
    throw new Error(`不支持的操作: ${action}`)
  }
}

function decodeEntities(str) {
  return String(str ?? '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
}

function createDayjsStub() {
  const wrap = (input) => {
    const d = input == null || input === '' ? new Date() : new Date(input)
    return {
      unix: () => Math.floor(d.getTime() / 1000),
      valueOf: () => d.getTime(),
      toDate: () => d,
      format: () => d.toISOString(),
    }
  }
  wrap.unix = (n) => wrap(Number(n) * 1000)
  return wrap
}

function createPakoStub() {
  return {
    inflate: (data) => zlib.inflateSync(Buffer.from(data)),
    deflate: (data) => zlib.deflateSync(Buffer.from(data)),
    ungzip: (data) => zlib.gunzipSync(Buffer.from(data)),
    gzip: (data) => zlib.gzipSync(Buffer.from(data)),
  }
}

function createStorage(pluginId) {
  const key = String(pluginId || 'default')
  if (!pluginStores.has(key)) pluginStores.set(key, new Map())
  const store = pluginStores.get(key)
  return {
    async getItem(k) {
      return store.has(k) ? store.get(k) : null
    },
    async setItem(k, v) {
      store.set(String(k), v)
    },
    async removeItem(k) {
      store.delete(k)
    },
  }
}

/** 把插件上游常见密钥/鉴权文案收成短提示 */
export function normalizePluginApiMessage(raw) {
  const msg = String(raw || '').trim()
  if (!msg) return ''
  if (/过期|expired/i.test(msg)) return '密钥已过期'
  if (/未填写|未配置|未提供|缺少|请.*填写|empty|missing|no\s*api\s*key|没有.*(密钥|key)/i.test(msg)) {
    return 'API无密钥'
  }
  if (/无效|非法|错误的?密钥|invalid.*key|wrong.*key|unauthorized|鉴权失败|授权失败/i.test(msg)) {
    return 'API 密钥无效'
  }
  return msg
}

function pluginResponseHasPayload(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return false
  if (Array.isArray(data.data) && data.data.length > 0) return true
  if (Array.isArray(data.list) && data.list.length > 0) return true
  if (Array.isArray(data.musicList) && data.musicList.length > 0) return true
  if (typeof data.url === 'string' && data.url.trim()) return true
  if (typeof data.rawLrc === 'string' && data.rawLrc.trim()) return true
  if (typeof data.cek === 'string' && data.cek.trim()) return true
  return false
}

/**
 * 识别插件接口里「失败但仍 200」的响应（如 密钥已过期），转成可抛出的文案。
 * 有实际业务数据时不拦截，避免误伤。
 */
export function extractPluginApiError(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return ''
  if (pluginResponseHasPayload(data)) return ''

  const msg = String(
    data.error || data.msg || data.message || data.errmsg || data.errMsg || '',
  ).trim()
  const errcode = Number(data.errcode ?? data.errCode ?? data.errno)
  const codeNum = Number(data.code)
  const failedByErrcode = Number.isFinite(errcode) && errcode !== 0
  const failedByCode = Number.isFinite(codeNum) && codeNum !== 0 && codeNum !== 200

  if (typeof data.error === 'string' && data.error.trim()) {
    return normalizePluginApiMessage(data.error.trim())
  }
  if ((failedByErrcode || failedByCode) && msg) {
    return normalizePluginApiMessage(msg)
  }
  if (msg && /密钥|API\s*Key|api.?key|未填写|未配置|过期|鉴权|授权|请.*填写/i.test(msg)) {
    return normalizePluginApiMessage(msg)
  }
  return ''
}

const AXIOS_REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])

export function resolveAxiosRequestUrl(config = {}) {
  const rawUrl = String(config.url || '').trim()
  const baseUrl = String(config.baseURL || '').trim()
  if (!rawUrl && !baseUrl) return ''
  // 对齐 Axios 内部 buildFullPath / combineURLs 语义（不拼接 config.params，避免发送时重复附加）
  const combined = axios.getUri({
    baseURL: baseUrl || undefined,
    url: rawUrl || undefined,
    ...(config.allowAbsoluteUrls !== undefined ? { allowAbsoluteUrls: config.allowAbsoluteUrls } : {}),
  })
  return String(combined || '').trim()
}

function stripCrossOriginAxiosHeaders(headers, fromUrl, toUrl) {
  if (!headers || typeof headers !== 'object') return headers
  try {
    if (new URL(fromUrl).origin === new URL(toUrl).origin) return headers
  } catch {}
  const plain = typeof headers.toJSON === 'function' ? headers.toJSON() : { ...headers }
  for (const key of Object.keys(plain)) {
    const low = key.toLowerCase()
    if (
      low === 'authorization'
      || low === 'cookie'
      || low === 'proxy-authorization'
      || low === 'host'
    ) {
      delete plain[key]
    }
  }
  return plain
}

function stripBodyAxiosHeaders(headers) {
  if (!headers || typeof headers !== 'object') return headers
  const plain = typeof headers.toJSON === 'function' ? headers.toJSON() : { ...headers }
  for (const key of Object.keys(plain)) {
    const low = key.toLowerCase()
    if (
      low === 'content-length'
      || low === 'content-type'
      || low === 'content-encoding'
      || low === 'content-language'
      || low === 'content-location'
    ) {
      delete plain[key]
    }
  }
  return plain
}

function assertAndSanitizeAxiosTransportOptions(config) {
  if (!config || typeof config !== 'object') return
  if (config.socketPath != null && config.socketPath !== '') {
    throw new Error('音源脚本禁止指定 socketPath 传输选项')
  }
  if (config.proxy !== undefined && config.proxy !== null && config.proxy !== false) {
    throw new Error('音源脚本禁止指定自定义 proxy 传输选项')
  }
  if (config.transport != null) {
    throw new Error('音源脚本禁止指定自定义 transport 传输选项')
  }
  if (config.lookup != null) {
    throw new Error('音源脚本禁止指定自定义 lookup 传输选项')
  }
  if (config.adapter !== undefined && config.adapter !== 'http') {
    throw new Error('音源脚本禁止覆盖自定义 adapter 传输选项')
  }
  if (config.httpVersion != null && Number(config.httpVersion) !== 1) {
    throw new Error('音源脚本禁止切换 HTTP/2 传输绕过校验')
  }
  if (config.beforeRedirect != null) {
    throw new Error('音源脚本禁止指定自定义 beforeRedirect 传输选项')
  }
  if (config.allowedSocketPaths != null) {
    throw new Error('音源脚本禁止指定 allowedSocketPaths 传输选项')
  }

  delete config.socketPath
  delete config.transport
  delete config.lookup
  delete config.httpVersion
  delete config.beforeRedirect
  delete config.allowedSocketPaths
  config.proxy = false
  config.adapter = 'http'
  config.maxRedirects = 0
}

export function createSafeAxiosInstance({ assertUrlFn = assertPublicHttpUrl, defaults = {} } = {}) {
  const MAX_REDIRECTS = 5
  const safeDefaults = defaults && typeof defaults === 'object' ? { ...defaults } : {}
  const instance = axios.create({
    ...safeDefaults,
    timeout: Number.isFinite(Number(safeDefaults.timeout)) ? Number(safeDefaults.timeout) : 15000,
    adapter: 'http',
    proxy: false,
    maxRedirects: 0,
    maxContentLength: 16 * 1024 * 1024,
    maxBodyLength: 16 * 1024 * 1024,
    validateStatus: typeof safeDefaults.validateStatus === 'function' ? safeDefaults.validateStatus : () => true,
  })
  // 覆写 instance.create，确保插件调用 axios.create() 创建的子实例同样受控
  instance.create = (childDefaults = {}) => createSafeAxiosInstance({
    assertUrlFn,
    defaults: childDefaults,
  })
  instance.interceptors.request.use(async (config) => {
    assertAndSanitizeAxiosTransportOptions(config)

    const targetUrl = resolveAxiosRequestUrl(config)
    let validated
    try {
      validated = await assertUrlFn(targetUrl)
    } catch (e) {
      const msg = e instanceof SafeHttpUrlError ? e.message : '不安全的请求地址'
      throw new Error(`音源脚本禁止访问该地址：${msg}`)
    }
    const urlObj = validated instanceof URL ? validated : new URL(String(validated))
    // 写回规范完整 URL 并清空 baseURL，确保校验目标与实际请求目标完全一致
    config.url = urlObj.href
    config.baseURL = undefined

    // 始终强制覆写 httpAgent 与 httpsAgent，防止调用方注入自定义 Agent 绕过 Pinned DNS
    const pinnedAgent = createPinnedAgent(validated)
    config.httpAgent = urlObj.protocol === 'http:' ? (pinnedAgent || undefined) : undefined
    config.httpsAgent = urlObj.protocol === 'https:' ? (pinnedAgent || undefined) : undefined
    config.maxRedirects = 0
    config.__lemonValidatedHref = urlObj.href

    const ctrl = new AbortController()
    config.signal = config.signal || ctrl.signal
    trackSourceAbort(() => {
      try { ctrl.abort() } catch {}
    })
    return config
  })
  instance.interceptors.response.use(async (response) => {
    const code = Number(response?.status) || 0
    const location = response?.headers?.location
    if (AXIOS_REDIRECT_STATUSES.has(code) && location) {
      const prevConfig = response.config || {}
      const hop = Number(prevConfig.__lemonRedirectCount) || 0
      if (hop >= MAX_REDIRECTS) {
        return Promise.reject(new Error('音源脚本请求重定向次数过多'))
      }
      const prevHref = prevConfig.__lemonValidatedHref || resolveAxiosRequestUrl(prevConfig)
      let nextHref
      try {
        nextHref = new URL(String(location), prevHref).href
      } catch {
        return Promise.reject(new Error('音源脚本重定向地址无效'))
      }
      const prevMethod = String(prevConfig.method || 'get').toLowerCase()
      const dropBody = (code === 303 && prevMethod !== 'get' && prevMethod !== 'head')
        || ((code === 301 || code === 302) && prevMethod === 'post')
      const nextMethod = dropBody ? 'get' : prevMethod
      let nextHeaders = stripCrossOriginAxiosHeaders(prevConfig.headers, prevHref, nextHref)
      if (dropBody) nextHeaders = stripBodyAxiosHeaders(nextHeaders)

      const nextConfig = {
        ...prevConfig,
        url: nextHref,
        baseURL: undefined,
        method: nextMethod,
        data: dropBody ? undefined : prevConfig.data,
        params: undefined,
        headers: nextHeaders,
        proxy: false,
        adapter: 'http',
        socketPath: undefined,
        transport: undefined,
        lookup: undefined,
        httpVersion: undefined,
        beforeRedirect: undefined,
        allowedSocketPaths: undefined,
        httpAgent: undefined,
        httpsAgent: undefined,
        __lemonRedirectCount: hop + 1,
      }
      return instance.request(nextConfig)
    }

    const errMsg = extractPluginApiError(response?.data)
    if (errMsg) {
      const err = new Error(errMsg)
      err.isPluginApiError = true
      return Promise.reject(err)
    }
    return response
  })
  return instance
}

let sharedSafePluginAxios = null
function getSafePluginAxios() {
  if (!sharedSafePluginAxios) sharedSafePluginAxios = createSafeAxiosInstance()
  return sharedSafePluginAxios
}

export function createPluginEnv(initialVariables = {}) {
  const userVariables = {
    ...(initialVariables && typeof initialVariables === 'object' ? initialVariables : {}),
  }
  return {
    os: process.platform,
    appVersion: '1.2.17',
    lang: 'zh-CN',
    userVariables,
    getUserVariables() {
      return { ...userVariables }
    },
    setUserVariables(next = {}) {
      if (!next || typeof next !== 'object') return
      for (const [k, v] of Object.entries(next)) {
        if (v == null) delete userVariables[k]
        else userVariables[k] = String(v)
      }
    },
  }
}

/**
 * 部分万象插件把 userVariables.toneId 写成全局 getToneId()（MusicFree 桌面端并无此全局）。
 * 发音人可选：未配置时返回空字符串，由插件后端自动适配。
 */
export function createMusicFreeUserVarHelpers(env) {
  const read = (key) => {
    try {
      const vars = env?.getUserVariables?.() || env?.userVariables || {}
      const v = vars?.[key]
      return v == null ? '' : String(v)
    } catch {
      return ''
    }
  }
  return {
    getToneId: () => read('toneId') || read('tone_id'),
    getApiKey: () => read('key') || read('apiKey') || read('api_key'),
  }
}

/** 插件沙箱 require 白名单（对齐 BakaMusic / MusicFree 常用包） */
export function createMusicFreeModules({ pluginId, assertUrlFn } = {}) {
  const ax = createSafeAxiosInstance(assertUrlFn ? { assertUrlFn } : {})
  return {
    axios: ax,
    cheerio: { ...cheerio, default: cheerio, load: cheerio.load },
    'crypto-js': CryptoJS,
    cryptojs: CryptoJS,
    qs: querystring,
    querystring,
    he: { decode: decodeEntities, encode: (s) => String(s ?? '') },
    dayjs: createDayjsStub(),
    pako: createPakoStub(),
    buffer: { Buffer },
    'big-integer': (n) => BigInt(n),
    '@react-native-cookies/cookies': {
      get: async () => ({}),
      set: async () => {},
      clearAll: async () => {},
    },
    'musicfree/storage': createStorage(pluginId),
  }
}
