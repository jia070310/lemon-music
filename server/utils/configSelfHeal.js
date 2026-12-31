/**
 * 配置目录「冗余嵌套副本」自检与自愈。
 *
 * 背景：旧版卸载保留数据 / 恢复脚本异常时，会把整份 config 再拷进 config 子目录，
 * 每卸载重装一次多套一层（config/config/config/...），可膨胀到几十 GB、十几万文件，
 * 导致安装 / 升级越来越慢（复制一份嵌套链），并把下载目录里可重建的 cache 也一起搬。
 *
 * 判定与清理只针对 `<CONFIG_PATH>/config` 这一个位置：
 * 真实配置只读写 CONFIG_PATH 顶层（lx-music.db / *.json / cache / plugins ...），
 * 应用从不使用子目录 `config`。只有「子目录里再套一层 config」或「子目录里也有
 * lx-music.db」时才认定是历史 bug 留下的副本，避免误删任何未知目录。
 */
import fs from 'fs'
import fsp from 'fs/promises'
import path from 'path'
import { getConfigRoot } from './appPaths.js'

const MAX_LEVELS = 24
const SIZE_BUDGET_MS = 4500
const CLEANUP_SIZE_BUDGET_MS = 20000
const STATE_FILE = 'config-selfheal.json'

let cleaning = false
let sizeCache = null // { at, bytes, files, partial }

function statePath() {
  return path.join(getConfigRoot(), STATE_FILE)
}

function safeLstat(p) {
  try { return fs.lstatSync(p) } catch { return null }
}

function readState() {
  try {
    const raw = fs.readFileSync(statePath(), 'utf8')
    const j = JSON.parse(raw)
    return j && typeof j === 'object' ? j : null
  } catch {
    return null
  }
}

function writeState(state) {
  try {
    fs.writeFileSync(statePath(), JSON.stringify(state, null, 2))
  } catch {}
}

/** 同步、轻量地判断是否存在嵌套副本（只看几层目录，不遍历文件） */
export function inspectConfigNestingSync() {
  const root = getConfigRoot()
  const top = path.join(root, 'config')
  const st = safeLstat(top)
  if (!st || !st.isDirectory()) return { found: false, levels: 0, dirs: [] }

  // 证据 1：config 里又套了一层 config；证据 2：config 里也有一份 lx-music.db
  const deeper = safeLstat(path.join(top, 'config'))
  const hasDb = fs.existsSync(path.join(top, 'lx-music.db'))
  if (!(deeper && deeper.isDirectory()) && !hasDb) {
    return { found: false, levels: 0, dirs: [] }
  }

  const dirs = []
  let cur = top
  for (let i = 0; i < MAX_LEVELS; i++) {
    const s = safeLstat(cur)
    if (!s || !s.isDirectory()) break
    dirs.push(path.relative(root, cur))
    cur = path.join(cur, 'config')
  }
  return { found: dirs.length > 0, levels: dirs.length, dirs }
}

async function measureTree(target, budgetMs = SIZE_BUDGET_MS) {
  const startedAt = Date.now()
  let bytes = 0
  let files = 0
  let partial = false
  const stack = [target]
  while (stack.length) {
    if (Date.now() - startedAt > budgetMs) { partial = true; break }
    const dir = stack.pop()
    let entries
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const ent of entries) {
      if (Date.now() - startedAt > budgetMs) { partial = true; break }
      const p = path.join(dir, ent.name)
      if (ent.isSymbolicLink()) continue
      if (ent.isDirectory()) { stack.push(p); continue }
      if (ent.isFile()) {
        try {
          const s = await fsp.stat(p)
          bytes += s.size || 0
          files += 1
        } catch {}
      }
    }
    if (partial) break
  }
  return { bytes, files, partial }
}

function ensureSizeMeasurement() {
  const inspecting = inspectConfigNestingSync()
  if (!inspecting.found) {
    sizeCache = null
    return
  }
  if (sizeCache && Date.now() - sizeCache.at < 60_000) return
  if (sizeCache?.measuring) return
  const cache = { at: Date.now(), measuring: true, bytes: sizeCache?.bytes || 0, files: sizeCache?.files || 0, partial: true }
  sizeCache = cache
  const top = path.join(getConfigRoot(), 'config')
  measureTree(top, SIZE_BUDGET_MS)
    .then((r) => {
      sizeCache = { at: Date.now(), measuring: false, ...r }
    })
    .catch(() => {
      sizeCache = { at: Date.now(), measuring: false, bytes: 0, files: 0, partial: true }
    })
}

/** 供设置页展示的检测结果（不阻塞：大小在后台统计） */
export function getConfigNestingReport() {
  const inspect = inspectConfigNestingSync()
  if (inspect.found) ensureSizeMeasurement()
  let bytes = null
  let files = null
  let partial = false
  if (inspect.found && sizeCache) {
    bytes = sizeCache.bytes || 0
    files = sizeCache.files || 0
    partial = Boolean(sizeCache.partial)
  }
  return {
    nesting: {
      found: inspect.found,
      levels: inspect.levels,
      bytes,
      files,
      partial: inspect.found && (partial || bytes === null),
      measuring: Boolean(sizeCache?.measuring),
    },
    cleaning,
    lastCleanup: readState(),
  }
}

/**
 * 清理 `<CONFIG_PATH>/config` 冗余副本（真实配置在顶层，不受影响）。
 * 删除前再次校验目标确为目录、非符号链接、且位于配置根下。
 */
export async function cleanupConfigNesting({ reason = 'manual' } = {}) {
  if (cleaning) {
    return { ok: false, busy: true, message: '正在清理中，请稍候' }
  }
  const root = getConfigRoot()
  const inspect = inspectConfigNestingSync()
  if (!inspect.found) {
    // 没有可清理项时保留上一次清理记录（供设置页展示「上次清理」）
    return { ok: true, removed: false, levels: 0, bytes: 0, files: 0, at: new Date().toISOString(), reason }
  }

  cleaning = true
  try {
    const target = path.join(root, 'config')
    const st = fs.lstatSync(target)
    if (!st.isDirectory()) throw new Error('目标不是目录，已跳过')
    const rootReal = await fsp.realpath(root)
    const targetReal = await fsp.realpath(target)
    if (targetReal === rootReal || !targetReal.startsWith(rootReal + path.sep)) {
      throw new Error('目标路径异常，已跳过')
    }
    const measured = await measureTree(target, CLEANUP_SIZE_BUDGET_MS)
    await fsp.rm(target, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 })
    const res = {
      ok: true,
      removed: true,
      levels: inspect.levels,
      dirs: inspect.dirs,
      bytes: measured.bytes,
      files: measured.files,
      partial: measured.partial,
      at: new Date().toISOString(),
      reason,
    }
    writeState(res)
    console.log(`[config-selfheal] removed nested config copies levels=${inspect.levels} bytes=${measured.bytes} files=${measured.files} reason=${reason}`)
    return res
  } catch (e) {
    const res = {
      ok: false,
      removed: false,
      levels: inspect.levels,
      error: e?.message || String(e),
      at: new Date().toISOString(),
      reason,
    }
    writeState(res)
    console.warn('[config-selfheal] cleanup failed:', res.error)
    return res
  } finally {
    cleaning = false
    sizeCache = null
  }
}

/**
 * 服务启动后台自愈：默认延迟 20s（避开启动高峰），发现历史遗留的嵌套副本自动清理。
 * 用户无需进设置页；清理结果写入 config-selfheal.json，可在「设置 → 存储整理」查看。
 */
export function scheduleConfigSelfHeal(delayMs = 20000) {
  const t = setTimeout(() => {
    try {
      const inspect = inspectConfigNestingSync()
      if (!inspect.found) return
      cleanupConfigNesting({ reason: 'auto' }).catch(() => {})
    } catch {}
  }, delayMs)
  t.unref?.()
}
