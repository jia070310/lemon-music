import fs from 'fs'
import os from 'os'
import path from 'path'
import { fileURLToPath } from 'url'
import needle from 'needle'
import {
  buildGithubAccelerateUrls,
  isGithubOriginUrl,
  rawToJsdelivrUrls,
} from '../utils/githubAccelerate.js'
import { importPluginZip, listPluginCatalog } from './pluginStore.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const LOCAL_CATALOG = path.resolve(__dirname, '../../plugin-packs/catalog.json')

const REPO = 'jia070310/lemon-music'
const BRANCH = 'main'
const CATALOG_RAW = `https://raw.githubusercontent.com/${REPO}/${BRANCH}/plugin-packs/catalog.json`
const CATALOG_GITHUB = `https://github.com/${REPO}/raw/${BRANCH}/plugin-packs/catalog.json`

const CACHE_TTL_MS = 10 * 60 * 1000
/** @type {{ at: number, data: object, source: string } | null} */
let cache = null

function catalogCandidateUrls() {
  // 先加速代理 / 直连；jsDelivr 带 cache-bust，避免一直吃到空目录旧缓存
  const bust = `v=${Date.now()}`
  const jsdelivr = rawToJsdelivrUrls(CATALOG_RAW).map((u) => `${u}${u.includes('?') ? '&' : '?'}${bust}`)
  const proxies = buildGithubAccelerateUrls(CATALOG_RAW).slice(0, 6)
  return [...new Set([
    ...proxies,
    CATALOG_RAW,
    CATALOG_GITHUB,
    ...jsdelivr,
  ])]
}

function catalogScore(data) {
  return Array.isArray(data?.plugins) ? data.plugins.length : -1
}

/** 支持 catalog.json 内行注释与块注释（JSONC） */
function stripJsonComments(text) {
  let out = ''
  let i = 0
  const s = String(text || '')
  let inStr = false
  let esc = false
  while (i < s.length) {
    const ch = s[i]
    const next = s[i + 1]
    if (inStr) {
      out += ch
      if (esc) esc = false
      else if (ch === '\\') esc = true
      else if (ch === '"') inStr = false
      i += 1
      continue
    }
    if (ch === '"') {
      inStr = true
      out += ch
      i += 1
      continue
    }
    if (ch === '/' && next === '/') {
      i += 2
      while (i < s.length && s[i] !== '\n') i += 1
      continue
    }
    if (ch === '/' && next === '*') {
      i += 2
      while (i + 1 < s.length && !(s[i] === '*' && s[i + 1] === '/')) i += 1
      i = Math.min(i + 2, s.length)
      continue
    }
    out += ch
    i += 1
  }
  return out
}

function parseCatalogJson(text) {
  return JSON.parse(stripJsonComments(text))
}

function readLocalCatalogFile() {
  if (!fs.existsSync(LOCAL_CATALOG)) return null
  const raw = parseCatalogJson(fs.readFileSync(LOCAL_CATALOG, 'utf8'))
  if (!Array.isArray(raw?.plugins)) return null
  const data = normalizeCatalog(raw)
  data.source = `file://${LOCAL_CATALOG}`
  return data
}

async function fetchJson(url, timeout = 8000) {
  const res = await needle('get', url, {
    open_timeout: Math.min(timeout, 5000),
    response_timeout: timeout,
    follow_max: 3,
    compressed: true,
    headers: {
      Accept: 'application/json,text/plain,*/*',
      'User-Agent': 'lemon-music-plugin-store',
    },
  })
  if (res.statusCode && res.statusCode >= 400) {
    throw new Error(`HTTP ${res.statusCode}`)
  }
  let body = res.body
  if (Buffer.isBuffer(body)) body = body.toString('utf8')
  if (typeof body === 'string') {
    const text = body.trim()
    if (!text) throw new Error('空响应')
    return parseCatalogJson(text)
  }
  if (body && typeof body === 'object') return body
  throw new Error('无法解析目录 JSON')
}

/** 将 zip 链展开为下载候选：仅 GitHub 源站才套加速器 / jsDelivr，其它直连 */
function expandPluginZipUrls(zipUrl) {
  const origin = String(zipUrl || '').trim()
  if (!origin || !/^https?:\/\//i.test(origin)) return { origin: '', preferred: '', urls: [] }

  // 非 GitHub（自建 CDN、对象存储、网盘直链等）：绝不套 gh-proxy
  if (!isGithubOriginUrl(origin)) {
    return { origin, preferred: origin, urls: [origin], github: false }
  }

  let rawish = origin
  const m = origin.match(/^https?:\/\/github\.com\/([^/]+)\/([^/]+)\/raw\/(.+)$/i)
  if (m) {
    rawish = `https://raw.githubusercontent.com/${m[1]}/${m[2]}/${m[3]}`
  }

  const jsdelivr = rawToJsdelivrUrls(rawish)
  // 加速器在前，直连兜底
  const urls = [...new Set([
    ...buildGithubAccelerateUrls(origin),
    ...buildGithubAccelerateUrls(rawish, { jsdelivr }),
    origin,
    rawish,
  ].filter(Boolean))]

  return {
    origin,
    preferred: urls[0] || origin,
    urls,
    github: true,
  }
}

function normalizeCatalog(raw) {
  const plugins = Array.isArray(raw?.plugins) ? raw.plugins : []
  const list = []
  for (const p of plugins) {
    const id = String(p?.id || '').trim()
    const rawZip = String(p?.zipUrl || p?.zip || p?.url || '').trim()
    if (!id || !rawZip) continue
    if (!/^https?:\/\//i.test(rawZip)) continue
    const expanded = expandPluginZipUrls(rawZip)
    list.push({
      id,
      name: String(p.name || id).trim(),
      version: String(p.version || '').trim(),
      description: String(p.description || '').trim(),
      capabilities: Array.isArray(p.capabilities)
        ? p.capabilities.map((c) => String(c || '').trim()).filter(Boolean)
        : [],
      badge: String(p.badge || p.storeBadge || '').trim(),
      // GitHub：展示/安装优先加速链；其它源站仅直连
      zipUrl: expanded.preferred,
      zipUrlOrigin: expanded.origin,
      zipUrls: expanded.urls,
      zipUrlGithub: Boolean(expanded.github),
      homepage: String(p.homepage || '').trim(),
    })
  }
  return {
    version: Number(raw?.version) || 1,
    updatedAt: String(raw?.updatedAt || '').trim(),
    source: '',
    plugins: list,
  }
}

/**
 * 拉取 GitHub 托管的在线插件目录（带短缓存与加速镜像）。
 * @param {{ force?: boolean }} [opts]
 */
export async function fetchOnlinePluginCatalog(opts = {}) {
  const force = Boolean(opts.force)
  if (!force && cache && Date.now() - cache.at < CACHE_TTL_MS && catalogScore(cache.data) > 0) {
    return { ...cache.data, source: cache.source, cached: true }
  }

  const errors = []
  let local = null
  try {
    local = readLocalCatalogFile()
  } catch (e) {
    errors.push(`local: ${e?.message || e}`)
  }

  // 非强制：本地已有条目则秒开（避免被 CDN 空缓存盖掉）
  if (!force && local && catalogScore(local) > 0) {
    cache = { at: Date.now(), data: local, source: local.source }
    return { ...local, cached: false, localFallback: true }
  }

  let best = null
  for (const url of catalogCandidateUrls()) {
    try {
      const raw = await fetchJson(url)
      if (!Array.isArray(raw?.plugins)) {
        errors.push(`${url}: 无效目录`)
        continue
      }
      const data = normalizeCatalog(raw)
      data.source = url
      // 跳过空目录：多半是镜像尚未刷新到最新 commit
      if (catalogScore(data) <= 0) {
        errors.push(`${url}: 空目录(跳过)`)
        continue
      }
      if (!best || catalogScore(data) >= catalogScore(best)) {
        best = data
      }
      // 已拿到非空目录即可返回
      cache = { at: Date.now(), data: best, source: best.source }
      return { ...best, cached: false }
    } catch (e) {
      errors.push(`${url}: ${e?.message || e}`)
    }
  }

  if (best && catalogScore(best) > 0) {
    cache = { at: Date.now(), data: best, source: best.source }
    return { ...best, cached: false }
  }

  if (local && catalogScore(local) > 0) {
    cache = { at: Date.now(), data: local, source: local.source }
    return { ...local, cached: false, localFallback: true }
  }

  if (cache?.data && catalogScore(cache.data) > 0) {
    return { ...cache.data, source: cache.source, cached: true, stale: true }
  }

  // 真的只有空目录时才返回空（保持结构）
  if (local) {
    cache = { at: Date.now(), data: local, source: local.source }
    return { ...local, cached: false, localFallback: true }
  }

  throw Object.assign(
    new Error(`无法获取在线插件目录（已尝试 ${errors.length} 个地址）`),
    { code: 'CATALOG_FETCH_FAILED', details: errors.slice(0, 6) },
  )
}

function zipDownloadCandidates(zipUrl, extraUrls = []) {
  const origin = String(zipUrl || '').trim()
  // 若已是加速链，还原出原始 GitHub URL 再统一展开，避免套娃代理
  let base = origin
  const proxied = origin.match(/^https?:\/\/[^/]+\/(https?:\/\/(?:raw\.githubusercontent\.com|github\.com|objects\.githubusercontent\.com)\/.+)$/i)
  if (proxied) base = proxied[1]

  const expanded = expandPluginZipUrls(base)
  // 非 GitHub：忽略目录里可能残留的加速候选，只直连
  if (!expanded.github) {
    return [...new Set([
      expanded.origin || base || origin,
      origin,
    ].filter(Boolean))]
  }

  const extras = (Array.isArray(extraUrls) ? extraUrls : [])
    .map(String)
    .map((u) => u.trim())
    .filter(Boolean)
    // 额外候选也必须是 GitHub 或其已知代理包装，避免混入无关加速链
    .filter((u) => {
      if (isGithubOriginUrl(u)) return true
      return /^https?:\/\/[^/]+\/(https?:\/\/(?:raw\.githubusercontent\.com|github\.com|objects\.githubusercontent\.com)\/.+)$/i.test(u)
    })

  return [...new Set([
    ...expanded.urls,
    ...extras,
    origin,
  ].filter(Boolean))]
}

function tryLocalZipForUrl(zipUrl) {
  const origin = String(zipUrl || '')
  const m = origin.match(/plugin-packs\/([^/?#]+\.zip)/i)
  if (!m) return ''
  const local = path.resolve(__dirname, '../../plugin-packs', m[1])
  return fs.existsSync(local) ? local : ''
}

async function downloadZipToTemp(zipUrl, extraUrls = []) {
  const errors = []
  const dest = path.join(
    os.tmpdir(),
    'lemon-plugin-upload',
    `online-${process.pid}-${Date.now()}.zip`,
  )
  fs.mkdirSync(path.dirname(dest), { recursive: true })

  const localZip = tryLocalZipForUrl(zipUrl) || (
    Array.isArray(extraUrls)
      ? extraUrls.map(tryLocalZipForUrl).find(Boolean)
      : ''
  )
  if (localZip) {
    fs.copyFileSync(localZip, dest)
    return dest
  }

  for (const url of zipDownloadCandidates(zipUrl, extraUrls)) {
    try {
      const res = await needle('get', url, {
        open_timeout: 20000,
        response_timeout: 60000,
        follow_max: 5,
        output: dest,
        headers: { 'User-Agent': 'lemon-music-plugin-store' },
      })
      if (res.statusCode && res.statusCode >= 400) {
        throw new Error(`HTTP ${res.statusCode}`)
      }
      const st = fs.statSync(dest)
      if (!st.size || st.size < 64) throw new Error('下载文件过小，可能不是 zip')
      // 简单魔数：PK
      const fd = fs.openSync(dest, 'r')
      const buf = Buffer.alloc(2)
      fs.readSync(fd, buf, 0, 2, 0)
      fs.closeSync(fd)
      if (buf[0] !== 0x50 || buf[1] !== 0x4b) {
        throw new Error('下载内容不是 zip')
      }
      return dest
    } catch (e) {
      errors.push(`${url}: ${e?.message || e}`)
      try { fs.unlinkSync(dest) } catch {}
    }
  }

  throw Object.assign(
    new Error(`下载插件包失败（已尝试 ${errors.length} 个地址）`),
    { code: 'ZIP_DOWNLOAD_FAILED', details: errors.slice(0, 4) },
  )
}

/**
 * 按在线目录项或直接 zipUrl 安装并启用。
 * @param {{ id?: string, zipUrl?: string }} opts
 */
export async function installPluginFromOnline(opts = {}) {
  let zipUrl = String(opts.zipUrl || '').trim()
  let zipUrls = Array.isArray(opts.zipUrls) ? opts.zipUrls : []
  const wantId = String(opts.id || '').trim()

  if (wantId) {
    const catalog = await fetchOnlinePluginCatalog()
    const hit = catalog.plugins.find((p) => p.id === wantId)
    if (hit) {
      if (!zipUrl) zipUrl = hit.zipUrlOrigin || hit.zipUrl
      if (!zipUrls.length && Array.isArray(hit.zipUrls)) zipUrls = hit.zipUrls
    } else if (!zipUrl) {
      throw Object.assign(new Error(`在线目录中未找到插件：${wantId}`), { code: 'PLUGIN_NOT_IN_CATALOG' })
    }
  }
  if (!zipUrl) {
    throw Object.assign(new Error('缺少 zipUrl 或插件 id'), { code: 'MISSING_ZIP_URL' })
  }
  if (!/^https?:\/\//i.test(zipUrl)) {
    throw Object.assign(new Error('仅支持 http(s) 插件包链接'), { code: 'INVALID_ZIP_URL' })
  }

  const tmp = await downloadZipToTemp(zipUrl, zipUrls)
  try {
    const data = await importPluginZip(tmp)
    return data
  } finally {
    try { fs.unlinkSync(tmp) } catch {}
  }
}

/** 合并本机状态，便于商店展示「已安装 / 可更新」 */
export async function getOnlineCatalogWithLocal(opts = {}) {
  const online = await fetchOnlinePluginCatalog(opts)
  const local = listPluginCatalog()
  const byId = new Map((local.plugins || []).map((p) => [p.id, p]))
  return {
    ...online,
    plugins: online.plugins.map((p) => {
      const loc = byId.get(p.id)
      const localVer = String(loc?.version || '')
      const remoteVer = String(p.version || '')
      return {
        ...p,
        installed: Boolean(loc),
        enabled: Boolean(loc?.enabled),
        bundled: Boolean(loc?.bundled),
        localVersion: localVer,
        updateAvailable: Boolean(loc && remoteVer && localVer && remoteVer !== localVer),
      }
    }),
  }
}
