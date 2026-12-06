/* 柠檬音乐：仅缓存前端壳，不缓存 /api、/ws 与音频流
 * 多域名各自独立注册 SW；导航与 assets 均网络优先，避免旧壳引用已失效的 hash 资源导致白屏。
 * 飞牛 App：导航若被 trim_http_cgi 直接打回 "invalid token"，先续期 /app/token 再重试一次。
 */
const CACHE = 'lemon-shell-v1.2.27-gw-token'

/** SW 位于 /sw.js 或 /app/lemon-music/sw.js */
const APP_BASE = self.location.pathname.replace(/\/sw\.js$/i, '') || ''

function scoped(path) {
  const p = path.startsWith('/') ? path : `/${path}`
  return `${APP_BASE}${p}`
}

const PRECACHE = [
  scoped('/manifest.webmanifest'),
  scoped('/icon.png'),
  scoped('/favicon.png'),
  scoped('/favicon.ico'),
  scoped('/apple-touch-icon.png'),
  scoped('/pwa/icon-192.png'),
  scoped('/pwa/icon-512.png'),
  scoped('/pwa/icon-maskable-512.png'),
]

function sameOrigin(url) {
  return url.origin === self.location.origin
}

function appPath(url) {
  const p = url.pathname
  if (!APP_BASE) return p
  if (p === APP_BASE || p.startsWith(`${APP_BASE}/`)) {
    return p.slice(APP_BASE.length) || '/'
  }
  return p
}

function shouldBypass(url) {
  const rel = appPath(url)
  return (
    rel.startsWith('/api') ||
    rel.startsWith('/ws') ||
    /\/sw\.js$/i.test(url.pathname)
  )
}

function isInvalidGatewayTokenBody(text) {
  return String(text || '').trim().toLowerCase() === 'invalid token'
}

async function renewPortalToken() {
  try {
    await fetch(`${self.location.origin}/app/token`, {
      credentials: 'include',
      cache: 'no-store',
    })
  } catch {
    /* ignore */
  }
}

function recoveryHtml() {
  const body = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>柠檬音乐</title>
  <style>
    body{margin:0;min-height:100vh;display:grid;place-items:center;
      font-family:system-ui,sans-serif;background:#111;color:#f5f5f5}
    p{opacity:.75;font-size:14px}
  </style>
</head>
<body>
  <p>正在恢复登录态…</p>
  <script>
  (function () {
    var k = 'lemon-gw-invalid-token-retry';
    var n = 0;
    try { n = Number(sessionStorage.getItem(k) || '0') || 0; } catch (e) {}
    if (n >= 2) {
      document.body.innerHTML = '<p>网关鉴权失败，请下拉刷新或重新打开应用</p>';
      return;
    }
    try { sessionStorage.setItem(k, String(n + 1)); } catch (e) {}
    fetch('/app/token', { credentials: 'include', cache: 'no-store' })
      .catch(function () {})
      .then(function () {
        setTimeout(function () { location.reload(); }, 200 + n * 300);
      });
  })();
  </script>
</body>
</html>`
  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  })
}

async function readNavigateResult(req) {
  const res = await fetch(req)
  const buf = await res.arrayBuffer()
  const text = buf.byteLength <= 64 ? new TextDecoder().decode(buf) : ''
  if (buf.byteLength <= 64 && isInvalidGatewayTokenBody(text)) {
    return { bad: true, res, buf }
  }
  return {
    bad: false,
    res: new Response(buf, {
      status: res.status,
      statusText: res.statusText,
      headers: res.headers,
    }),
  }
}

async function handleNavigate(req) {
  try {
    let first = await readNavigateResult(req)
    if (!first.bad) return first.res

    await renewPortalToken()
    await new Promise((r) => setTimeout(r, 180))

    const second = await readNavigateResult(req)
    if (!second.bad) return second.res
    return recoveryHtml()
  } catch {
    const cached = await caches.match(scoped('/index.html'))
    return cached || recoveryHtml()
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(PRECACHE.map((u) => new Request(u, { cache: 'reload' }))))
      .catch(() => undefined)
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.method !== 'GET') return

  let url
  try {
    url = new URL(req.url)
  } catch {
    return
  }
  if (!sameOrigin(url) || shouldBypass(url)) return

  // SPA 文档：网络优先；飞牛 invalid token 时续期并重试
  if (req.mode === 'navigate') {
    event.respondWith(handleNavigate(req))
    return
  }

  const rel = appPath(url)

  // 构建产物：网络优先，失败再回退缓存（避免一直用旧 hash 文件）
  if (rel.startsWith('/assets/')) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone()
            caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {})
          }
          return res
        })
        .catch(() => caches.match(req)),
    )
    return
  }

  // 图标 / manifest 等：网络优先
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.ok) {
          const copy = res.clone()
          caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {})
        }
        return res
      })
      .catch(() => caches.match(req)),
  )
})
