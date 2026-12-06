/**
 * 飞牛 App 独立 WebView 的网关短 token 偶发过期时，trim_http_cgi 会直接返回
 * HTTP 200 + 纯文本 "invalid token"（请求到不了 app.sock）。手动刷新可恢复。
 * 这里在客户端探测该响应，先打 /app/token 续期，再自动 reload 一次。
 */

const RETRY_KEY = 'lemon-gw-invalid-token-retry'
const MAX_RETRIES = 2

let recovering = false

export function isInvalidGatewayTokenBody(text) {
  return String(text || '').trim().toLowerCase() === 'invalid token'
}

export async function renewPortalToken() {
  try {
    await fetch('/app/token', { credentials: 'include', cache: 'no-store' })
  } catch {
    /* portal 路径因环境可能不可达，忽略 */
  }
}

export function clearGatewayTokenRetry() {
  try {
    sessionStorage.removeItem(RETRY_KEY)
  } catch {
    /* ignore */
  }
}

export async function recoverFromInvalidGatewayToken() {
  if (recovering) return false
  recovering = true
  try {
    let n = 0
    try {
      n = Number(sessionStorage.getItem(RETRY_KEY) || '0') || 0
    } catch {
      n = 0
    }
    if (n >= MAX_RETRIES) return false
    try {
      sessionStorage.setItem(RETRY_KEY, String(n + 1))
    } catch {
      /* ignore */
    }
    await renewPortalToken()
    await new Promise((r) => setTimeout(r, 180 + n * 280))
    location.reload()
    return true
  } catch {
    recovering = false
    return false
  }
}

function looksLikePlainTokenReject(res, byteLength) {
  if (!res || !res.ok) return false
  if (byteLength != null && byteLength > 64) return false
  const ct = String(res.headers.get('content-type') || '').toLowerCase()
  if (!ct) return byteLength != null && byteLength <= 64
  if (ct.includes('json') || ct.includes('javascript') || ct.includes('html')) return false
  if (ct.includes('image') || ct.includes('audio') || ct.includes('video') || ct.includes('octet')) return false
  return ct.includes('text') || ct.includes('plain') || byteLength != null
}

/** 页面已成功启动后清除重试计数，并拦截后续短文本 invalid token */
export function installGatewayAuthGuard() {
  clearGatewayTokenRetry()

  if (typeof window === 'undefined' || typeof window.fetch !== 'function') return
  if (window.__lemonGwAuthPatched) return
  window.__lemonGwAuthPatched = true

  const origFetch = window.fetch.bind(window)
  window.fetch = async (...args) => {
    const res = await origFetch(...args)
    try {
      const lenHeader = res.headers.get('content-length')
      const len = lenHeader != null ? Number(lenHeader) : null
      if (looksLikePlainTokenReject(res, Number.isFinite(len) ? len : null)) {
        const clone = res.clone()
        const text = await clone.text()
        if (isInvalidGatewayTokenBody(text)) {
          recoverFromInvalidGatewayToken()
        }
      }
    } catch {
      /* ignore probe errors */
    }
    return res
  }

  const checkBody = () => {
    try {
      const root = document.getElementById('app')
      // 正常壳至少有 #app；若整页只剩 invalid token，则自动恢复
      if (root && root.childNodes.length > 0) return
      const text = String(document.body?.innerText || '').trim()
      if (isInvalidGatewayTokenBody(text)) recoverFromInvalidGatewayToken()
    } catch {
      /* ignore */
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => setTimeout(checkBody, 0), { once: true })
  } else {
    setTimeout(checkBody, 0)
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') setTimeout(checkBody, 50)
  })
}
