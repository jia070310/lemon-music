import { QUALITY_LADDER } from './downloadQuality.js'

const VALID_QUALITIES = new Set(QUALITY_LADDER)
const SUBSONIC_DEFAULT_DOWNLOAD_ORDER = ['flac24bit', 'flac', '320k', '128k']

export function normalizeSubsonicOnlineQuality(raw) {
  const q = String(raw || '').trim().toLowerCase()
  if (!q) return ''
  if (VALID_QUALITIES.has(q)) return q
  if (q === '128') return '128k'
  if (q === '192' || q === '192k') return '320k'
  if (q === '320') return '320k'
  if (q === 'lossless') return 'flac'
  return ''
}

function extractAvailableSet(availableTypes = []) {
  const set = new Set()
  if (!Array.isArray(availableTypes)) return set
  for (const item of availableTypes) {
    const t = typeof item === 'string' ? item : item?.type
    const normalized = normalizeSubsonicOnlineQuality(t)
    if (normalized) set.add(normalized)
  }
  return set
}

/**
 * 为 Subsonic Child 元数据选择代表音质：
 * 优先对齐用户偏好（如 player.playQuality），无精确匹配时依次向下、向上就近回退。
 */
export function pickOnlineQualityForChild(types = [], { preferredQuality = '128k', fallbackQuality = '' } = {}) {
  const list = Array.isArray(types) ? types : []
  const byType = new Map()
  for (const t of list) {
    const type = String(t?.type || '').trim()
    if (type) byType.set(type, t)
  }

  const pref = normalizeSubsonicOnlineQuality(preferredQuality) || '128k'
  let chosen = byType.get(pref) || null
  if (!chosen && byType.size) {
    const prefIdx = QUALITY_LADDER.indexOf(pref)
    if (prefIdx >= 0) {
      for (let i = prefIdx + 1; i < QUALITY_LADDER.length; i += 1) {
        if (byType.has(QUALITY_LADDER[i])) {
          chosen = byType.get(QUALITY_LADDER[i])
          break
        }
      }
      if (!chosen) {
        for (let i = prefIdx - 1; i >= 0; i -= 1) {
          if (byType.has(QUALITY_LADDER[i])) {
            chosen = byType.get(QUALITY_LADDER[i])
            break
          }
        }
      }
    }
    if (!chosen) {
      for (const q of QUALITY_LADDER) {
        if (byType.has(q)) {
          chosen = byType.get(q)
          break
        }
      }
    }
  }
  if (!chosen && list[0]) chosen = list[0]

  const quality = String(chosen?.type || fallbackQuality || pref || '128k').trim() || '128k'
  return { quality, chosen }
}

/**
 * 根据 Subsonic stream/download 请求参数与用户试听音质设置，生成从高到低的音质回退阶梯：
 * - 显式传 maxBitRate：按码率上限映射目标档位并允许向下回退；
 * - 显式传 format=mp3（无 maxBitRate）：从 320k 回退到 128k；
 * - download.view 或 format=raw：按最高可用音质（默认 flac24bit → flac → 320k → 128k）回退；
 * - 其余默认 stream.view：跟随用户 player.playQuality 设置（默认 128k，完全向后兼容）。
 */
export function resolveSubsonicOnlineQualityLadder({
  params = {},
  isDownload = false,
  userPlayQuality = '128k',
  availableTypes = [],
} = {}) {
  const rawFormat = String(params?.format || '').trim().toLowerCase()
  const maxBitRate = Number(params?.maxBitRate) || 0
  const userPref = normalizeSubsonicOnlineQuality(userPlayQuality) || '128k'
  const available = extractAvailableSet(availableTypes)

  let startQuality = userPref
  let includeHiresIfDeclared = false

  if (maxBitRate > 0) {
    if (rawFormat === 'mp3') {
      startQuality = maxBitRate <= 192 ? '128k' : '320k'
    } else if (maxBitRate <= 192) {
      startQuality = '128k'
    } else if (maxBitRate <= 500) {
      startQuality = '320k'
    } else if (maxBitRate <= 1200) {
      startQuality = 'flac'
    } else {
      startQuality = 'flac24bit'
      includeHiresIfDeclared = true
    }
  } else if (rawFormat === 'mp3') {
    startQuality = '320k'
  } else if (isDownload || rawFormat === 'raw') {
    const userIdx = QUALITY_LADDER.indexOf(userPref)
    const flac24Idx = QUALITY_LADDER.indexOf('flac24bit')
    startQuality = (userIdx >= 0 && userIdx < flac24Idx) ? userPref : 'flac24bit'
    includeHiresIfDeclared = true
  }

  let baseSlice
  if (startQuality === 'flac24bit') {
    baseSlice = includeHiresIfDeclared && available.has('hires')
      ? ['hires', ...SUBSONIC_DEFAULT_DOWNLOAD_ORDER]
      : [...SUBSONIC_DEFAULT_DOWNLOAD_ORDER]
  } else {
    const idx = QUALITY_LADDER.indexOf(startQuality)
    baseSlice = idx >= 0 ? QUALITY_LADDER.slice(idx) : ['128k']
  }

  if (!available.size) {
    return [...new Set(baseSlice)]
  }

  // 优先尝试曲目声明支持的档位，同时保留 320k/128k 有损兜底尾链（防元数据声明不完整）
  const filtered = baseSlice.filter((q) => available.has(q) || q === '320k' || q === '128k')
  return [...new Set(filtered.length ? filtered : baseSlice)]
}
