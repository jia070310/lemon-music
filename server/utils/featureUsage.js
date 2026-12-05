/**
 * 功能使用计数 + 播放/下载结果 + 访问端形态，供日活心跳附带上报。
 * 更具体的路径须排在通用前缀（如 /library）之前。
 *
 * 客户端标识（柠檬 API）：
 *   优先读请求头 X-Lemon-Client（也可 X-Client-Id / ?client=）
 *   推荐值：web / lemon-music-ios / lmplayer；自定义用小写 slug（如 lemusic）
 *
 * Subsonic：访问 /rest 即计入「Subsonic」用户数，不做客户端名细分
 */

const CLIENT_SURFACE_KEYS = ['mobile', 'pc', 'client', 'other']
const MAX_CLIENT_APP_KEYS = 40
const TZ = 'Asia/Shanghai'

/** @type {Array<[string, string]>} path 前缀 → feature key */
const PREFIX_MAP = [
  ['/library/duplicates', 'clean'],
  ['/library/scan-small-files', 'clean'],
  ['/library/delete-files', 'clean'],
  ['/library/scan-fake-flac', 'clean'],
  ['/library/rename-file', 'clean'],
  ['/library/organize', 'organize'],
  ['/library/quality-upgrade', 'quality'],
  ['/tag', 'tag'],
  ['/paths', 'paths'],

  ['/play', 'play'],
  ['/search', 'search'],
  ['/download', 'download'],
  ['/playlist', 'playlist'],
  ['/library', 'library'],
  ['/discover', 'discover'],
  ['/podcasts', 'podcast'],
  ['/dlna', 'dlna'],
  ['/album', 'album'],
  ['/settings', 'settings'],
  ['/backup', 'backup'],
]

/** @type {Record<string, number>} */
const counts = Object.create(null)

/** 标签批量操作的单次文件量（读/写/匹配等），供用量分层 */
/** @type {number[]} */
const tagVolumes = []
const MAX_TAG_VOLUME_BUF = 200
const MAX_TAG_VOLUME_ONE = 50_000

/** @type {{ playOk: number, playFail: number, downloadOk: number, downloadFail: number }} */
const quality = {
  playOk: 0,
  playFail: 0,
  downloadOk: 0,
  downloadFail: 0,
}

/**
 * @typedef {{
 *   day: string,
 *   users: Record<string, Set<string>>,
 *   hits: Record<string, number>,
 *   apps: Record<string, { users: Set<string>, hits: number }>,
 *   subsonicUsers: Set<string>,
 *   subsonicHits: number,
 * }} ClientSurfaceState
 */

/** @type {ClientSurfaceState} */
let clientSurfaceState = emptyClientSurfaceState()

function emptyClientSurfaceSets() {
  return {
    mobile: new Set(),
    pc: new Set(),
    client: new Set(),
    other: new Set(),
  }
}

function emptyClientSurfaceHits() {
  return { mobile: 0, pc: 0, client: 0, other: 0 }
}

function emptyClientSurfaceState(day = '') {
  return {
    day,
    users: emptyClientSurfaceSets(),
    hits: emptyClientSurfaceHits(),
    apps: Object.create(null),
    subsonicUsers: new Set(),
    subsonicHits: 0,
  }
}

/**
 * 规范客户端 ID：小写 slug，最长 64；非法返回空串
 * @param {unknown} raw
 * @returns {string}
 */
export function normalizeClientId(raw) {
  const s = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[\s/]+/g, '-')
    .replace(/[^a-z0-9._+-]/g, '')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
  if (!s) return ''
  if (!/^[a-z0-9]/.test(s)) return ''
  return s
}

/**
 * 从柠檬 API 请求解析客户端 ID（未传则 unknown）
 * @param {import('express').Request} req
 * @returns {string}
 */
export function resolveLemonClientId(req) {
  const h = req?.headers || {}
  const fromHeader =
    h['x-lemon-client']
    || h['x-client-id']
    || h['x-client-name']
  const q = req?.query || {}
  const fromQuery = q.client ?? q.clientId ?? q.client_id
  const id = normalizeClientId(fromHeader || fromQuery)
  return id || 'unknown'
}

function shanghaiDay(date = new Date()) {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: TZ,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date)
  } catch {
    return date.toISOString().slice(0, 10)
  }
}

function ensureClientSurfaceDay(day = shanghaiDay()) {
  if (clientSurfaceState.day === day) return
  clientSurfaceState = emptyClientSurfaceState(day)
}

/**
 * 粗分访问端：手机浏览器 / PC 浏览器 / 非浏览器客户端 / 其他
 * @param {string} uaRaw
 * @returns {'mobile'|'pc'|'client'|'other'}
 */
export function classifyClientSurface(uaRaw) {
  const ua = String(uaRaw || '').trim()
  if (!ua) return 'other'

  const lower = ua.toLowerCase()

  // 明确的非浏览器 / 原生 / 脚本客户端
  if (
    /electron|okhttp|dart\b|python-requests|python\/|curl\/|wget\/|postman|insomnia|httpie|go-http-client|java\/|apache-httpclient|restsharp|node-fetch|undici|axios\/\d/i.test(ua)
    || (/^[\w.+-]+\/[\d.]+/.test(ua) && !/mozilla/i.test(ua))
  ) {
    return 'client'
  }

  if (/mobile|android|iphone|ipad|ipod|webos|blackberry|iemobile|opera mini|opera mobi/i.test(ua)) {
    // Android 平板/手机浏览器；排除纯 Linux 桌面误伤已由 mobile 关键字兜底
    return 'mobile'
  }

  if (/mozilla\/|chrome\/|safari\/|firefox\/|edg\/|opr\//i.test(ua) || /windows nt|macintosh|x11|cros/i.test(ua)) {
    return 'pc'
  }

  if (/linux|windows|darwin|macos/i.test(lower) && !/mozilla/i.test(ua)) {
    return 'client'
  }

  return 'other'
}

/**
 * @param {string|number} userId
 * @param {string} [ua]
 */
export function recordClientSurface(userId, ua) {
  const uid = String(userId || '').trim()
  if (!uid) return
  const kind = classifyClientSurface(ua)
  ensureClientSurfaceDay()
  clientSurfaceState.users[kind].add(uid)
  clientSurfaceState.hits[kind] = (clientSurfaceState.hits[kind] || 0) + 1
}

/**
 * 柠檬 API：按客户端 ID（X-Lemon-Client）记用户数
 * @param {string|number} userId
 * @param {string} [clientId]
 */
export function recordClientApp(userId, clientId) {
  const uid = String(userId || '').trim()
  if (!uid) return
  const id = normalizeClientId(clientId) || 'unknown'
  ensureClientSurfaceDay()
  let row = clientSurfaceState.apps[id]
  if (!row) {
    const keys = Object.keys(clientSurfaceState.apps)
    if (keys.length >= MAX_CLIENT_APP_KEYS && !clientSurfaceState.apps[id]) {
      // 超额时并入 other，避免无限膨胀
      row = clientSurfaceState.apps.other
      if (!row) {
        row = { users: new Set(), hits: 0 }
        clientSurfaceState.apps.other = row
      }
    } else {
      row = { users: new Set(), hits: 0 }
      clientSurfaceState.apps[id] = row
    }
  }
  row.users.add(uid)
  row.hits += 1
}

/**
 * Subsonic / OpenSubsonic：只按登录用户计入「Subsonic」总数，不做客户端名细分
 * @param {string|number} userId
 */
export function recordSubsonicClient(userId) {
  const uid = String(userId || '').trim()
  if (!uid) return
  ensureClientSurfaceDay()
  clientSurfaceState.subsonicUsers.add(uid)
  clientSurfaceState.subsonicHits += 1
}

/**
 * 取 Top-N 应用/客户端计数（按 hits）
 * @param {Record<string, { users: Set<string>|number, hits: number, label?: string }>} map
 * @param {number} limit
 */
function topCountedMap(map, limit) {
  /** @type {Array<{ key: string, users: number, hits: number, label?: string }>} */
  const rows = []
  for (const [key, row] of Object.entries(map || {})) {
    if (!row) continue
    const users = row.users instanceof Set ? row.users.size : Math.floor(Number(row.users) || 0)
    const hits = Math.floor(Number(row.hits) || 0)
    if (!users && !hits) continue
    rows.push({
      key,
      users,
      hits,
      ...(row.label ? { label: String(row.label).slice(0, 64) } : {}),
    })
  }
  rows.sort((a, b) => b.hits - a.hits || b.users - a.users || a.key.localeCompare(b.key))
  /** @type {Record<string, { users: number, hits: number, label?: string }>} */
  const out = Object.create(null)
  for (const row of rows.slice(0, limit)) {
    out[row.key] = {
      users: row.users,
      hits: row.hits,
      ...(row.label ? { label: row.label } : {}),
    }
  }
  return out
}

/**
 * 当日绝对值快照（不清空），供心跳上报。
 * @returns {{
 *   day: string,
 *   users: Record<string, number>,
 *   hits: Record<string, number>,
 *   apps: Record<string, { users: number, hits: number }>,
 *   subsonic: { users: number, hits: number },
 * }}
 */
export function peekClientSurface() {
  ensureClientSurfaceDay()
  /** @type {Record<string, number>} */
  const users = {}
  /** @type {Record<string, number>} */
  const hits = {}
  for (const k of CLIENT_SURFACE_KEYS) {
    users[k] = clientSurfaceState.users[k].size
    hits[k] = clientSurfaceState.hits[k] || 0
  }
  return {
    day: clientSurfaceState.day,
    users,
    hits,
    apps: topCountedMap(clientSurfaceState.apps, MAX_CLIENT_APP_KEYS),
    subsonic: {
      users: clientSurfaceState.subsonicUsers.size,
      hits: clientSurfaceState.subsonicHits || 0,
    },
  }
}

/**
 * @param {string} key
 * @param {number} [n=1]
 */
export function recordFeature(key, n = 1) {
  const k = String(key || '').trim()
  if (!k) return
  const add = Number(n)
  if (!Number.isFinite(add) || add <= 0) return
  counts[k] = (counts[k] || 0) + Math.floor(add)
}

/**
 * 记录标签编辑单次处理文件量（批量读/写/匹配等）
 * @param {number} n
 */
export function recordTagVolume(n = 0) {
  const v = Math.floor(Number(n) || 0)
  if (!Number.isFinite(v) || v <= 0) return
  tagVolumes.push(Math.min(v, MAX_TAG_VOLUME_ONE))
  if (tagVolumes.length > MAX_TAG_VOLUME_BUF) {
    tagVolumes.splice(0, tagVolumes.length - MAX_TAG_VOLUME_BUF)
  }
}

/**
 * @returns {number[]|null}
 */
export function drainTagVolumes() {
  if (!tagVolumes.length) return null
  const out = tagVolumes.splice(0, tagVolumes.length)
  return out
}

/**
 * @param {number[]|null|undefined} list
 */
export function restoreTagVolumes(list) {
  if (!Array.isArray(list) || !list.length) return
  for (const n of list) recordTagVolume(n)
}

/**
 * @param {'playOk'|'playFail'|'downloadOk'|'downloadFail'} kind
 * @param {number} [n=1]
 */
export function recordQuality(kind, n = 1) {
  if (!Object.prototype.hasOwnProperty.call(quality, kind)) return
  const add = Math.floor(Number(n) || 0)
  if (add <= 0) return
  quality[kind] += add
}

export function recordDownloadOk(n = 1) {
  recordQuality('downloadOk', n)
}

export function recordDownloadFail(n = 1) {
  recordQuality('downloadFail', n)
}

/**
 * @returns {Record<string, number>}
 */
export function drainFeatureCounts() {
  const out = {}
  for (const [k, v] of Object.entries(counts)) {
    const n = Math.floor(Number(v) || 0)
    if (n > 0) out[k] = n
    delete counts[k]
  }
  return out
}

/**
 * @returns {{ playOk: number, playFail: number, downloadOk: number, downloadFail: number }|null}
 */
export function drainQualityCounts() {
  const out = {
    playOk: quality.playOk,
    playFail: quality.playFail,
    downloadOk: quality.downloadOk,
    downloadFail: quality.downloadFail,
  }
  quality.playOk = 0
  quality.playFail = 0
  quality.downloadOk = 0
  quality.downloadFail = 0
  if (!out.playOk && !out.playFail && !out.downloadOk && !out.downloadFail) return null
  return out
}

/**
 * @param {Record<string, number>|null|undefined} delta
 */
export function restoreFeatureCounts(delta) {
  if (!delta || typeof delta !== 'object') return
  for (const [k, v] of Object.entries(delta)) {
    recordFeature(k, v)
  }
}

/**
 * @param {{ playOk?: number, playFail?: number, downloadOk?: number, downloadFail?: number }|null|undefined} delta
 */
export function restoreQualityCounts(delta) {
  if (!delta || typeof delta !== 'object') return
  for (const k of ['playOk', 'playFail', 'downloadOk', 'downloadFail']) {
    recordQuality(/** @type {any} */ (k), delta[k])
  }
}

/**
 * @param {string} pathname
 * @returns {string|null}
 */
export function featureKeyFromPath(pathname) {
  const p = String(pathname || '')
  const pathOnly = p.split('?')[0]
  for (const [prefix, key] of PREFIX_MAP) {
    if (pathOnly === prefix || pathOnly.startsWith(prefix + '/')) return key
  }
  return null
}

function isPlayUrlPath(pathname) {
  const p = String(pathname || '').split('?')[0]
  return p === '/play/url' || p.endsWith('/play/url')
}

/**
 * Express 中间件：鉴权后按路由前缀计数；/play/url 按响应码记成功率；UA 记访问端。
 */
function isTagCoverPath(pathname) {
  const p = String(pathname || '').split('?')[0]
  return p === '/tag/cover' || p.endsWith('/tag/cover')
}

function isTagOpenPath(pathname) {
  const p = String(pathname || '').split('?')[0]
  // 进入标签页会拉目录列表，记为「打开」
  return p === '/tag/dirs' || p.endsWith('/tag/dirs')
}

export function featureUsageMiddleware(req, res, next) {
  try {
    const pathOnly = String(req.path || '').split('?')[0]

    // 封面图请求极多，不计入标签编辑
    if (!isTagCoverPath(pathOnly)) {
      if (isTagOpenPath(pathOnly) && String(req.method || 'GET').toUpperCase() === 'GET') {
        recordFeature('tagOpen')
      } else {
        const key = featureKeyFromPath(pathOnly)
        if (key) recordFeature(key)
      }
    }

    const userId = req.user?.id
    if (userId != null && String(userId).trim()) {
      recordClientSurface(userId, req.headers?.['user-agent'])
      recordClientApp(userId, resolveLemonClientId(req))
    }

    if (isPlayUrlPath(req.path || '')) {
      res.on('finish', () => {
        try {
          const code = Number(res.statusCode) || 0
          if (code >= 200 && code < 400) recordQuality('playOk')
          else if (code >= 400) recordQuality('playFail')
        } catch {}
      })
    }
  } catch {
    // 计数失败不影响业务
  }
  next()
}
