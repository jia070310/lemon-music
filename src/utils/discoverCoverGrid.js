/** 发现页 / 歌单广场封面网格：固定列宽，宽屏只加列不放大卡片 */

export const DISCOVER_COVER_COL_PX = 132
export const DISCOVER_COVER_GAP_PX = 12
export const DISCOVER_COVER_ROWS = 2
/** 窄屏发现页封面 */
export const DISCOVER_COVER_COL_NARROW_PX = 112

export const PLAZA_COVER_COL_PX = 140
export const PLAZA_COVER_GAP_PX = 12
/** 窄屏歌单广场 / 新碟更多 */
export const PLAZA_COVER_COL_NARROW_PX = 116
/** 歌单广场约 6 行一页 */
export const PLAZA_COVER_ROWS = 6

export function calcCoverColumns(containerWidth, colPx, gapPx = 10) {
  const w = Math.max(0, Number(containerWidth) || 0)
  const col = Math.max(48, Number(colPx) || DISCOVER_COVER_COL_PX)
  const gap = Math.max(0, Number(gapPx) || 0)
  if (w < col) return 2
  return Math.max(2, Math.floor((w + gap) / (col + gap)))
}

export function calcCoverPageSize(containerWidth, {
  colPx = DISCOVER_COVER_COL_PX,
  gapPx = DISCOVER_COVER_GAP_PX,
  rows = DISCOVER_COVER_ROWS,
} = {}) {
  return calcCoverColumns(containerWidth, colPx, gapPx) * Math.max(1, rows)
}

/** 无容器测量时的兜底宽度（扣掉侧栏/内边距粗估） */
export function estimateDiscoverContentWidth() {
  if (typeof window === 'undefined') return 1100
  return Math.max(280, window.innerWidth - 260)
}
