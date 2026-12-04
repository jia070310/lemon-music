/**
 * 车机 / 弱网流畅播放：将本地高码率无损转成 AAC 缓存后流式输出。
 * 无线 CarPlay 与 NAS 抢同一路 WiFi 时，直出 FLAC 容易缓冲欠载一卡一卡。
 *
 * 码率取 128k（原 192k）：无线 CarPlay 本身已占大量 WiFi，再叠 NAS 拉无损易欠载；
 * 128k AAC 约 16KB/s，对同网争用更友好。
 */
import crypto from 'crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { spawn } from 'child_process'
import { assertFfmpegFeatureReady } from './apePlay.js'
import { getAppCacheSubdir } from './appPaths.js'

/** 需要转码降码率的扩展名 */
export const SMOOTH_PLAY_EXTS = new Set([
  '.flac', '.wav', '.aiff', '.aif', '.ape', '.dsf', '.dff', '.wv', '.tak',
])

/** 浏览器直出失败时可转 AAC 修复（假 MP3、缺 PTS、异常封装） */
export const REPAIR_PLAY_EXTS = new Set([
  '.mp3', '.m4a', '.aac', '.ogg', '.oga', '.opus', '.wma',
])

/** AAC 目标码率（kbps）；改动需同步 cacheKey 后缀 */
export const SMOOTH_AAC_BITRATE = 128

/** 同一源文件并发转码合并，避免 HEAD/GET/Range 同时写坏 .partial */
const inflightSmooth = new Map()

export function needsSmoothPlayTranscode(filePath) {
  const ext = path.extname(String(filePath || '')).toLowerCase()
  return SMOOTH_PLAY_EXTS.has(ext)
}

export function canSmoothOrRepairTranscode(filePath) {
  const ext = path.extname(String(filePath || '')).toLowerCase()
  return SMOOTH_PLAY_EXTS.has(ext) || REPAIR_PLAY_EXTS.has(ext)
}

function cacheDir() {
  return getAppCacheSubdir('smooth-play', {
    legacyPaths: [path.join(os.tmpdir(), 'lemon-smooth-play-cache')],
  })
}

function cacheKey(filePath, stat) {
  return crypto
    .createHash('sha1')
    // v2：校验输出大小，丢掉以前并发写坏的短缓存
    .update(`${filePath}|${stat.size}|${stat.mtimeMs}|aac${SMOOTH_AAC_BITRATE}|v2`)
    .digest('hex')
}

function isHealthyAacCache(outPath, srcSize) {
  try {
    const ost = fs.statSync(outPath)
    if (ost.size < 2048) return false
    // 源文件较大但输出极小：多半是杜比解码失败 / 并发截断，播一两秒就卡死闪缓冲
    if (srcSize > 1.5 * 1024 * 1024) {
      const minOut = Math.min(96 * 1024, Math.max(24 * 1024, Math.floor(srcSize * 0.0015)))
      if (ost.size < minOut) return false
    }
    return true
  } catch {
    return false
  }
}

function safeUnlink(p) {
  try {
    if (p && fs.existsSync(p)) fs.unlinkSync(p)
  } catch {}
}

function runFfmpeg(bin, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true })
    let err = ''
    child.stderr?.on('data', (d) => {
      err += d.toString()
      if (err.length > 4000) err = err.slice(-4000)
    })
    child.on('error', (e) => reject(e))
    child.on('close', (code) => {
      if (code === 0) resolve()
      else reject(new Error(`ffmpeg 转码失败${err ? `：${err.split('\n').filter(Boolean).slice(-2).join(' ')}` : ''}`))
    })
  })
}

async function buildSmoothAac(ffmpeg, resolved, stat, out) {
  const tmp = `${out}.partial.${process.pid}.${Date.now()}`
  safeUnlink(tmp)

  const ext = path.extname(resolved).toLowerCase()
  const repairish = REPAIR_PLAY_EXTS.has(ext)
  // 杜比 / 异常封装：忽略错误容易吐出「只有 1 秒」的残片，播完就卡缓冲闪烁
  const args = [
    '-y',
    '-hide_banner',
    '-loglevel', 'error',
    '-fflags', '+genpts',
  ]
  if (repairish && ext !== '.m4a' && ext !== '.mp4' && ext !== '.m4b') {
    args.push('-err_detect', 'ignore_err')
  }
  args.push(
    '-i', resolved,
    '-vn',
    '-map', '0:a:0',
    '-c:a', 'aac',
    '-b:a', `${SMOOTH_AAC_BITRATE}k`,
    '-ac', '2',
    '-ar', '44100',
    '-movflags', '+faststart',
    '-f', 'ipod',
    tmp,
  )

  try {
    await runFfmpeg(ffmpeg, args)
    if (!isHealthyAacCache(tmp, stat.size)) {
      throw new Error('ffmpeg 转码结果过短，可能未正确解码该音频')
    }
    safeUnlink(out)
    fs.renameSync(tmp, out)
  } finally {
    safeUnlink(tmp)
  }
  return out
}

/**
 * 将本地高码率文件转成 AAC/M4A，缓存到临时目录。
 * @returns {Promise<string>} m4a path
 */
export async function ensureSmoothPlayAac(filePath) {
  const ffmpeg = await assertFfmpegFeatureReady('车机流畅播放（需转码为 AAC）')
  const resolved = path.resolve(filePath)
  const stat = fs.statSync(resolved)
  const key = cacheKey(resolved, stat)
  const out = path.join(cacheDir(), `${key}.m4a`)

  if (fs.existsSync(out) && isHealthyAacCache(out, stat.size)) return out
  if (fs.existsSync(out)) safeUnlink(out)

  const hit = inflightSmooth.get(key)
  if (hit) return hit

  const job = buildSmoothAac(ffmpeg, resolved, stat, out)
    .catch((e) => {
      safeUnlink(out)
      throw e
    })
    .finally(() => {
      if (inflightSmooth.get(key) === job) inflightSmooth.delete(key)
    })
  inflightSmooth.set(key, job)
  return job
}

/** 仅预热缓存（不返回文件内容），供连播下一首 */
export async function warmSmoothPlayAac(filePath) {
  if (!needsSmoothPlayTranscode(filePath)) return { warmed: false, reason: 'skip' }
  const resolved = path.resolve(filePath)
  if (!fs.existsSync(resolved)) return { warmed: false, reason: 'missing' }
  const out = await ensureSmoothPlayAac(resolved)
  return { warmed: true, path: out }
}
