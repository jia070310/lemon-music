/** 发现/广场封面列表：音源常单页只回 ~20，按目标条数连续拉 API 页拼装 */

export const DISCOVER_API_PAGE_SIZE = 20

/**
 * @param {object} opts
 * @param {number} opts.want 本页目标条数
 * @param {number} [opts.startOffset] 从总列表第几条开始（UI 翻页）
 * @param {number} [opts.apiPageSize]
 * @param {number} [opts.maxPages]
 * @param {string} [opts.fallbackSource]
 * @param {(apiPage: number, apiPageSize: number) => Promise<object>} opts.fetchPage
 *   返回插件 data：{ list, total, hasMore, allPage, regions, unsupported, ... }
 */
export async function collectCoverFeedPages({
  want,
  startOffset = 0,
  apiPageSize = DISCOVER_API_PAGE_SIZE,
  maxPages = 8,
  fallbackSource = '',
  fetchPage,
}) {
  const target = Math.max(1, Number(want) || 1)
  const offset = Math.max(0, Number(startOffset) || 0)
  const pageSize = Math.max(1, Number(apiPageSize) || DISCOVER_API_PAGE_SIZE)
  let apiPage = Math.floor(offset / pageSize) + 1
  let skip = offset % pageSize
  const collected = []
  const seen = new Set()
  let reportedTotal = 0
  let lastHasMore = true
  let lastAllPage = 1
  let lastRegions
  let lastUnsupported = false
  let lastRawListLen = 0
  let lastFetchedPage = apiPage
  let guard = 0

  while (collected.length < target && guard < maxPages) {
    guard += 1
    lastFetchedPage = apiPage
    const data = (await fetchPage(apiPage, pageSize)) || {}
    lastUnsupported = Boolean(data.unsupported)
    if (data.regions) lastRegions = data.regions
    lastAllPage = Math.max(1, Number(data.allPage) || lastAllPage)
    reportedTotal = Number(data.total) || reportedTotal
    if (lastUnsupported) {
      lastHasMore = false
      break
    }
    const raw = Array.isArray(data.list) ? data.list : []
    lastRawListLen = raw.length
    let chunk = skip > 0 ? raw.slice(skip) : raw
    skip = 0
    let added = 0
    for (const item of chunk) {
      if (!item?.id) continue
      const key = `${item.source || fallbackSource}:${item.id}`
      if (seen.has(key)) continue
      seen.add(key)
      collected.push(item)
      added += 1
      if (collected.length >= target) break
    }
    if (typeof data.hasMore === 'boolean') {
      lastHasMore = data.hasMore
    } else if (reportedTotal > pageSize) {
      // 仅当 total 明显大于单页时才信；QQ 等会用 list.length 冒充 total 导致误判无下一页
      lastHasMore = apiPage * pageSize < reportedTotal
    } else if (lastAllPage > 1) {
      lastHasMore = apiPage < lastAllPage
    } else {
      lastHasMore = raw.length >= pageSize
    }
    // 本页无新增（整页重复）也视为没有更多，避免空转
    if (!raw.length || !lastHasMore || added === 0 || collected.length >= target) break
    apiPage += 1
  }

  const list = collected.slice(0, target)
  let hasMore = false
  if (lastUnsupported) {
    hasMore = false
  } else if (reportedTotal > pageSize) {
    hasMore = offset + list.length < reportedTotal
  } else if (lastAllPage > 1) {
    const approxTotal = lastAllPage * pageSize
    hasMore = offset + list.length < approxTotal || lastHasMore
  } else {
    hasMore = lastHasMore
  }

  return {
    list,
    total: reportedTotal,
    hasMore,
    allPage: lastAllPage,
    regions: lastRegions,
    unsupported: lastUnsupported,
    /** API 语义下的大约总页数（按 apiPageSize） */
    apiAllPage: lastAllPage,
    /** 已拉到的最后一页 API page；下一页预取用 lastApiPage+1 */
    lastApiPage: lastFetchedPage,
    lastRawListLen,
  }
}

/** 把音源 allPage（按 apiPageSize）换算成 UI 总页数 */
export function uiPagesFromApiAllPage(apiAllPage, uiPageSize, apiPageSize = DISCOVER_API_PAGE_SIZE) {
  const apiPages = Math.max(1, Number(apiAllPage) || 1)
  const want = Math.max(1, Number(uiPageSize) || 1)
  const size = Math.max(1, Number(apiPageSize) || DISCOVER_API_PAGE_SIZE)
  return Math.max(1, Math.ceil((apiPages * size) / want))
}
