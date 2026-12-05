/**
 * Vite `base` / 飞牛统一网关前缀。
 * 开发与直连端口时 BASE_URL 为 `/`；FPK 构建为 `/app/lemon-music/`。
 */

export function getBaseUrl() {
  const raw = String(import.meta.env.BASE_URL || '/')
  return raw.endsWith('/') ? raw : `${raw}/`
}

/** 无尾斜杠的前缀，根部署时为空串 */
export function getBasePath() {
  const base = getBaseUrl().replace(/\/+$/, '')
  return base === '' ? '' : base
}

/** 把站内绝对路径挂到当前 base 下（外链原样返回） */
export function withBase(path) {
  if (path == null || path === '') return getBaseUrl()
  const s = String(path)
  if (/^(https?:|data:|blob:|ws:|wss:|\/\/)/i.test(s)) return s
  const prefix = getBasePath()
  if (!prefix) return s.startsWith('/') ? s : `/${s}`
  if (s === prefix || s.startsWith(`${prefix}/`)) return s
  if (s.startsWith('/')) return `${prefix}${s}`
  return `${prefix}/${s}`
}
