/* 柠檬音乐：仅缓存前端壳，不缓存 /api、/ws 与音频流
 * 导航网络优先（确保升级后取到新壳）；带 hash 的 /assets/* 缓存优先（内容不变，避免重复下载大包）。
 */
const CACHE = 'lemon-shell-v1.2.17.28.4-icons'

const PRECACHE = [
  '/manifest.webmanifest',
  '/icon.png',
  '/favicon.png',
  '/favicon.ico',
  '/apple-touch-icon.png',
  '/pwa/icon-192.png',
  '/pwa/icon-512.png',
  '/pwa/icon-maskable-512.png',
]

function sameOrigin(url) {
  return url.origin === self.location.origin
}

function shouldBypass(url) {
  const p = url.pathname
  return (
    p.startsWith('/api') ||
    p.startsWith('/ws') ||
    p === '/sw.js'
  )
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

  // SPA 文档：始终网络优先，不把 HTML 写入长期缓存（多域名/升级后旧壳最易白屏）
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).catch(() =>
        caches.match('/index.html').then((cached) => cached || Response.error()),
      ),
    )
    return
  }

  // 构建产物（文件名带内容 hash，内容不变）：缓存优先，命中直接返回，
  // 避免弱网/每次打开都要重新回源下载 1MB+ 主包；未命中再走网络并回写缓存。
  if (/(?:^|\/)assets\//.test(url.pathname)) {
    event.respondWith(
      caches.match(req).then((cached) => {
        if (cached) return cached
        return fetch(req).then((res) => {
          if (res && res.ok) {
            const copy = res.clone()
            caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {})
          }
          return res
        })
      }),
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
