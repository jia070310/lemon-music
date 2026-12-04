/**
 * 歌手简介查找：供音乐库歌手页、Subsonic getArtistInfo 等按艺人名补全简介 / 头像。
 */
import { AVAILABLE_SOURCES, searchArtists, fetchArtist } from '../plugin/onlineMediaRegistry.js'
import { getStoredActiveSourceIds } from './activeSources.js'
import { getDisplaySources } from './displaySources.js'
import { isPlatformEnabled } from './enabledPlatforms.js'
import { createLimiter, withTimeout } from './asyncLimit.js'

const bioCache = new Map()
const BIO_TTL_MS = 6 * 60 * 60 * 1000
const BIO_CACHE_MAX = 400
const lookupLimiter = createLimiter(3)

function cacheKey(name) {
  // v4：专辑数只用歌手详情/搜索艺人项，不用专辑关键词搜索 total（常被平台封顶成 500）
  return `v4:${String(name || '').trim().toLowerCase()}`
}

function pruneBioCache(now = Date.now()) {
  for (const [k, entry] of bioCache) {
    if (!entry || entry.expires <= now) bioCache.delete(k)
  }
  while (bioCache.size > BIO_CACHE_MAX) {
    const first = bioCache.keys().next().value
    if (first == null) break
    bioCache.delete(first)
  }
}

function pickSearchSources(userId) {
  const prefer = ['wy', 'kw', 'tx', 'kg', 'mg']
  let display = {}
  try {
    display = getDisplaySources(userId) || {}
  } catch {
    display = {}
  }
  const keys = Object.keys(AVAILABLE_SOURCES).filter((k) => {
    try {
      if (display[k]?.searchable === false) return false
      if (userId && !isPlatformEnabled(userId, k)) return false
    } catch {
      // 无 DB / 设置失败时仍允许官方平台
    }
    return true
  })
  keys.sort((a, b) => {
    const ia = prefer.indexOf(a)
    const ib = prefer.indexOf(b)
    return (ia >= 0 ? ia : 99) - (ib >= 0 ? ib : 99)
  })
  // 即使未激活音源脚本，官方平台搜索/详情仍可用于简介
  if (!keys.length) return prefer.filter((k) => AVAILABLE_SOURCES[k])
  return keys
}

function nameScore(query, candidate) {
  const q = String(query || '').trim().toLowerCase()
  const n = String(candidate || '').trim().toLowerCase()
  if (!q || !n) return 0
  if (q === n) return 100
  if (n.includes(q) || q.includes(n)) return 80
  return 0
}

/**
 * @returns {Promise<{ name: string, desc: string, img: string, source: string, artistId: string, albumCount: number, songCount: number } | null>}
 */
export async function lookupArtistBioByName(userId, artistName) {
  const name = String(artistName || '').trim()
  if (!name || name === '未知艺术家' || name === '未知歌手') return null

  const key = cacheKey(name)
  pruneBioCache()
  const hit = bioCache.get(key)
  if (hit && hit.expires > Date.now()) return hit.value

  const sources = pickSearchSources(userId)
  let best = null
  /** 仅精确同名命中的详情专辑数，跨音源取更可信值（不用专辑关键词搜索 total） */
  let bestExactAlbumCount = 0
  let bestExactSongCount = 0

  await Promise.all(sources.slice(0, 4).map((source) => lookupLimiter(async () => {
    try {
      const searched = await withTimeout(
        searchArtists(name, source, 1, 5),
        10000,
        '歌手搜索超时',
      )
      const list = searched?.list || []
      let pick = null
      let score = 0
      for (const item of list) {
        const s = nameScore(name, item?.name)
        if (s > score) {
          score = s
          pick = item
        }
      }
      if (!pick?.id || score < 80) return

      let desc = String(pick.desc || '').trim()
      let img = String(pick.img || '').trim()
      let resolvedName = String(pick.name || name).trim() || name
      let albumCount = Number(pick.albumCount) || 0
      let songCount = Number(pick.songCount) || 0
      let detailAlbumCount = 0
      let detailSongCount = 0

      try {
        const detail = await withTimeout(
          fetchArtist(source, pick.id),
          15000,
          '获取歌手超时',
        )
        const info = detail?.info || {}
        if (info.desc) desc = String(info.desc).trim()
        if (info.img) img = String(info.img).trim()
        if (info.name) resolvedName = String(info.name).trim() || resolvedName
        detailAlbumCount = Number(info.albumCount) || 0
        detailSongCount = Number(info.songCount) || 0
        if (detailAlbumCount > albumCount) albumCount = detailAlbumCount
        if (detailSongCount > songCount) songCount = detailSongCount
      } catch {
        // 详情失败仍可用搜索结果的简介（若有）
      }

      // 精确同名：用详情专辑数横向取最大（各平台 albumSize，不是搜索命中数）
      if (score >= 100 && detailAlbumCount > bestExactAlbumCount) {
        bestExactAlbumCount = detailAlbumCount
      }
      if (score >= 100 && detailSongCount > bestExactSongCount) {
        bestExactSongCount = detailSongCount
      }

      // 允许仅有专辑数/歌曲数的命中（收藏列表统计要用）
      if (!desc && !img && !albumCount && !songCount) return
      const candidate = {
        name: resolvedName,
        desc,
        img,
        source,
        artistId: String(pick.id),
        albumCount,
        songCount,
        _nameScore: score,
        // 完整简介优先；轻微参考详情专辑数（避免被搜索封顶值带跑）
        _score: score
          + (desc ? 20 : 0)
          + Math.min(40, Math.floor(String(desc).length / 30))
          + (img ? 5 : 0)
          + (detailAlbumCount > 0 ? 8 : 0)
          + (detailSongCount > 0 ? 3 : 0),
      }
      if (!best || candidate._score > best._score) best = candidate
    } catch {
      // ignore source failure
    }
  })))

  const value = best
    ? {
        name: best.name,
        desc: best.desc || '',
        img: best.img || '',
        source: best.source || '',
        artistId: best.artistId || '',
        albumCount: Math.max(Number(best.albumCount) || 0, bestExactAlbumCount),
        songCount: Math.max(Number(best.songCount) || 0, bestExactSongCount),
      }
    : null

  bioCache.set(key, { value, expires: Date.now() + BIO_TTL_MS })
  return value
}

export function clearArtistBioCache() {
  bioCache.clear()
}
