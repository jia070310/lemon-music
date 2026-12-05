import { getBasePath, withBase } from './appBase.js'

/** 站内 UI / 浏览器图标；桌面 PWA 图标见 /pwa/。经 withBase，飞牛网关 /app/lemon-music 下不会裂图。 */
export const APP_ICON_URL = withBase('/icon.png?v=orange-tile-2')

export function isAppIconUrl(url) {
  const s = String(url || '')
  if (!s) return false
  if (s === APP_ICON_URL || s.startsWith('/icon.png')) return true
  const base = getBasePath()
  return Boolean(base) && (s === `${base}/icon.png` || s.startsWith(`${base}/icon.png?`))
}
