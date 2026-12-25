/**
 * 每日推荐索引静默暖机：设备后台为用户写好当日 mix-index，开页只读盘。
 */
import { listUsers } from './auth.js'
import { getMusicPathsForUser } from './filePaths.js'
import { countCachedTracks } from './libraryCache.js'
import {
  buildLibraryMixIndex,
  shanghaiMixDateKey,
} from './libraryMixIndex.js'

/** 首次延迟：默认 3 分钟（可用 LEMON_MIX_WARM_INITIAL_MS） */
const WARM_INITIAL_DELAY_MS = (() => {
  const raw = Number.parseInt(String(process.env.LEMON_MIX_WARM_INITIAL_MS || ''), 10)
  if (Number.isFinite(raw) && raw >= 0) return raw
  return 3 * 60 * 1000
})()

/** 轮询间隔：默认 6 小时（可用 LEMON_MIX_WARM_INTERVAL_MS） */
const WARM_INTERVAL_MS = (() => {
  const raw = Number.parseInt(String(process.env.LEMON_MIX_WARM_INTERVAL_MS || ''), 10)
  if (Number.isFinite(raw) && raw >= 60_000) return raw
  return 6 * 60 * 60 * 1000
})()

let timer = null
let running = false
let lastRunAt = 0
let lastError = ''
let lastSummary = null

function listWarmUserIds() {
  const ids = []
  try {
    for (const u of listUsers() || []) {
      const id = String(u?.id || '').trim()
      if (!id) continue
      try {
        const dirs = getMusicPathsForUser(id)
        if (!dirs?.length) continue
        // 有路径即可暖机；空库也写出空 tracks，避免开页 miss 再抢核
        ids.push(id)
      } catch {
        ids.push(id)
      }
    }
  } catch {}
  return ids
}

export async function warmLibraryMixOnce({ reason = 'manual' } = {}) {
  if (running) return { skipped: true, reason: 'busy' }
  running = true
  lastError = ''
  const started = Date.now()
  const dateKey = shanghaiMixDateKey()
  const users = listWarmUserIds()
  let ok = 0
  let fail = 0
  try {
    for (const userId of users) {
      try {
        await buildLibraryMixIndex(userId, {
          force: true,
          allowNetworkFetch: true,
        })
        ok++
      } catch (e) {
        fail++
        lastError = e?.message || String(e)
        console.warn(`[mix-warm] user=${userId} failed:`, lastError)
      }
    }
    lastRunAt = Date.now()
    lastSummary = {
      reason,
      dateKey,
      users: users.length,
      ok,
      fail,
      ms: Date.now() - started,
    }
    console.log(
      `[mix-warm] ${reason}: date=${dateKey} users=${users.length} ok=${ok} fail=${fail} ${lastSummary.ms}ms`,
    )
    return lastSummary
  } finally {
    running = false
  }
}

/**
 * 启动后延迟静默暖机；之后按间隔重跑（跨日会自然重建）。
 */
export function startLibraryMixWarm() {
  if (timer) return
  const tick = () => {
    if (running) {
      console.log('[mix-warm] skip tick: previous round still running')
      return
    }
    warmLibraryMixOnce({ reason: 'interval' }).catch(() => {})
  }
  setTimeout(() => {
    tick()
    timer = setInterval(tick, WARM_INTERVAL_MS)
    timer.unref?.()
  }, WARM_INITIAL_DELAY_MS).unref?.()
  console.log(
    `[mix-warm] scheduled (first in ${Math.round(WARM_INITIAL_DELAY_MS / 1000)}s, every ${Math.round(WARM_INTERVAL_MS / 60000)}min)`,
  )
}

export function stopLibraryMixWarm() {
  if (timer) {
    clearInterval(timer)
    timer = null
  }
}

export function getLibraryMixWarmStatus() {
  return {
    running,
    lastRunAt: lastRunAt || null,
    lastError: lastError || '',
    lastSummary,
    intervalMs: WARM_INTERVAL_MS,
    initialDelayMs: WARM_INITIAL_DELAY_MS,
    /** 调试：当前库内用户曲目粗略规模 */
    sampleTrackCounts: (() => {
      try {
        return listWarmUserIds().slice(0, 5).map((id) => ({
          id,
          tracks: countCachedTracks(getMusicPathsForUser(id)),
        }))
      } catch {
        return []
      }
    })(),
  }
}
