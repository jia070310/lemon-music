/**
 * 周期 / 手动探针：对激活音源×平台做 search → musicUrl，记录耗时与成败。
 * 判定偏保守，但带单格/整轮时限与超时快退，避免上游挂起时拖死整站。
 */
import { searchMusic, AVAILABLE_SOURCES } from '../plugin/onlineMediaRegistry.js'
import {
  getActiveSources,
  requestSourceWithMeta,
  searchPluginMedia,
  hasPluginSource,
} from '../sourceManager.js'
import { buildMusicInfo } from './musicInfo.js'
import { getUnionActiveSourceIds, listUserIdsUsingSource } from './activeSources.js'
import { isValidPlatformKey, PLATFORM_LABELS, CORE_PLATFORM_ORDER } from './platformCatalog.js'
import {
  getProbeConfig,
  setProbeConfig,
  setProbeMeta,
  recordProbeOutcome,
  getProbePublicBySource,
  FAIL_STREAK_DISABLE,
} from './sourceProbeStore.js'
import { applyPreviewAutoClose } from './enabledPlatforms.js'
import { logRuntime } from './runtimeLog.js'

const PROBEABLE_PLATFORMS = new Set([
  ...CORE_PLATFORM_ORDER,
  ...Object.keys(AVAILABLE_SOURCES || {}),
  ...Object.keys(PLATFORM_LABELS || {}),
])

/** 中英混搭，避免单曲目/单语种搜空就判死 */
const PROBE_KEYWORDS = [
  '晴天',
  '告白气球',
  '海阔天空',
  '夜曲',
  '稻香',
  '演员',
  'Shape of You',
  'Someone Like You',
]
const PROBE_QUALITY_ORDER = ['128k', '320k', 'flac', 'flac24bit']

/** 单次搜索/取链上限（handler 自身约 12s；外层再收紧，避免双层硬等） */
const PROBE_SEARCH_TIMEOUT_MS = 10_000
const PROBE_URL_TIMEOUT_MS = 10_000
/** 单格（音源×平台）总预算：超时后停止换词/换曲 */
const CELL_BUDGET_MS = 18_000
/** 整轮总预算：超时剩余格软跳过，避免拖垮 Node */
const ROUND_BUDGET_MS = 90_000
const MAX_KEYWORD_TRIES = 2
const MAX_TRACK_TRIES = 2
const MAX_QUALITY_TRIES = 1
/** 与播放共用出站槽位（上限 3）；探针并发 1，避免挤死切歌/暂停 */
const CONCURRENCY = 1

let timer = null
let started = false
let running = false
let currentIntervalMin = 60
/** @type {{ done: number, total: number, ok: number, fail: number, reason: string } | null} */
let liveProgress = null
/** 当前轮截止时间（ms epoch） */
let roundDeadlineAt = 0
/** 只有定时轮（schedule）的连续失败才累计用于自动关闭平台解析；手动/启动/单测不触发 */
let currentRoundCountsForAutoDisable = false

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms))
}

function withTimeout(promise, ms, message) {
  let timerId
  return Promise.race([
    promise.finally(() => clearTimeout(timerId)),
    new Promise((_, reject) => {
      timerId = setTimeout(() => reject(new Error(message || '探针超时')), ms)
    }),
  ])
}

function isTimeoutLikeError(message = '', code = '') {
  if (code === 'PROBE_TIMEOUT' || code === 'PROBE_CELL_BUDGET' || code === 'PROBE_ROUND_BUDGET') return true
  return /超时|timeout|deadline|ETIMEDOUT|ESOCKETTIMEDOUT|时间预算|硬超时|awaiting headers/i.test(String(message || ''))
}

function rotateKeywords() {
  const start = Math.floor(Date.now() / 60000) % PROBE_KEYWORDS.length
  return [...PROBE_KEYWORDS.slice(start), ...PROBE_KEYWORDS.slice(0, start)]
}

function listUsersWithSource(sourceId) {
  return listUserIdsUsingSource(sourceId)
}

function collectProbeTargets() {
  const active = getActiveSources()
  const union = new Set(getUnionActiveSourceIds())
  const targets = []
  for (const entry of active) {
    if (!entry?.id || !entry?.handler) continue
    if (union.size && !union.has(entry.id)) continue
    const plats = Object.keys(entry.sources || {}).filter((k) => isValidPlatformKey(k))
    for (const platform of plats) {
      const info = entry.sources?.[platform]
      const actions = Array.isArray(info?.actions) ? info.actions : []
      // 未声明 actions 视为支持 musicUrl
      if (actions.length && !actions.includes('musicUrl')) continue
      const type = String(info?.type || 'music').toLowerCase()
      if (type && type !== 'music') continue
      // 跳过脚本杂项 key（如 git），只测已知音乐平台或明确声明的 music 平台
      if (!PROBEABLE_PLATFORMS.has(platform) && !info?.name) continue
      if (!PROBEABLE_PLATFORMS.has(platform) && !/music|song|audio/i.test(String(info?.name || ''))) continue
      targets.push({ sourceId: entry.id, platform, sourceName: entry.name || entry.id })
    }
  }
  return targets
}

function pickQualities(sourceId, platform) {
  const entry = getActiveSources().find((s) => s?.id === sourceId)
  const declared = entry?.sources?.[platform]?.qualitys
  const list = Array.isArray(declared) && declared.length
    ? declared.map(String).filter(Boolean)
    : ['128k', '320k']
  const ordered = [
    ...PROBE_QUALITY_ORDER.filter((q) => list.includes(q)),
    ...list.filter((q) => !PROBE_QUALITY_ORDER.includes(q)),
  ]
  const uniq = [...new Set(ordered)]
  return (uniq.length ? uniq : ['128k']).slice(0, MAX_QUALITY_TRIES)
}

function collectTracks(search) {
  const list = Array.isArray(search?.list) ? search.list : []
  return list
    .filter((t) => t && (t.songId || t.songmid || t.hash || t.id || t.rid))
    .slice(0, MAX_TRACK_TRIES)
}

/**
 * 与正式搜索路由一致：内置平台走 online media，MusicFree 走插件搜索。
 */
async function searchForProbe(platform, keyword, sourceId) {
  const allow = [sourceId]
  if (AVAILABLE_SOURCES[platform]) {
    return searchMusic(keyword, platform, 1, 8, { allowedSourceIds: allow })
  }
  if (hasPluginSource(platform, allow)) {
    return searchPluginMedia(platform, keyword, 1, 8, 'music', allow)
  }
  if (CORE_PLATFORM_ORDER.includes(platform)) {
    return searchMusic(keyword, platform, 1, 8, { allowedSourceIds: allow })
  }
  const err = new Error('该平台无搜索能力（仅取链），无法用搜歌判定；不按失效处理')
  err.code = 'PROBE_NO_SEARCH'
  throw err
}

function isSoftProbeError(message = '', code = '') {
  if (code === 'PROBE_NO_SEARCH' || code === 'PROBE_ROUND_BUDGET') return true
  const msg = String(message || '')
  return /无搜索能力|仅取链|仅提供播放取链|不支持搜索|搜索无结果|没有可用的插件音源|本轮监测超时|已跳过/i.test(msg)
}

async function tryMusicUrl(sourceId, platform, track, quality, timeoutMs = PROBE_URL_TIMEOUT_MS) {
  const musicInfo = buildMusicInfo({
    ...track,
    source: platform,
    quality,
  })
  // 探针超时也要真正取消内层音源请求，避免探针超时后还占着出站槽位与播放抢资源
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, Math.max(1, Number(timeoutMs) || 1))
  try {
    await requestSourceWithMeta(platform, 'musicUrl', {
      type: quality,
      quality,
      musicInfo,
    }, {
      preferredSourceId: sourceId,
      allowedSourceIds: [sourceId],
      fallbackMode: 'ask',
      userId: null,
      signal: controller.signal,
    })
  } catch (e) {
    if (timedOut) throw new Error('取链超时')
    throw e
  } finally {
    clearTimeout(timer)
  }
}

function remainingRoundMs() {
  return roundDeadlineAt ? Math.max(0, roundDeadlineAt - Date.now()) : Infinity
}

async function probeOne({ sourceId, platform }) {
  const t0 = Date.now()
  let lastError = ''
  let soft = false

  if (remainingRoundMs() <= 0) {
    return recordAndMaybeDisable(sourceId, platform, {
      ok: false,
      ms: 0,
      error: '本轮监测超时，已跳过',
      soft: true,
    })
  }

  const cellDeadline = Math.min(t0 + CELL_BUDGET_MS, roundDeadlineAt || (t0 + CELL_BUDGET_MS))
  const qualities = pickQualities(sourceId, platform)
  const keywords = rotateKeywords().slice(0, MAX_KEYWORD_TRIES)

  for (let ki = 0; ki < keywords.length; ki++) {
    if (Date.now() >= cellDeadline) {
      lastError = '单格监测超时'
      soft = false
      break
    }
    const keyword = keywords[ki]
    const searchBudget = Math.min(PROBE_SEARCH_TIMEOUT_MS, Math.max(800, cellDeadline - Date.now()))
    let search
    try {
      search = await withTimeout(
        searchForProbe(platform, keyword, sourceId),
        searchBudget,
        '搜索超时',
      )
    } catch (e) {
      lastError = e?.message || String(e) || '搜索失败'
      // 搜索这层失败（上游限流/2001/超时/无结果）不能证明该源「取链」不可用：
      // 一律按软失败记观察，不累加连续失败；只有搜到候选后取链失败才算硬失败
      soft = true
      if (e?.code === 'PROBE_NO_SEARCH') break
      // 超时 / 挂起：不再换词硬撑，避免堆积出站请求
      if (isTimeoutLikeError(lastError, e?.code)) break
      if (ki < keywords.length - 1) await sleep(120)
      continue
    }

    const tracks = collectTracks(search)
    if (!tracks.length) {
      lastError = `搜索无结果（${keyword}）`
      soft = true
      if (ki < keywords.length - 1) await sleep(120)
      continue
    }

    // 已搜到候选：后续取链失败算硬失败（可自动关闭）
    soft = false
    for (const track of tracks) {
      for (const quality of qualities) {
        if (Date.now() >= cellDeadline) {
          lastError = '单格监测超时'
          soft = false
          return recordAndMaybeDisable(sourceId, platform, {
            ok: false,
            ms: Date.now() - t0,
            error: lastError,
            soft,
          })
        }
        const urlBudget = Math.min(PROBE_URL_TIMEOUT_MS, Math.max(800, cellDeadline - Date.now()))
        try {
          await tryMusicUrl(sourceId, platform, track, quality, urlBudget)
          const ms = Date.now() - t0
          return recordAndMaybeDisable(sourceId, platform, { ok: true, ms })
        } catch (e) {
          lastError = e?.message || String(e) || '取链失败'
          // 上游超时：立刻结束本格，勿再试下一曲/音质（会占满出站槽位拖死播放）
          if (isTimeoutLikeError(lastError, e?.code)) {
            soft = false
            return recordAndMaybeDisable(sourceId, platform, {
              ok: false,
              ms: Date.now() - t0,
              error: lastError,
              soft,
            })
          }
        }
      }
    }
    if (ki < keywords.length - 1) await sleep(120)
  }

  const ms = Date.now() - t0
  return recordAndMaybeDisable(sourceId, platform, {
    ok: false,
    ms,
    error: lastError || '探针失败',
    soft,
  })
}

function recordAndMaybeDisable(sourceId, platform, result) {
  // 手动 / 启动 / 单测轮次只作展示参考，不累加连续失败、不参与自动关闭与排序惩罚
  const effective = currentRoundCountsForAutoDisable ? result : { ...result, soft: true }
  const { shouldDisable, summary, failStreak } = recordProbeOutcome(sourceId, platform, effective)
  const cfg = getProbeConfig()
  if (shouldDisable && cfg.autoDisable && currentRoundCountsForAutoDisable) {
    const label = `${platform} · 监测连续失败`
    for (const userId of listUsersWithSource(sourceId)) {
      try {
        applyPreviewAutoClose(userId, sourceId, platform, label)
      } catch {}
    }
    try {
      logRuntime('warn', 'source-probe', `自动关闭平台解析 ${sourceId}/${platform}（连续失败 ${failStreak}）`)
    } catch {}
  }
  return { sourceId, platform, ...result, summary, failStreak }
}

function bumpProgress(result) {
  if (!liveProgress) return
  liveProgress.done += 1
  if (result?.ok) liveProgress.ok += 1
  else liveProgress.fail += 1
  try {
    setProbeMeta({
      lastOk: liveProgress.ok,
      lastFail: liveProgress.fail,
      lastTotal: liveProgress.total,
      progressDone: liveProgress.done,
      progressTotal: liveProgress.total,
    })
  } catch {}
}

async function mapPool(items, limit, worker) {
  const results = []
  let i = 0
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++
      results[idx] = await worker(items[idx])
    }
  })
  await Promise.all(runners)
  return results
}

/**
 * @param {{ reason?: string, sourceIds?: string[] }} [opts]
 * sourceIds：仅测这些音源（手动单测）；空则测全部激活音源
 */
export async function runSourceProbeRound({ reason = 'schedule', sourceIds = null } = {}) {
  if (running) {
    return { ok: false, skipped: true, reason: 'busy' }
  }
  running = true
  const startedAt = new Date().toISOString()
  roundDeadlineAt = Date.now() + ROUND_BUDGET_MS
  currentRoundCountsForAutoDisable = reason === 'schedule'
  liveProgress = { done: 0, total: 0, ok: 0, fail: 0, reason }
  try {
    const filterIds = Array.isArray(sourceIds)
      ? [...new Set(sourceIds.map((id) => String(id || '').trim()).filter(Boolean))]
      : []
    let targets = collectProbeTargets()
    if (filterIds.length) {
      const allow = new Set(filterIds)
      targets = targets.filter((t) => allow.has(String(t.sourceId)))
    }
    liveProgress.total = targets.length
    if (!targets.length) {
      setProbeMeta({
        lastRunAt: startedAt,
        lastFinishedAt: new Date().toISOString(),
        lastReason: reason,
        lastOk: 0,
        lastFail: 0,
        lastTotal: 0,
        lastError: filterIds.length ? '指定音源无可测平台（需已激活且支持取链）' : '无激活音源可测',
        progressDone: 0,
        progressTotal: 0,
      })
      return {
        ok: true,
        total: 0,
        okCount: 0,
        failCount: 0,
        results: [],
        sourceIds: filterIds,
      }
    }
    setProbeMeta({
      lastRunAt: startedAt,
      lastReason: reason,
      lastOk: 0,
      lastFail: 0,
      lastTotal: targets.length,
      lastError: '',
      progressDone: 0,
      progressTotal: targets.length,
    })
    const results = await mapPool(targets, CONCURRENCY, async (target) => {
      const result = await probeOne(target)
      bumpProgress(result)
      return result
    })
    const ok = results.filter((r) => r?.ok).length
    const fail = results.length - ok
    const skipped = results.filter((r) => /本轮监测超时/.test(String(r?.error || ''))).length
    const budgetNote = skipped
      ? `（${skipped} 格因整轮时限跳过）`
      : ''
    setProbeMeta({
      lastRunAt: startedAt,
      lastFinishedAt: new Date().toISOString(),
      lastReason: reason,
      lastOk: ok,
      lastFail: fail,
      lastTotal: results.length,
      lastError: '',
      progressDone: results.length,
      progressTotal: results.length,
    })
    console.log(`[source-probe] ${reason}${filterIds.length ? ` [${filterIds.join(',')}]` : ''}: ${ok}/${results.length} 成功${budgetNote}`)
    return {
      ok: true,
      total: results.length,
      okCount: ok,
      failCount: fail,
      results,
      sourceIds: filterIds,
    }
  } catch (e) {
    setProbeMeta({
      lastRunAt: startedAt,
      lastFinishedAt: new Date().toISOString(),
      lastReason: reason,
      lastError: e?.message || String(e),
    })
    console.warn('[source-probe]', e?.message || e)
    return { ok: false, error: e?.message || String(e) }
  } finally {
    running = false
    liveProgress = null
    roundDeadlineAt = 0
  }
}

/**
 * 启动一轮探针并立即返回（不阻塞 HTTP）。已在跑则 skipped。
 */
export function startSourceProbeRound(opts = {}) {
  if (running) {
    return { ok: true, skipped: true, reason: 'busy', status: getSourceProbeStatus() }
  }
  runSourceProbeRound(opts).catch((e) => {
    console.warn('[source-probe] background', e?.message || e)
  })
  return { ok: true, started: true, skipped: false, status: getSourceProbeStatus() }
}

function clearTimer() {
  if (timer) {
    clearInterval(timer)
    timer = null
  }
}

export function rescheduleSourceProbe() {
  const cfg = getProbeConfig()
  currentIntervalMin = cfg.intervalMin
  clearTimer()
  if (!started || !cfg.enabled) return
  const ms = Math.max(15, cfg.intervalMin) * 60 * 1000
  timer = setInterval(() => {
    const live = getProbeConfig()
    if (!live.enabled) return
    runSourceProbeRound({ reason: 'schedule' }).catch(() => {})
  }, ms)
  timer.unref?.()
}

export function startSourceProbeScheduler() {
  if (started) return
  started = true
  const cfg = getProbeConfig()
  currentIntervalMin = cfg.intervalMin
  // 启动后错开，避开开机高峰
  setTimeout(() => {
    if (!getProbeConfig().enabled) return
    runSourceProbeRound({ reason: 'boot' }).catch(() => {})
  }, 3 * 60 * 1000).unref?.()
  rescheduleSourceProbe()
  console.log(`[source-probe] 已安排音源监测（${cfg.enabled ? `每 ${cfg.intervalMin} 分钟` : '已关闭'}）`)
}

export function stopSourceProbeScheduler() {
  clearTimer()
  started = false
}

export function updateProbeScheduleConfig(patch = {}) {
  const cfg = setProbeConfig(patch)
  if (started) rescheduleSourceProbe()
  return cfg
}

export function getSourceProbeStatus() {
  const progress = liveProgress
    ? {
        done: liveProgress.done,
        total: liveProgress.total,
        ok: liveProgress.ok,
        fail: liveProgress.fail,
        reason: liveProgress.reason,
      }
    : null
  return {
    ...getProbePublicBySource(),
    running,
    progress,
    scheduled: started,
    intervalMin: currentIntervalMin,
    failStreakDisable: FAIL_STREAK_DISABLE,
  }
}

export function isSourceProbeRunning() {
  return running
}
