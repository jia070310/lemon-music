import { getDB } from '../db.js'
import { trimPlayUrlCache, getPlayUrlCacheStats } from './playUrlCache.js'
import { trimAlbumCache, getAlbumCacheStats } from './albumCache.js'
import { trimPlaylistCache, getPlaylistCacheStats } from './playlistCache.js'
import { trimDiscoverFeedCache, getDiscoverFeedCacheStats } from './discoverFeedCache.js'
import { trimCoverMemCache, getCoverMemCacheStats } from './coverCache.js'
import { clearAllCachedTracksMemo } from './libraryCache.js'

function readLimitMb(envKey, fallback, min = 64) {
  const raw = Number.parseInt(String(process.env[envKey] || ''), 10)
  if (Number.isFinite(raw) && raw >= min) return raw
  return fallback
}

function countLibraryTracks() {
  try {
    const db = getDB()
    if (!db) return 0
    const row = db.prepare('SELECT COUNT(*) AS c FROM library_index').get()
    return Number(row?.c) || 0
  } catch {
    return 0
  }
}

/**
 * 按曲库规模选默认软/硬限。
 * 小库尽量早回收；大库提高阈值避免误清。可用环境变量覆盖。
 */
function resolveRssLimits(tracks) {
  let soft = 160
  let hard = 240
  if (tracks >= 50000) {
    soft = 1536
    hard = 2048
  } else if (tracks >= 10000) {
    soft = 480
    hard = 720
  } else if (tracks >= 3000) {
    soft = 220
    hard = 320
  }
  soft = readLimitMb('LEMON_RSS_SOFT_MB', soft, 64)
  hard = Math.max(soft + 64, readLimitMb('LEMON_RSS_HARD_MB', hard, soft + 64))
  return { soft, hard }
}

const guardState = {
  lastCheckAt: null,
  lastTrimAt: null,
  trimCount: 0,
  lastTrimRssMB: 0,
  libraryTracks: 0,
  softMB: 160,
  hardMB: 240,
}

function refreshLimits() {
  const tracks = countLibraryTracks()
  const { soft, hard } = resolveRssLimits(tracks)
  guardState.libraryTracks = tracks
  guardState.softMB = soft
  guardState.hardMB = hard
}

export function getMemoryGuardStatus() {
  refreshLimits()
  const rssMB = Math.round(process.memoryUsage().rss / 1048576)
  return {
    rssMB,
    rssSoftLimitMB: guardState.softMB,
    rssHardLimitMB: guardState.hardMB,
    libraryTracks: guardState.libraryTracks,
    nearLimit: rssMB >= guardState.softMB,
    lastCheckAt: guardState.lastCheckAt,
    lastTrimAt: guardState.lastTrimAt,
    trimCount: guardState.trimCount,
    lastTrimRssMB: guardState.lastTrimRssMB,
    caches: {
      playUrl: getPlayUrlCacheStats(),
      album: getAlbumCacheStats(),
      playlist: getPlaylistCacheStats(),
      discoverFeed: getDiscoverFeedCacheStats(),
      coverMem: getCoverMemCacheStats(),
    },
  }
}

function idleLightTrim() {
  // 空闲也收一截热点，功能靠磁盘/再取链补回
  trimPlayUrlCache(8)
  trimAlbumCache(3)
  trimPlaylistCache(2)
  trimDiscoverFeedCache(2)
  trimCoverMemCache(1)
}

function trimAllCaches(soft) {
  if (soft) {
    trimPlayUrlCache(8)
    trimAlbumCache(3)
    trimPlaylistCache(2)
    trimDiscoverFeedCache(2)
    trimCoverMemCache(1)
  } else {
    trimPlayUrlCache(0)
    trimAlbumCache(0)
    trimPlaylistCache(0)
    trimDiscoverFeedCache(0)
    trimCoverMemCache(0)
    try { clearAllCachedTracksMemo() } catch {}
  }
  try {
    if (typeof globalThis.gc === 'function') globalThis.gc()
  } catch {}
}

export function runMemoryGuard() {
  refreshLimits()
  const rssMB = Math.round(process.memoryUsage().rss / 1048576)
  guardState.lastCheckAt = new Date().toISOString()

  // 未到软限：仍做轻量空闲回收，压常驻
  if (rssMB < guardState.softMB) {
    idleLightTrim()
    return { trimmed: false, idleTrim: true, rssMB }
  }

  trimAllCaches(rssMB < guardState.hardMB)

  guardState.lastTrimAt = new Date().toISOString()
  guardState.trimCount += 1
  guardState.lastTrimRssMB = rssMB

  return { trimmed: true, rssMB }
}

export function startMemoryGuard(intervalMs = 2 * 60 * 1000) {
  const tick = () => {
    try {
      const result = runMemoryGuard()
      if (result.trimmed) {
        console.log(
          `[memory] RSS ${result.rssMB}MB，已清理缓存（软限 ${guardState.softMB} / 硬限 ${guardState.hardMB}，曲库 ${guardState.libraryTracks}）`,
        )
      }
    } catch (e) {
      console.warn('[memory] guard failed:', e.message)
    }
  }
  tick()
  const timer = setInterval(tick, intervalMs)
  timer.unref?.()
  return timer
}
