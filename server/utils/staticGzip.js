/**
 * 静态资源服务：gzip 压缩（内存缓存）+ 分类型缓存头 + 304 协商。
 *
 * 背景：dist/public 下的主 JS 约 1.2MB、CSS 约 178KB，express.static 默认不压缩且
 * Cache-Control 为 public, max-age=0，手机端每次打开都要重新协商并下载未压缩资源，
 * 首屏（#app 为空）长时间白屏/卡顿。
 *
 * 策略：
 * - 带 hash 的 /assets/*：public, max-age=31536000, immutable（内容不变，永久缓存）
 * - index.html / sw.js / manifest.webmanifest：no-cache（每次协商，保证升级生效）
 * - 其它静态文件（图标等）：public, max-age=86400
 * - 文本类资源（js/css/html/svg/json/manifest/txt）按需 gzip，结果按 mtime+size 缓存在内存
 */
import fs from 'fs'
import path from 'path'
import zlib from 'zlib'

const GZIP_MIN_BYTES = 1024
const GZIP_MAX_CACHE_BYTES = 64 * 1024 * 1024
const GZIP_MAX_ENTRIES = 120

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.mp3': 'audio/mpeg',
  '.flac': 'audio/flac',
}

const COMPRESSIBLE_EXTS = new Set(['.html', '.htm', '.js', '.mjs', '.css', '.json', '.map', '.webmanifest', '.svg', '.txt', '.xml'])

/** @type {Map<string, { mtimeMs: number, size: number, gz: Buffer }>} */
const gzipCache = new Map()
/** @type {Map<string, Promise<Buffer | null>>} */
const gzipInflight = new Map()
let gzipCacheBytes = 0

function contentTypeOf(filePath) {
  const ext = path.extname(filePath).toLowerCase()
  return MIME[ext] || 'application/octet-stream'
}

function acceptsGzip(req) {
  const ae = String(req.headers['accept-encoding'] || '')
  return /\bgzip\b/i.test(ae)
}

function makeEtag(size, mtimeMs, gzip) {
  const mt = Math.floor(Number(mtimeMs) || 0).toString(16)
  return `W/"${Number(size).toString(16)}-${mt}${gzip ? '-gz' : ''}"`
}

function etagMatches(ifNoneMatch, etag) {
  if (!ifNoneMatch) return false
  const target = String(etag).replace(/^W\//, '')
  return String(ifNoneMatch)
    .split(',')
    .map((s) => s.trim().replace(/^W\//, ''))
    .some((v) => v === target || v === '*')
}

function evictGzipCache() {
  while (gzipCache.size > GZIP_MAX_ENTRIES || gzipCacheBytes > GZIP_MAX_CACHE_BYTES) {
    const oldestKey = gzipCache.keys().next().value
    if (oldestKey === undefined) break
    const old = gzipCache.get(oldestKey)
    gzipCache.delete(oldestKey)
    gzipCacheBytes -= old?.gz?.length || 0
  }
}

async function getGzipped(filePath, stat) {
  const hit = gzipCache.get(filePath)
  if (hit && hit.mtimeMs === stat.mtimeMs && hit.size === stat.size) {
    // 刷新 LRU 顺序
    gzipCache.delete(filePath)
    gzipCache.set(filePath, hit)
    return hit.gz
  }
  const pendingKey = `${filePath}:${stat.mtimeMs}:${stat.size}`
  const existing = gzipInflight.get(pendingKey)
  if (existing) return existing
  const task = fs.promises
    .readFile(filePath)
    .then((buf) => new Promise((resolve) => {
      zlib.gzip(buf, { level: 6 }, (err, gz) => {
        if (err || !gz) {
          resolve(null)
          return
        }
        const prev = gzipCache.get(filePath)
        if (prev) gzipCacheBytes -= prev.gz.length
        gzipCache.set(filePath, { mtimeMs: stat.mtimeMs, size: stat.size, gz })
        gzipCacheBytes += gz.length
        evictGzipCache()
        resolve(gz)
      })
    }))
    .catch(() => null)
    .finally(() => {
      gzipInflight.delete(pendingKey)
    })
  gzipInflight.set(pendingKey, task)
  return task
}

function cacheControlFor(relPath) {
  const rel = String(relPath || '').replace(/\\/g, '/')
  const base = path.posix.basename(rel).toLowerCase()
  if (/(?:^|\/)assets\//.test(rel)) {
    // Vite 构建产物文件名带内容 hash，内容不变可永久缓存
    return 'public, max-age=31536000, immutable'
  }
  if (base === 'sw.js') return 'no-cache, no-store, must-revalidate'
  if (base === 'index.html' || base === 'manifest.webmanifest') return 'no-cache'
  return 'public, max-age=86400'
}

/**
 * 发送单个静态文件（带 gzip 与 304）。
 * @param {import('http').IncomingMessage} req
 * @param {import('http').ServerResponse} res
 * @param {string} filePath
 * @param {{ stat?: fs.Stats, cacheControl?: string }} [opts]
 */
export async function sendStaticFile(req, res, filePath, opts = {}) {
  let stat = opts.stat
  if (!stat) {
    try {
      stat = await fs.promises.stat(filePath)
    } catch {
      return false
    }
  }
  if (!stat.isFile()) return false
  const ext = path.extname(filePath).toLowerCase()
  const useGzip = (
    COMPRESSIBLE_EXTS.has(ext)
    && stat.size >= GZIP_MIN_BYTES
    && acceptsGzip(req)
    && !req.headers.range
  )
  let gz = null
  if (useGzip) {
    try { gz = await getGzipped(filePath, stat) } catch { gz = null }
  }
  const etag = makeEtag(stat.size, stat.mtimeMs, Boolean(gz))
  res.setHeader('Content-Type', contentTypeOf(filePath))
  res.setHeader('Cache-Control', opts.cacheControl || 'no-cache')
  res.setHeader('ETag', etag)
  res.setHeader('Last-Modified', stat.mtime.toUTCString())
  res.vary('Accept-Encoding')
  if (etagMatches(req.headers['if-none-match'], etag)) {
    res.statusCode = 304
    res.removeHeader('Content-Length')
    res.end()
    return true
  }
  if (gz) {
    res.setHeader('Content-Encoding', 'gzip')
    res.setHeader('Content-Length', String(gz.length))
    if (req.method === 'HEAD') {
      res.end()
      return true
    }
    res.end(gz)
    return true
  }
  res.setHeader('Content-Length', String(stat.size))
  if (req.method === 'HEAD') {
    res.end()
    return true
  }
  await new Promise((resolve) => {
    const stream = fs.createReadStream(filePath)
    stream.on('error', () => {
      try { res.destroy() } catch {}
      resolve()
    })
    stream.on('end', resolve)
    res.on('close', () => {
      try { stream.destroy() } catch {}
      resolve()
    })
    stream.pipe(res)
  })
  return true
}

/** 静态目录中间件：替代 express.static，支持 gzip + 长缓存 */
export function createStaticGzip(publicDir) {
  const root = path.resolve(publicDir)
  return function staticGzipMiddleware(req, res, next) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next()
    let rel
    try {
      rel = decodeURIComponent(String(req.path || ''))
    } catch {
      return next()
    }
    if (!rel || rel === '/' || rel.includes('\0')) return next()
    const filePath = path.resolve(root, `.${rel.startsWith('/') ? rel : `/${rel}`}`)
    if (filePath !== root && !filePath.startsWith(root + path.sep)) return next()
    fs.stat(filePath, (err, stat) => {
      if (err || !stat.isFile()) return next()
      sendStaticFile(req, res, filePath, {
        stat,
        cacheControl: cacheControlFor(rel),
      }).catch(() => {
        if (!res.headersSent) next()
      })
    })
  }
}

/** SPA 回退：始终返回 index.html（no-cache，带 gzip） */
export function sendSpaIndex(req, res, publicIndex) {
  return sendStaticFile(req, res, publicIndex, { cacheControl: 'no-cache' }).then((ok) => {
    if (!ok && !res.headersSent) {
      res.statusCode = 404
      res.end('index.html not found')
    }
  })
}
