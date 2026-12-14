/**
 * 公网 HTTP(S) URL 校验 + Pinned DNS Lookup + 受控跳转拉取，降低 SSRF 与 DNS Rebinding 风险。
 * - 解析后校验 dns.lookup 全部结果，拒绝回环/私网/链路本地/IPv6 保留与映射段等
 * - 通过自定义 lookup + http.Agent / https.Agent 固定绑定刚校验通过的公网 IP，
 *   保留原始 Host 请求头与 TLS SNI (servername)，消除 check-then-connect 窗口
 * - 关闭 needle 自动跟随，改为逐跳独立校验与重新绑定
 */
import dns from 'node:dns/promises'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'

const PINNED_DNS_SYMBOL = Symbol.for('lemon.safeHttpUrl.pinnedDns')

export class SafeHttpUrlError extends Error {
  constructor(message, code = 'URL_NOT_PUBLIC') {
    super(message)
    this.name = 'SafeHttpUrlError'
    this.code = code
  }
}

function normalizeHostLiteral(host) {
  return String(host || '').trim().replace(/^\[|\]$/g, '').toLowerCase()
}

function parseIpv4(ip) {
  const parts = String(ip || '').split('.')
  if (parts.length !== 4) return null
  const nums = parts.map((x) => {
    if (!/^\d{1,3}$/.test(x)) return NaN
    return Number(x)
  })
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null
  return nums
}

/**
 * 将合法 IPv6 字面量展开为 8 个 16-bit 无符号整数（支持压缩 :: 与尾部点分 IPv4）。
 * 解析失败返回 null（调用方须 fail-closed 视为非公网）。
 */
export function parseIpv6Hextets(ip) {
  const raw = normalizeHostLiteral(ip)
  if (!raw || raw.includes('%') || net.isIP(raw) !== 6) return null

  let normalized = raw
  if (normalized.includes('.')) {
    const lastColon = normalized.lastIndexOf(':')
    if (lastColon === -1) return null
    const v4Part = normalized.slice(lastColon + 1)
    const v4 = parseIpv4(v4Part)
    if (!v4) return null
    const hi = ((v4[0] << 8) | v4[1]).toString(16)
    const lo = ((v4[2] << 8) | v4[3]).toString(16)
    normalized = `${normalized.slice(0, lastColon + 1)}${hi}:${lo}`
  }

  const halves = normalized.split('::')
  if (halves.length > 2) return null

  const parsePart = (part) => {
    if (!part) return []
    const segs = part.split(':')
    const out = []
    for (const seg of segs) {
      if (!/^[0-9a-f]{1,4}$/i.test(seg)) return null
      out.push(Number.parseInt(seg, 16))
    }
    return out
  }

  if (halves.length === 1) {
    const groups = parsePart(halves[0])
    return groups && groups.length === 8 ? groups : null
  }

  const left = parsePart(halves[0])
  const right = parsePart(halves[1])
  if (!left || !right) return null
  const missing = 8 - (left.length + right.length)
  if (missing < 1) return null
  return [...left, ...new Array(missing).fill(0), ...right]
}

export function isPrivateOrLocalIp(ip) {
  const raw = normalizeHostLiteral(ip)
  if (!raw || raw.includes('%')) return true

  const family = net.isIP(raw)
  if (family === 4) {
    const p = parseIpv4(raw)
    if (!p) return true
    const [a, b, c] = p
    if (a === 0 || a === 10 || a === 127) return true // Current / RFC1918 / Loopback
    if (a === 100 && b >= 64 && b <= 127) return true // CGNAT (RFC 6598)
    if (a === 169 && b === 254) return true // Link-local / Cloud Metadata
    if (a === 172 && b >= 16 && b <= 31) return true // RFC1918
    if (a === 192 && b === 0 && c === 0) return true // IETF Protocol Assignments
    if (a === 192 && b === 0 && c === 2) return true // TEST-NET-1
    if (a === 192 && b === 88 && c === 99) return true // 6to4 Relay Anycast
    if (a === 192 && b === 168) return true // RFC1918
    if (a === 198 && (b === 18 || b === 19)) return true // Benchmarking (RFC 2544)
    if (a === 198 && b === 51 && c === 100) return true // TEST-NET-2
    if (a === 203 && b === 0 && c === 113) return true // TEST-NET-3
    if (a >= 224) return true // Multicast (224/4), Reserved (240/4), Broadcast (255.255.255.255)
    return false
  }

  if (family === 6) {
    const h = parseIpv6Hextets(raw)
    if (!h) return true
    const [h0, h1, h2, h3, h4, h5, h6, h7] = h

    // ::/96 — 包含 ::/128 (unspecified)、::1/128 (loopback) 与废弃 IPv4-compatible IPv6
    if (h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0 && h4 === 0 && h5 === 0) return true

    // ::ffff:0:0/96 — IPv4-mapped IPv6（同时覆盖点分 ::ffff:127.0.0.1 与十六进制 ::ffff:7f00:1 等写法）
    if (h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0 && h4 === 0 && h5 === 0xffff) {
      const mappedV4 = `${h6 >> 8}.${h6 & 0xff}.${h7 >> 8}.${h7 & 0xff}`
      return isPrivateOrLocalIp(mappedV4)
    }

    // ::ffff:0:0:0/96 — IPv4-translated (RFC 2765)
    if (h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0 && h4 === 0xffff && h5 === 0) return true

    // 64:ff9b::/96 — NAT64 Well-Known Prefix (RFC 6052)
    if (h0 === 0x0064 && h1 === 0xff9b && h2 === 0 && h3 === 0 && h4 === 0 && h5 === 0) return true

    // 64:ff9b:1::/48 — NAT64 Local-Use (RFC 8215)
    if (h0 === 0x0064 && h1 === 0xff9b && h2 === 0x0001) return true

    // 100::/64 — Discard-Only (RFC 6666)
    if (h0 === 0x0100 && h1 === 0 && h2 === 0 && h3 === 0) return true

    // 2001::/32 — Teredo (RFC 4380)
    if (h0 === 0x2001 && h1 === 0x0000) return true

    // 2001:2::/48 — Benchmarking (RFC 5180)
    if (h0 === 0x2001 && h1 === 0x0002 && h2 === 0x0000) return true

    // 2001:10::/28 & 2001:20::/28 — ORCHID / ORCHIDv2
    if (h0 === 0x2001 && ((h1 & 0xfff0) === 0x0010 || (h1 & 0xfff0) === 0x0020)) return true

    // 2001:db8::/32 — Documentation (RFC 3849)
    if (h0 === 0x2001 && h1 === 0x0db8) return true

    // 2002::/16 — 6to4 (RFC 3056, deprecated)
    if (h0 === 0x2002) return true

    // 3fff::/20 — Documentation (RFC 9637)
    if (h0 === 0x3fff && (h1 & 0xf000) === 0x0000) return true

    // fc00::/7 — Unique Local Address (ULA, RFC 4193)
    if ((h0 & 0xfe00) === 0xfc00) return true

    // fe80::/10 — Link-Local
    if ((h0 & 0xffc0) === 0xfe80) return true

    // fec0::/10 — Site-Local (deprecated, RFC 3879)
    if ((h0 & 0xffc0) === 0xfec0) return true

    // ff00::/8 — Multicast
    if ((h0 & 0xff00) === 0xff00) return true

    return false
  }
  return true
}

function rejectBlockedHostname(host) {
  const h = normalizeHostLiteral(host).replace(/\.$/, '')
  if (!h) throw new SafeHttpUrlError('主机名为空')
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local')) {
    throw new SafeHttpUrlError('禁止访问本机/本地主机名')
  }
  if (h === 'metadata.google.internal' || h === 'metadata' || h.endsWith('.internal')) {
    throw new SafeHttpUrlError('禁止访问元数据主机名')
  }
}

function attachPinnedDnsInfo(urlObj, pinned) {
  try {
    Object.defineProperty(urlObj, PINNED_DNS_SYMBOL, {
      value: pinned,
      enumerable: false,
      configurable: true,
    })
  } catch {}
  return urlObj
}

export function getPinnedDnsInfo(urlOrObj) {
  if (!urlOrObj || typeof urlOrObj !== 'object') return null
  if (urlOrObj[PINNED_DNS_SYMBOL]) return urlOrObj[PINNED_DNS_SYMBOL]
  if (typeof urlOrObj.address === 'string' && (urlOrObj.family === 4 || urlOrObj.family === 6)) {
    return urlOrObj
  }
  return null
}

/**
 * 校验公网 HTTP(S) URL 并返回已校验的 DNS 绑定信息，供请求阶段固定连接到已验证 IP。
 * @param {string} raw
 * @param {{ lookupFn?: (hostname: string, opts: object) => Promise<Array<{ address: string, family?: number }>> }} [opts]
 * @returns {Promise<{ url: URL, hostname: string, address: string, family: number, addresses: Array<{ address: string, family: number }> }>}
 */
export async function resolvePublicHttpUrl(raw, { lookupFn } = {}) {
  let u
  try {
    u = new URL(String(raw || '').trim())
  } catch {
    throw new SafeHttpUrlError('URL 无效')
  }
  if (!['http:', 'https:'].includes(u.protocol)) {
    throw new SafeHttpUrlError('仅允许 http/https')
  }
  if (u.username || u.password) {
    throw new SafeHttpUrlError('禁止带用户信息的 URL')
  }
  const host = normalizeHostLiteral(u.hostname)
  rejectBlockedHostname(host)

  const ipFamily = net.isIP(host)
  if (ipFamily) {
    if (isPrivateOrLocalIp(host)) throw new SafeHttpUrlError('禁止访问内网 IP')
    const pinned = {
      hostname: host,
      address: host,
      family: ipFamily,
      addresses: [{ address: host, family: ipFamily }],
    }
    attachPinnedDnsInfo(u, pinned)
    return { url: u, ...pinned }
  }

  let records
  try {
    const resolver = typeof lookupFn === 'function' ? lookupFn : dns.lookup
    records = await resolver(host, { all: true, verbatim: true })
  } catch {
    throw new SafeHttpUrlError('无法解析主机名')
  }
  if (!Array.isArray(records) || !records.length) throw new SafeHttpUrlError('无法解析主机名')

  const normalizedRecords = []
  for (const row of records) {
    const addr = normalizeHostLiteral(row?.address)
    const fam = Number(row?.family) || net.isIP(addr)
    if (!addr || (fam !== 4 && fam !== 6) || isPrivateOrLocalIp(addr)) {
      throw new SafeHttpUrlError('主机名解析到内网地址')
    }
    normalizedRecords.push({ address: addr, family: fam })
  }

  const pinned = {
    hostname: host,
    address: normalizedRecords[0].address,
    family: normalizedRecords[0].family,
    addresses: normalizedRecords,
  }
  attachPinnedDnsInfo(u, pinned)
  return { url: u, ...pinned }
}

/**
 * @param {string} raw
 * @param {{ lookupFn?: Function }} [opts]
 * @returns {Promise<URL>}
 */
export async function assertPublicHttpUrl(raw, opts = {}) {
  const resolved = await resolvePublicHttpUrl(raw, opts)
  return resolved.url
}

/**
 * 生成固定 DNS 的 lookup 函数：仅返回 assertPublicHttpUrl 已校验通过的公网 IP，
 * 避免请求阶段二次 DNS 查询导致的 DNS Rebinding。
 */
export function createPinnedLookup(pinnedInfo) {
  const pinned = getPinnedDnsInfo(pinnedInfo)
  if (!pinned?.address) return undefined
  const expectedHost = normalizeHostLiteral(pinned.hostname)
  const list = Array.isArray(pinned.addresses) && pinned.addresses.length
    ? pinned.addresses
    : [{ address: pinned.address, family: pinned.family || net.isIP(pinned.address) }]

  return function pinnedLookup(hostname, options, callback) {
    let opts = options
    let cb = callback
    if (typeof opts === 'function') {
      cb = opts
      opts = {}
    } else if (typeof opts === 'number') {
      opts = { family: opts }
    } else if (!opts || typeof opts !== 'object') {
      opts = {}
    }

    const reqHost = normalizeHostLiteral(hostname)
    if (expectedHost && reqHost !== expectedHost) {
      process.nextTick(() => cb(new SafeHttpUrlError('DNS 绑定主机名不匹配')))
      return
    }

    const wantFamily = Number(opts.family)
    const matched = (wantFamily === 4 || wantFamily === 6)
      ? list.filter((row) => row.family === wantFamily)
      : list

    if (!matched.length) {
      const err = Object.assign(new Error(`getaddrinfo ENOTFOUND ${hostname}`), {
        code: 'ENOTFOUND',
        hostname,
      })
      process.nextTick(() => cb(err))
      return
    }

    if (opts.all) {
      const allOut = matched.map((row) => ({ address: row.address, family: row.family }))
      process.nextTick(() => cb(null, allOut))
      return
    }
    process.nextTick(() => cb(null, matched[0].address, matched[0].family))
  }
}

/**
 * 为已通过 assertPublicHttpUrl / resolvePublicHttpUrl 的 URL 创建固定公网 IP 的 Agent。
 * 保持原始 Host 头与 TLS SNI (servername) 不变。
 */
export function createPinnedAgent(urlOrResolved, { keepAlive = false } = {}) {
  const urlObj = urlOrResolved instanceof URL
    ? urlOrResolved
    : (urlOrResolved?.url instanceof URL ? urlOrResolved.url : null)
  const pinned = getPinnedDnsInfo(urlOrResolved) || getPinnedDnsInfo(urlObj)
  if (!pinned) return undefined
  const lookup = createPinnedLookup(pinned)
  if (!lookup) return undefined

  const protocol = urlObj?.protocol || (String(urlOrResolved?.protocol || '').toLowerCase())
  if (protocol === 'https:') {
    return new https.Agent({ keepAlive, lookup })
  }
  return new http.Agent({ keepAlive, lookup })
}

/** 同步预检（仅字符串/IP 字面量，不做 DNS）；适合快速拒绝明显非法 URL */
export function isLikelyPublicHttpUrl(raw) {
  try {
    const u = new URL(String(raw || '').trim())
    if (!['http:', 'https:'].includes(u.protocol)) return false
    if (u.username || u.password) return false
    const host = normalizeHostLiteral(u.hostname).replace(/\.$/, '')
    if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return false
    if (host === 'metadata.google.internal' || host === 'metadata' || host.endsWith('.internal')) return false
    if (net.isIP(host) && isPrivateOrLocalIp(host)) return false
    if (/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|127\.|0\.|169\.254\.)/.test(host)) return false
    return true
  } catch {
    return false
  }
}

function stripCrossOriginHeaders(headers, fromUrl, toUrl) {
  if (!headers || typeof headers !== 'object') return headers
  try {
    const a = new URL(fromUrl)
    const b = new URL(toUrl)
    if (a.origin === b.origin) return headers
  } catch {}
  const next = {}
  for (const [k, v] of Object.entries(headers)) {
    const lower = k.toLowerCase()
    if (lower === 'authorization' || lower === 'cookie' || lower === 'proxy-authorization') continue
    next[k] = v
  }
  return next
}

/**
 * needle 受控公网请求：每跳独立执行 assertUrlFn + 固定绑定公网 IP（Pinned Agent），
 * 关闭自动跟随并手动校验 Location 跳转。
 * @param {string} method
 * @param {string} url
 * @param {any} [body]
 * @param {object} [needleOpts]
 * @param {{ maxRedirects?: number, assertUrlFn?: (raw: string) => Promise<any>, lookupFn?: Function }} [opts]
 */
export async function safeNeedleRequest(
  method,
  url,
  body = null,
  needleOpts = {},
  { maxRedirects = 5, assertUrlFn = assertPublicHttpUrl, lookupFn } = {},
) {
  const { default: needle } = await import('needle')
  let current = String(url || '').trim()
  let currentMethod = String(method || 'get').toLowerCase()
  let currentBody = body
  let currentHeaders = needleOpts?.headers ? { ...needleOpts.headers } : undefined

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const validated = assertUrlFn === assertPublicHttpUrl && typeof lookupFn === 'function'
      ? await assertPublicHttpUrl(current, { lookupFn })
      : await assertUrlFn(current)
    const targetHref = typeof validated === 'string' ? validated : validated.href
    const agent = createPinnedAgent(validated)
    const lookup = agent?.options?.lookup

    const reqOpts = {
      ...needleOpts,
      ...(currentHeaders ? { headers: currentHeaders } : {}),
      follow_max: 0,
      ...(agent ? { agent } : {}),
      ...(lookup ? { lookup } : {}),
    }

    const resp = currentMethod === 'get' || currentMethod === 'head'
      ? await needle(currentMethod, targetHref, reqOpts)
      : await needle(currentMethod, targetHref, currentBody, reqOpts)

    const code = Number(resp?.statusCode) || 0
    if (code >= 300 && code < 400) {
      const loc = resp.headers?.location
      if (!loc) throw new SafeHttpUrlError('重定向缺少 Location')
      const nextUrl = new URL(String(loc), targetHref).href
      if (currentHeaders) {
        currentHeaders = stripCrossOriginHeaders(currentHeaders, targetHref, nextUrl)
      }
      if (code === 301 || code === 302 || code === 303) {
        if (currentMethod !== 'get' && currentMethod !== 'head') {
          currentMethod = 'get'
          currentBody = null
        }
      }
      current = nextUrl
      continue
    }
    return resp
  }
  throw new SafeHttpUrlError('重定向次数过多')
}

/**
 * needle GET，手动跟随跳转并逐跳 assertPublicHttpUrl + Pinned DNS Agent。
 * @param {string} url
 * @param {object} [needleOpts]
 * @param {{ maxRedirects?: number, assertUrlFn?: Function, lookupFn?: Function }} [opts]
 */
export async function safeNeedleGet(url, needleOpts = {}, opts = {}) {
  return safeNeedleRequest('get', url, null, needleOpts, opts)
}
