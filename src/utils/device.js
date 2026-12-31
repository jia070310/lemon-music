const MOBILE_UA_RE = /Android|iPhone|iPad|iPod|Mobile|webOS|BlackBerry|IEMobile|Opera Mini|HarmonyOS|OpenHarmony/i
const IOS_UA_RE = /iPhone|iPad|iPod/i
const HARMONY_UA_RE = /HarmonyOS|OpenHarmony/i

function getUa() {
  if (typeof navigator === 'undefined') return ''
  return String(navigator.userAgent || '')
}

/** iOS / iPadOS 浏览器（Safari/Chrome 等均无元素全屏 API） */
export function isIosLikeDevice() {
  if (typeof navigator === 'undefined') return false
  if (IOS_UA_RE.test(getUa())) return true
  return navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1
}

/**
 * 鸿蒙系（含旧版 Android 内核与 HarmonyOS NEXT）。
 * NEXT 常见特征：UA 含 HarmonyOS/OpenHarmony，且通常不含 Android。
 */
export function isHarmonyOsDevice() {
  return HARMONY_UA_RE.test(getUa())
}

/** 纯血鸿蒙 NEXT（非 Android 兼容层） */
export function isHarmonyOsNext() {
  const ua = getUa()
  if (!HARMONY_UA_RE.test(ua)) return false
  // 旧鸿蒙多带 Android；NEXT 一般不带
  if (/Android/i.test(ua)) return false
  return true
}

/** 是否支持对任意元素调用全屏 API（iOS Safari 不支持） */
export function supportsElementFullscreen() {
  if (typeof document === 'undefined') return false
  const el = document.documentElement
  return Boolean(
    document.fullscreenEnabled
    || document.webkitFullscreenEnabled
    || el.requestFullscreen
    || el.webkitRequestFullscreen,
  )
}

function hasDesktopPointerCapability() {
  if (typeof window === 'undefined') return false
  try {
    if (window.matchMedia('(any-pointer: fine)').matches) return true
    if (window.matchMedia('(any-hover: hover)').matches) return true
  } catch {}
  return false
}

/** 触摸为主的手机/平板（不依赖视口宽度） */
export function isTouchMobileDevice() {
  if (typeof window === 'undefined') return false
  if (navigator.userAgentData?.mobile === true) return true
  if (MOBILE_UA_RE.test(getUa())) return true
  try {
    // 有鼠标/触控板时不要因触控屏把 PC 判成手机
    if (window.matchMedia('(hover: none) and (pointer: coarse)').matches) {
      return !hasDesktopPointerCapability()
    }
  } catch {}
  return false
}

/** 窄屏或触摸移动设备，用于移动端 UI 分支 */
export function isMobileUiContext(maxWidth = 860) {
  if (typeof window === 'undefined') return false
  try {
    if (window.matchMedia(`(max-width: ${maxWidth}px)`).matches) return true
  } catch {}
  return isTouchMobileDevice()
}

/**
 * 弱网 / 流量环境（蜂窝、省流、2g/3g）。
 * 用于拉长开播等待、压低试听音质，减轻手机流量下卡死与连跳。
 *
 * 注意：Chromium 的 Network Information API 在桌面光纤/Wi‑Fi 上经常把
 * effectiveType 误报成 3g，不能单凭它判定；本机/局域网访问直接视为非弱网。
 * type 为空时也绝不能只靠 effectiveType===3g（千兆 Wi‑Fi 误报极常见）。
 */
/**
 * 被动测速：部分浏览器（iOS Safari / iOS Chrome）没有 Network Information API，
 * navigator.connection 恒为空，导致流量/弱网永远判不出来。
 * 用真实播放事件的等待时长 / 缓冲增速作为弱网兜底证据，带 TTL。
 */
const MEASURED_SLOW_TTL_MS = 10 * 60 * 1000
const MEASURED_GOOD_TTL_MS = 10 * 60 * 1000
let measuredSlowUntil = 0
let measuredGoodUntil = 0

/** 开播/中途等待超过该毫秒数视为弱网证据 */
export function noteAudioWaitMs(ms) {
  const n = Number(ms) || 0
  if (n >= 8000) {
    measuredSlowUntil = Date.now() + MEASURED_SLOW_TTL_MS
    measuredGoodUntil = 0
  } else if (n > 0 && n <= 2500) {
    measuredGoodUntil = Date.now() + MEASURED_GOOD_TTL_MS
    measuredSlowUntil = 0
  }
}

/** 缓冲推进速度过低（bytesPerSec）视为弱网证据 */
export function noteBufferedRate(bytesPerSec) {
  const n = Number(bytesPerSec) || 0
  if (n > 0 && n < 48 * 1024) {
    measuredSlowUntil = Date.now() + MEASURED_SLOW_TTL_MS
    measuredGoodUntil = 0
  } else if (n >= 160 * 1024) {
    measuredGoodUntil = Date.now() + MEASURED_GOOD_TTL_MS
    measuredSlowUntil = 0
  }
}

export function isMeasuredSlowNetwork() {
  return measuredSlowUntil > Date.now()
}

export function isMeasuredGoodNetwork() {
  return measuredGoodUntil > Date.now()
}

export function isConstrainedNetwork() {
  if (typeof navigator === 'undefined') return false
  try {
    // 本机 / 局域网打开柠檬：带宽足够，勿误弹「弱网转码」
    if (typeof window !== 'undefined') {
      const h = window.location.hostname
      if (isLoopbackHost(h) || isLikelyLanHost(h)) return false
    }
  } catch {}
  if (isMeasuredSlowNetwork()) return true
  try {
    const c = navigator.connection || navigator.mozConnection || navigator.webkitConnection
    if (!c) return false
    if (c.saveData) return true
    const type = String(c.type || '').toLowerCase()
    // 有线 / Wi‑Fi 下 effectiveType 误报极常见，不按弱网处理
    if (type === 'ethernet' || type === 'wifi' || type === 'wimax') return false
    const downlink = Number(c.downlink)
    const eff = String(c.effectiveType || '').toLowerCase()
    // 蜂窝不等于弱网：4G/5G 下行常几十~几百 Mbps，不能只凭 type=cellular 判弱
    if (type === 'cellular') {
      if (eff === 'slow-2g' || eff === '2g') return true
      if (eff === '3g') return !(Number.isFinite(downlink) && downlink >= 3)
      if (Number.isFinite(downlink) && downlink > 0) return downlink < 1.2
      return eff !== '4g' && eff !== '5g'
    }
    // downlink 单位 Mbps；桌面宽带估算值通常远高于此（阈值放宽，避免千兆误报）
    if (Number.isFinite(downlink) && downlink >= 1.5) return false
    const rtt = Number(c.rtt)
    if (Number.isFinite(rtt) && rtt > 0 && rtt <= 150) {
      if (!Number.isFinite(downlink) || downlink >= 0.7) return false
    }
    // type 未知：桌面/Wi‑Fi 常只报 effectiveType=3g，忽略 3g；仅认明显的 2g
    if (!type || type === 'unknown' || type === 'other') {
      return eff === 'slow-2g' || eff === '2g'
    }
    if (eff === 'slow-2g' || eff === '2g' || eff === '3g') return true
  } catch {}
  return false
}

/**
 * 是否蜂窝移动流量（用于「WiFi / 移动流量」分档试听音质）。
 * 无 Network Information API 或无法判定时视为非蜂窝（走 WiFi 偏好）；
 * 但若被动测速判定为弱网，则按蜂窝处理，保证 iOS 上也能触发弱网转码。
 */
export function isCellularNetwork() {
  if (typeof navigator === 'undefined') return false
  try {
    if (typeof window !== 'undefined') {
      const h = window.location.hostname
      if (isLoopbackHost(h) || isLikelyLanHost(h)) return false
    }
  } catch {}
  if (isMeasuredSlowNetwork()) return true
  try {
    const c = navigator.connection || navigator.mozConnection || navigator.webkitConnection
    if (!c) return false
    const type = String(c.type || '').toLowerCase()
    if (type === 'cellular') return true
    if (type === 'ethernet' || type === 'wifi' || type === 'wimax') return false
    // type 缺失时：开了省流且判定为弱网，按移动流量处理
    if (c.saveData && isConstrainedNetwork()) return true
  } catch {}
  return false
}

/** Wi‑Fi / 有线 / 未知桌面网络（非蜂窝） */
export function isWifiLikeNetwork() {
  return !isCellularNetwork()
}

/** 本机回环（localhost / 127.x），如 Vite 开发页 http://localhost:5174 */
export function isLoopbackHost(hostname) {
  const h = String(hostname || '').trim().toLowerCase()
  if (!h) return false
  if (h === 'localhost' || h === '[::1]' || h === '::1') return true
  const m = h.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/)
  if (!m) return false
  return Number(m[1]) === 127
}

/**
 * 常见局域网主机名（不含 localhost）。
 * 用于「局域网」文案；本机开发页不要误报成局域网。
 */
export function isLikelyLanHost(hostname) {
  const h = String(hostname || '').trim().toLowerCase()
  if (!h || isLoopbackHost(h)) return false
  if (h.endsWith('.local')) return true
  const m = h.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/)
  if (!m) return false
  const a = Number(m[1])
  const b = Number(m[2])
  if (a === 10) return true
  if (a === 192 && b === 168) return true
  if (a === 169 && b === 254) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  return false
}

/** 当前页面是否通过局域网地址打开（不含 localhost 开发页） */
export function isLikelyLanAccess() {
  if (typeof window === 'undefined') return false
  return isLikelyLanHost(window.location.hostname)
}

/**
 * 本机或局域网访问：带宽通常足够，本地曲可优先直出原文件。
 * localhost / 127.x / 私网 IP / *.local 均计入。
 */
export function isLocalNetworkAccess() {
  if (typeof window === 'undefined') return false
  const h = window.location.hostname
  return isLoopbackHost(h) || isLikelyLanHost(h)
}
