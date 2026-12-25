/**
 * 音乐库「每日推荐」设备侧索引：按用户 + 上海日历日落盘。
 * 开页只读；未命中立刻返回 ready:false，后台 kick 重建（不阻塞请求）。
 */
import fs from 'fs'
import path from 'path'
import crypto from 'crypto'
import { getAppCacheSubdir } from './appPaths.js'
import { dailyMixSongs } from './subsonicCatalog.js'
import { getEnabledPlatforms } from './enabledPlatforms.js'
import { isUserSourceDisabled } from './activeSources.js'
import {
  AVAILABLE_SOURCES,
  fetchRecommendPlaylists,
  isOnlineMediaBound,
} from '../plugin/onlineMediaRegistry.js'
import {
  buildDiscoverFeedKey,
  getFreshDiscoverFeed,
  getOrFetchDiscoverFeed,
  getStaleDiscoverFeed,
} from './discoverFeedCache.js'
import { createLimiter, withTimeout } from './asyncLimit.js'

const NET_HOT_RE = /华语|国语|热歌|流行|榜|热门|精选|推荐|中文/i
const NET_CAR_RE = /慢摇|车载|dj|电音|节奏|夜店|夜场|舞曲|remix|酒吧|蹦迪|劲爆|嗨曲|disco|串烧/i
const NET_NIGHT_RE = /轻音乐|轻柔|舒缓|放松|助眠|安眠|睡眠|治愈|纯音乐|钢琴|民谣|深夜|睡前|夜听|夜色|夜晚|晚安|失眠|冥想|瑜伽|氛围|lofi|lo-fi|chillout|chill|acoustic|ballad|sleep|relax|lullaby/i

const FETCH_TIMEOUT_MS = 18000
const fetchLimiter = createLimiter(2)

/** @type {Map<string, object>} */
const mem = new Map()
/** @type {Map<string, Promise<object>>} */
const building = new Map()

function cacheRoot() {
  return getAppCacheSubdir('library-mix')
}

export function shanghaiMixDateKey(ts = Date.now()) {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Shanghai',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date(ts))
  } catch {
    return new Date(ts).toISOString().slice(0, 10)
  }
}

function indexKey(userId, dateKey = shanghaiMixDateKey()) {
  return `${String(userId || '').trim() || 'anon'}:${dateKey}`
}

function fileForKey(key) {
  const hash = crypto.createHash('sha1').update(String(key)).digest('hex')
  const shard = hash.slice(0, 2)
  const dir = path.join(cacheRoot(), shard)
  return { dir, file: path.join(dir, `${hash}.json`) }
}

function readDisk(key) {
  try {
    const { file } = fileForKey(key)
    if (!fs.existsSync(file)) return null
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (!raw || typeof raw !== 'object') return null
    return raw
  } catch {
    return null
  }
}

function writeDisk(key, payload) {
  try {
    const { dir, file } = fileForKey(key)
    fs.mkdirSync(dir, { recursive: true })
    const tmp = `${file}.${process.pid}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(payload))
    fs.renameSync(tmp, file)
  } catch {}
}

function platformsSignature(platforms = []) {
  return [...new Set((platforms || []).map(String).filter(Boolean))].sort().join(',')
}

function summarizeNet(item, source) {
  if (!item?.id) return null
  return {
    source: String(item.source || source || '').trim(),
    id: String(item.id),
    name: String(item.name || '').trim() || '网络歌单',
    img: item.img || '',
    total: Number(item.total) || 0,
    author: String(item.author || '').trim(),
  }
}

function isNightPlaylistText(text) {
  return NET_NIGHT_RE.test(String(text || ''))
}

function pickNetPlaylist(list, seed, pred, excludeId = '', { strict = false } = {}) {
  const unused = (list || []).filter((p) => p?.id && String(p.id) !== String(excludeId))
  const matched = pred ? unused.filter((p) => pred(`${p.name || ''} ${p.desc || ''}`)) : unused
  const pool = matched.length ? matched : (strict ? [] : unused)
  if (!pool.length) return null
  // 稳定挑选：按 seed 哈希取模
  let h = 2166136261
  const s = String(seed || '')
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  const idx = (h >>> 0) % pool.length
  const hit = pool[idx]
  return summarizeNet(hit, hit.source)
}

async function loadRecommendList(source, sort, { allowFetch = true } = {}) {
  const key = buildDiscoverFeedKey(['recommend', source, sort, 1, 30])
  const fresh = getFreshDiscoverFeed(key)
  if (fresh?.list) return (fresh.list || []).map((p) => ({ ...p, source: p.source || source }))
  const stale = getStaleDiscoverFeed(key)
  if (stale?.list && !allowFetch) {
    return (stale.list || []).map((p) => ({ ...p, source: p.source || source }))
  }
  if (!allowFetch || !isOnlineMediaBound() || !AVAILABLE_SOURCES[source]) {
    if (stale?.list) return (stale.list || []).map((p) => ({ ...p, source: p.source || source }))
    return []
  }
  try {
    const result = await getOrFetchDiscoverFeed(key, () => fetchLimiter(() => withTimeout(
      fetchRecommendPlaylists(source, sort, 1, 30),
      FETCH_TIMEOUT_MS,
      `recommend:${source}:${sort} 超时`,
    )))
    const list = result?.data?.list || []
    return list.map((p) => ({ ...p, source: p.source || source }))
  } catch {
    if (stale?.list) return (stale.list || []).map((p) => ({ ...p, source: p.source || source }))
    return []
  }
}

async function buildNetworkPicks(userId, dateKey, { allowFetch = true } = {}) {
  if (isUserSourceDisabled(userId)) {
    return {
      source: '',
      platforms: [],
      platformsSig: '',
      hot: null,
      car: null,
      night: null,
      at: Date.now(),
    }
  }
  const platforms = getEnabledPlatforms(userId).filter((k) => AVAILABLE_SOURCES[k])
  const sig = platformsSignature(platforms)
  if (!platforms.length) {
    return {
      source: '',
      platforms: [],
      platformsSig: '',
      hot: null,
      car: null,
      night: null,
      at: Date.now(),
    }
  }

  const pages = []
  for (const source of platforms) {
    let list = await loadRecommendList(source, 'hot', { allowFetch })
    if (!list.length) list = await loadRecommendList(source, 'new', { allowFetch })
    pages.push(...list)
  }
  const list = pages.filter((p) => p?.id)
  if (!list.length) {
    return {
      source: '',
      platforms,
      platformsSig: sig,
      hot: null,
      car: null,
      night: null,
      at: Date.now(),
    }
  }

  const hot = pickNetPlaylist(list, `${dateKey}-net-hot`, (t) => NET_HOT_RE.test(t))
  const night = pickNetPlaylist(
    list,
    `${dateKey}-net-night`,
    isNightPlaylistText,
    hot?.id,
    { strict: true },
  )
  const car = pickNetPlaylist(
    list,
    `${dateKey}-net-car`,
    (t) => NET_CAR_RE.test(t),
    night?.id || hot?.id,
  )
  return {
    source: hot?.source || car?.source || night?.source || platforms[0] || '',
    platforms,
    platformsSig: sig,
    hot,
    car,
    night,
    at: Date.now(),
  }
}

function slimTrackRow(t) {
  if (!t || typeof t !== 'object') return null
  // 兼容两种形态：Subsonic child（path）与缓存行（filePath）
  const filePath = String(t.filePath || t.localPath || t.path || '').trim()
  if (!filePath) return null
  return {
    filePath,
    title: t.title || t.parsedTitle || t.fileName || '',
    artist: t.artist || t.parsedArtist || '',
    album: t.album || '',
    fileName: t.fileName || '',
    parsedTitle: t.parsedTitle || '',
    parsedArtist: t.parsedArtist || '',
    duration: Number(t.duration) || 0,
    mtime: Number(t.mtime) || 0,
    hasPicture: Boolean(t.hasPicture),
    year: t.year || '',
    genre: t.genre || '',
    format: t.format || t.suffix || '',
    track: t.track || '',
    sampleRate: Number(t.sampleRate) || 0,
    bitsPerSample: Number(t.bitsPerSample) || 0,
  }
}

/**
 * 构建并写入某用户当日索引。
 * @returns {Promise<object>}
 */
export async function buildLibraryMixIndex(userId, {
  force = false,
  allowNetworkFetch = true,
  size = 30,
} = {}) {
  const uid = String(userId || '').trim()
  if (!uid) throw new Error('缺少用户 id')
  const dateKey = shanghaiMixDateKey()
  const key = indexKey(uid, dateKey)
  if (!force) {
    const existing = getLibraryMixIndex(uid, { dateKey })
    if (existing?.ready) return existing
  }
  const pending = building.get(key)
  if (pending) return pending

  const run = (async () => {
    if (allowNetworkFetch) {
      try {
        const { ensureCapabilityReady } = await import('../plugin/pluginStore.js')
        await ensureCapabilityReady('onlineSearch')
        await ensureCapabilityReady('discover')
      } catch {}
    }
    let tracks = []
    try {
      const res = dailyMixSongs(uid, { size })
      const rawTracks = res?.song || []
      tracks = (rawTracks || []).map(slimTrackRow).filter(Boolean)
    } catch (e) {
      console.warn(`[mix-index] local tracks failed user=${uid}:`, e?.message || e)
    }
    let network = {
      source: '',
      platforms: [],
      platformsSig: '',
      hot: null,
      car: null,
      night: null,
      at: Date.now(),
    }
    try {
      network = await buildNetworkPicks(uid, dateKey, { allowFetch: allowNetworkFetch })
    } catch (e) {
      console.warn(`[mix-index] network picks failed user=${uid}:`, e?.message || e)
    }
    const payload = {
      ready: true,
      userId: uid,
      dateKey,
      tracks,
      network,
      builtAt: Date.now(),
      source: 'device-index',
    }
    mem.set(key, payload)
    writeDisk(key, payload)
    return payload
  })()
    .finally(() => {
      building.delete(key)
    })

  building.set(key, run)
  return run
}

/**
 * 只读当日索引；跨日或不存在返回 null。
 */
export function getLibraryMixIndex(userId, { dateKey = shanghaiMixDateKey() } = {}) {
  const uid = String(userId || '').trim()
  if (!uid) return null
  const key = indexKey(uid, dateKey)
  let hit = mem.get(key)
  if (!hit) {
    hit = readDisk(key)
    if (hit?.ready && hit.dateKey === dateKey) mem.set(key, hit)
    else hit = null
  }
  if (!hit || hit.dateKey !== dateKey) return null
  return hit
}

/**
 * 开页 API：有索引直接返回；否则 ready:false 并 kick 后台构建。
 */
export function readOrKickLibraryMixIndex(userId, { force = false } = {}) {
  const uid = String(userId || '').trim()
  const dateKey = shanghaiMixDateKey()
  if (!uid) {
    return { ready: false, dateKey, building: false, tracks: [], network: null }
  }
  if (!force) {
    const hit = getLibraryMixIndex(uid, { dateKey })
    if (hit?.ready) {
      return {
        ready: true,
        dateKey: hit.dateKey,
        tracks: hit.tracks || [],
        network: hit.network || null,
        builtAt: hit.builtAt || 0,
        source: hit.source || 'device-index',
        building: false,
      }
    }
  }
  const key = indexKey(uid, dateKey)
  const already = building.has(key)
  if (!already) {
    buildLibraryMixIndex(uid, { force: true, allowNetworkFetch: true }).catch((e) => {
      console.warn(`[mix-index] build failed user=${uid}:`, e?.message || e)
    })
  }
  return {
    ready: false,
    dateKey,
    tracks: [],
    network: null,
    builtAt: 0,
    source: 'device-index',
    building: true,
  }
}

export function isLibraryMixIndexBuilding(userId) {
  const uid = String(userId || '').trim()
  if (!uid) return false
  return building.has(indexKey(uid))
}

/**
 * 前端开页消费用的精简索引：只保留渲染所需字段，体积约为完整索引的 1/3。
 */
export function slimMixIndexForClient(raw) {
  if (!raw || typeof raw !== 'object') return null
  const tracks = (Array.isArray(raw.tracks) ? raw.tracks : []).map((t) => {
    if (!t || typeof t !== 'object') return null
    const filePath = String(t.filePath || '').trim()
    if (!filePath) return null
    return {
      filePath,
      title: t.title || '',
      artist: t.artist || '',
      album: t.album || '',
      duration: Number(t.duration) || 0,
      hasPicture: Boolean(t.hasPicture),
      year: t.year || '',
      genre: t.genre || '',
      format: t.format || '',
      sampleRate: Number(t.sampleRate) || 0,
      bitsPerSample: Number(t.bitsPerSample) || 0,
    }
  }).filter(Boolean)
  const net = raw.network && typeof raw.network === 'object' ? raw.network : null
  const network = net
    ? {
        source: net.source || '',
        platforms: Array.isArray(net.platforms) ? net.platforms : [],
        platformsSig: net.platformsSig || '',
        hot: net.hot || null,
        car: net.car || null,
        night: net.night || null,
        at: Number(net.at) || 0,
      }
    : null
  return {
    ready: Boolean(raw.ready),
    dateKey: raw.dateKey || '',
    builtAt: Number(raw.builtAt) || 0,
    version: `${raw.dateKey || ''}:${Number(raw.builtAt) || 0}`,
    tracks,
    network,
  }
}
