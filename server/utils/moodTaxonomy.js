/**
 * 情绪地图分类 / 标签（与 Web「情绪地图」总览口径一致）
 * 坐标：x = valence（悲伤←→开心），y = arousal（慢←→快），约 [-1, 1]
 */

export const MOOD_CATEGORIES = [
  { id: 'happy', name: '开心' },
  { id: 'heal', name: '治愈' },
  { id: 'sad', name: '伤感' },
  { id: 'fire', name: '热血' },
  { id: 'night', name: '深夜' },
  { id: 'travel', name: '旅行' },
]

/** 额外标签（区域规则，不是互斥主分类） */
export const MOOD_TAGS = [
  { id: 'commute', name: '通勤' },
  { id: 'memory', name: '回忆' },
]

const CATEGORY_IDS = new Set(MOOD_CATEGORIES.map((c) => c.id))
const TAG_IDS = new Set(MOOD_TAGS.map((t) => t.id))

export function isMoodCategoryId(id) {
  return CATEGORY_IDS.has(String(id || '').trim())
}

export function isMoodTagId(id) {
  return TAG_IDS.has(String(id || '').trim())
}

export function classifyMoodPoint(xRaw, yRaw) {
  const x = Number(xRaw) || 0
  const y = Number(yRaw) || 0
  const scores = {
    happy: x * 1.15 + y * 0.35,
    heal: x * 0.95 - y * 1.05,
    sad: -x * 1.2 - y * 0.25,
    fire: y * 1.28 + x * 0.38,
    night: -y * 1.12 - x * 0.4,
    travel: 0.22 - Math.abs(x) * 0.15 + y * 0.5,
  }
  let best = 'heal'
  let bestScore = -Infinity
  for (const [id, score] of Object.entries(scores)) {
    if (score > bestScore) {
      bestScore = score
      best = id
    }
  }
  return best
}

export function matchMoodTag(id, xRaw, yRaw) {
  const tag = String(id || '').trim()
  const x = Number(xRaw) || 0
  const y = Number(yRaw) || 0
  if (tag === 'commute') return Math.abs(x) < 0.45 && y > -0.15 && y < 0.45
  if (tag === 'memory') return x < 0.25 && y < 0.2
  // 主分类也可当 tag 传入：与 category 同一套归类
  if (isMoodCategoryId(tag)) return classifyMoodPoint(x, y) === tag
  return false
}

export function pointMatchesMoodFilter({ category = '', tag = '' } = {}, x, y) {
  const cat = String(category || '').trim()
  const tg = String(tag || '').trim()
  if (tg) return matchMoodTag(tg, x, y)
  if (cat) return classifyMoodPoint(x, y) === cat
  return false
}
