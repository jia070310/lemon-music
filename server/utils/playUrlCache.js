/** 试听链接内存缓存（平台 CDN 链接通常很快失效，不宜缓存太久） */
const PLAY_URL_TTL_MS = 5 * 60 * 1000
const MAX_ENTRIES = 120

/** @type {Map<string, { url: string, expiresAt: number }>} */
const cache = new Map()
/** @type {Map<string, Promise<string>>} */
const inflightFetches = new Map()

export function buildPlayUrlCacheKey(source, songId, quality = '128k') {
  return `${source || ''}:${songId || ''}:${quality || '128k'}`
}

/** QQ/酷狗等 vkey 更短命，缩短缓存降低「死链复播」 */
export function playUrlTtlForSource(source = '') {
  const s = String(source || '').toLowerCase().trim()
  if (s === 'tx' || s === 'kg') return 2.5 * 60 * 1000
  if (s === 'wy' || s === 'kw' || s === 'mg') return 4 * 60 * 1000
  return PLAY_URL_TTL_MS
}

export function getCachedPlayUrl(key) {
  const entry = cache.get(key)
  if (!entry) return ''
  if (Date.now() > entry.expiresAt) {
    cache.delete(key)
    return ''
  }
  return entry.url
}

export function setCachedPlayUrl(key, url, ttlMs = PLAY_URL_TTL_MS) {
  if (!key || !url) return
  cache.set(key, { url, expiresAt: Date.now() + ttlMs })
  if (cache.size > MAX_ENTRIES) {
    const oldest = cache.keys().next().value
    if (oldest) cache.delete(oldest)
  }
}

export function clearCachedPlayUrl(key) {
  if (key) cache.delete(key)
}

export function trimPlayUrlCache(keepEntries = 40) {
  if (keepEntries <= 0) {
    cache.clear()
    return
  }
  while (cache.size > keepEntries) {
    const oldest = cache.keys().next().value
    if (oldest) cache.delete(oldest)
  }
}

export function getPlayUrlCacheStats() {
  return { size: cache.size, maxEntries: MAX_ENTRIES, inflight: inflightFetches.size }
}

/**
 * 合并同一首歌的并发取链请求。
 * @param {string} key
 * @param {() => Promise<string>} fetcher 应返回「原始 CDN 直链」
 * @param {{ ttlMs?: number }} [opts]
 */
export async function getOrFetchPlayUrl(key, fetcher, opts = {}) {
  const cached = getCachedPlayUrl(key)
  if (cached) return cached

  const pending = inflightFetches.get(key)
  if (pending) return pending

  const ttlMs = Number(opts.ttlMs) > 0 ? Number(opts.ttlMs) : PLAY_URL_TTL_MS
  const promise = Promise.resolve()
    .then(fetcher)
    .then((url) => {
      if (url) setCachedPlayUrl(key, url, ttlMs)
      return url || ''
    })
    .finally(() => {
      inflightFetches.delete(key)
    })

  inflightFetches.set(key, promise)
  return promise
}
