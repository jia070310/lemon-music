/**
 * Subsonic Podcast + Bookmark ↔ 柠檬播客订阅 / 进度
 */
import fs from 'fs'
import needle from 'needle'
import {
  deleteProgress,
  getEpisodeForUser,
  getFeed,
  getProgress,
  listEpisodes,
  listFeeds,
  listPlayHistory,
  refreshAllFeeds,
  refreshFeed,
  resolvePodcastCoverFile,
  subscribeFeed,
  unsubscribeFeed,
  upsertProgress,
} from './podcastStore.js'
import {
  isPodcastChannelId,
  isPodcastEpisodeId,
  parsePodcastChannelId,
  parsePodcastEpisodeId,
  podcastChannelIdOf,
  podcastEpisodeIdOf,
} from './subsonicIds.js'
import { fetchPicBuffer, detectImageMime } from './fetchPic.js'
import {
  buildRemoteCoverCacheKey,
  getCachedCover,
  setCachedCover,
} from './coverCache.js'

export {
  isPodcastChannelId,
  isPodcastEpisodeId,
  parsePodcastChannelId,
  parsePodcastEpisodeId,
  podcastChannelIdOf,
  podcastEpisodeIdOf,
}

function isoFromUnix(sec) {
  const n = Number(sec) || 0
  if (n <= 0) return undefined
  const ms = n > 1e12 ? n : n * 1000
  const d = new Date(ms)
  return Number.isFinite(d.getTime()) ? d.toISOString() : undefined
}

export function toPodcastEpisode(ep, { progress = null } = {}) {
  if (!ep?.id) return null
  const id = podcastEpisodeIdOf(ep.id)
  const channelId = podcastChannelIdOf(ep.feedId)
  const duration = Math.max(0, Math.round(Number(ep.duration) || 0))
  const artist = ep.feedAuthor || ep.feedTitle || '播客'
  const album = ep.feedTitle || '播客'
  const title = ep.title || '未命名节目'
  const completed = Boolean(progress?.completed)
  const pos = Number(progress?.positionSec) || 0
  let status = 'completed'
  if (completed) status = 'completed'
  else if (pos > 0) status = 'completed' // Subsonic：可播即 completed；进度走 bookmark
  return {
    id,
    parent: channelId,
    isDir: false,
    title,
    album,
    artist,
    coverArt: id,
    size: undefined,
    contentType: 'audio/mpeg',
    suffix: 'mp3',
    duration: duration || undefined,
    bitRate: undefined,
    path: `podcast/${ep.feedId}/${ep.id}`,
    isVideo: false,
    created: isoFromUnix(ep.pubDate),
    albumId: channelId,
    type: 'podcast',
    mediaType: 'podcast',
    // PodcastEpisode 扩展
    streamId: id,
    channelId,
    description: ep.description || '',
    status,
    publishDate: isoFromUnix(ep.pubDate),
  }
}

export function toPodcastChannel(feed, episodes = null) {
  if (!feed?.id) return null
  const id = podcastChannelIdOf(feed.id)
  const channel = {
    id,
    url: feed.url || '',
    title: feed.title || '未命名播客',
    description: feed.description || '',
    coverArt: id,
    originalImageUrl: feed.imageUrl || '',
    status: feed.lastError ? 'error' : 'completed',
    errorMessage: feed.lastError || undefined,
  }
  if (Array.isArray(episodes)) {
    channel.episode = episodes.filter(Boolean)
  }
  return channel
}

export function listNewestPodcastEpisodes(userId, count = 20) {
  const lim = Math.min(50, Math.max(1, Number(count) || 20))
  const feeds = listFeeds(userId)
  const all = []
  for (const feed of feeds) {
    const data = listEpisodes(userId, feed.id, { page: 1, limit: 10 })
    for (const ep of data?.episodes || []) {
      all.push(toPodcastEpisode(ep))
    }
  }
  all.sort((a, b) => String(b.publishDate || '').localeCompare(String(a.publishDate || '')))
  return all.slice(0, lim)
}

export function listPodcastChannels(userId, { includeEpisodes = false } = {}) {
  const feeds = listFeeds(userId)
  return feeds.map((feed) => {
    if (!includeEpisodes) return toPodcastChannel(feed)
    // 与 gonic 等一致：includeEpisodes 时返回频道全部单集，勿截断 100 条
    const data = listEpisodes(userId, feed.id, { page: 1, limit: 0 })
    const episodes = (data?.episodes || []).map((ep) => toPodcastEpisode(ep))
    return toPodcastChannel(feed, episodes)
  }).filter(Boolean)
}

export function getPodcastChannel(userId, channelId) {
  const feedId = parsePodcastChannelId(channelId) || String(channelId || '').trim()
  const feed = getFeed(userId, feedId)
  if (!feed) return null
  const data = listEpisodes(userId, feed.id, { page: 1, limit: 0 })
  const episodes = (data?.episodes || []).map((ep) => toPodcastEpisode(ep))
  return toPodcastChannel(feed, episodes)
}

export function getPodcastEpisodeChild(userId, episodeSubsonicId) {
  const episodeId = parsePodcastEpisodeId(episodeSubsonicId) || String(episodeSubsonicId || '').trim()
  const ep = getEpisodeForUser(userId, episodeId)
  if (!ep) return null
  const progress = getProgress(userId, episodeId)
  return toPodcastEpisode(ep, { progress })
}

export async function createPodcastChannel(userId, url) {
  const feed = await subscribeFeed(userId, url)
  return toPodcastChannel(feed)
}

export function deletePodcastChannel(userId, channelId) {
  const feedId = parsePodcastChannelId(channelId) || String(channelId || '').trim()
  return unsubscribeFeed(userId, feedId)
}

export async function refreshPodcastChannels(userId, channelId = '') {
  if (channelId) {
    const feedId = parsePodcastChannelId(channelId) || String(channelId || '').trim()
    await refreshFeed(userId, feedId)
    return
  }
  await refreshAllFeeds(userId)
}

function asImageResult(buf, cacheKey) {
  if (!Buffer.isBuffer(buf) || !buf.length) return null
  const mime = detectImageMime(buf) || 'image/jpeg'
  if (cacheKey) setCachedCover(cacheKey, buf, mime)
  return { buffer: buf, mime }
}

export async function coverArtForPodcast(userId, id, size = 0) {
  const preferSize = Number(size) > 0 ? Math.min(500, Math.max(120, Number(size))) : 0
  let feedId = ''
  let imageUrl = ''

  if (isPodcastChannelId(id)) {
    feedId = parsePodcastChannelId(id)
    const feed = getFeed(userId, feedId)
    imageUrl = feed?.imageUrl || ''
    // 频道无图时，用最新一集封面兜底（音流专辑网格只认 coverArt）
    if (!imageUrl && feedId) {
      const data = listEpisodes(userId, feedId, { page: 1, limit: 8 })
      for (const ep of data?.episodes || []) {
        const u = String(ep.imageUrl || ep.feedImageUrl || '').trim()
        if (u) { imageUrl = u; break }
      }
    }
  } else if (isPodcastEpisodeId(id)) {
    const ep = getEpisodeForUser(userId, parsePodcastEpisodeId(id))
    if (!ep) return null
    feedId = ep.feedId
    imageUrl = ep.imageUrl || ep.feedImageUrl || ''
  } else {
    return null
  }

  const local = resolvePodcastCoverFile(userId, feedId)
  if (local && fs.existsSync(local)) {
    try {
      const buf = fs.readFileSync(local)
      if (buf?.length) {
        return { buffer: buf, mime: detectImageMime(buf) || 'image/jpeg' }
      }
    } catch { /* remote fallback */ }
  }

  if (!imageUrl) return null
  if (imageUrl.startsWith('/')) {
    // 本站自定义封面路径：已尝试本地文件
    return null
  }
  const cacheKey = buildRemoteCoverCacheKey(imageUrl, preferSize)
  const cached = getCachedCover(cacheKey)
  if (cached?.buffer?.length) return cached
  const body = await fetchPicBuffer(imageUrl, { size: preferSize })
  return asImageResult(body, cacheKey)
}

function guessMimeFromUrl(url) {
  const s = String(url || '').toLowerCase()
  if (/\.m4a(\?|#|$)/.test(s) || /\.aac(\?|#|$)/.test(s)) return 'audio/mp4'
  if (/\.ogg(\?|#|$)/.test(s) || /\.opus(\?|#|$)/.test(s)) return 'audio/ogg'
  if (/\.wav(\?|#|$)/.test(s)) return 'audio/wav'
  if (/\.flac(\?|#|$)/.test(s)) return 'audio/flac'
  return 'audio/mpeg'
}

function isNonAudioContentType(contentType) {
  const t = String(contentType || '').toLowerCase()
  if (!t) return false
  if (t.includes('audio/') || t.includes('application/octet-stream') || t.includes('binary')) return false
  if (t.includes('json') || t.includes('html') || t.includes('text/')) return true
  return false
}

/** Subsonic stream：播客单集反向代理 */
export async function streamPodcastEpisode(req, res, episodeSubsonicId) {
  const episodeId = parsePodcastEpisodeId(episodeSubsonicId)
  if (!episodeId) return { ok: false, code: 70, message: 'Song not found' }
  const ep = getEpisodeForUser(req.user.id, episodeId)
  if (!ep?.audioUrl) return { ok: false, code: 70, message: 'Song not found' }

  const url = String(ep.audioUrl || '').trim()
  if (!/^https?:\/\//i.test(url)) {
    return { ok: false, code: 0, message: 'Invalid audio URL' }
  }

  const headers = req.headers.range ? { Range: req.headers.range } : {}
  const upstream = needle.get(url, {
    follow_max: 5,
    headers,
    parse_response: false,
    open_timeout: 15000,
    response_timeout: 30000,
    read_timeout: 0,
  })

  let aborted = false
  const abortUpstream = () => {
    if (aborted) return
    aborted = true
    try { upstream.request?.abort?.() } catch {}
  }
  req.on('close', abortUpstream)
  res.on('close', abortUpstream)

  const fail = (status, message) => {
    if (!res.headersSent) res.status(status).type('text/plain').send(message)
    abortUpstream()
  }

  upstream.on('header', (statusCode, respHeaders) => {
    if (aborted) return
    if (statusCode >= 400) {
      fail(statusCode, '播客音频不可用')
      return
    }
    const rawMime = respHeaders['content-type']?.split(';')[0]?.trim() || ''
    if (isNonAudioContentType(rawMime)) {
      fail(502, '播客返回了非音频内容')
      return
    }
    const mime = rawMime || guessMimeFromUrl(url)
    res.setHeader('Content-Type', mime || 'audio/mpeg')
    res.setHeader('Accept-Ranges', 'bytes')
    res.setHeader('Cache-Control', 'private, no-cache')
    if (respHeaders['content-length']) res.setHeader('Content-Length', respHeaders['content-length'])
    if (statusCode === 206 && respHeaders['content-range']) {
      res.status(206)
      res.setHeader('Content-Range', respHeaders['content-range'])
    }
    if (req.method === 'HEAD') {
      if (!res.headersSent) res.status(statusCode >= 200 && statusCode < 400 ? statusCode : 200)
      res.end()
      abortUpstream()
    }
  })

  upstream.on('err', () => {
    if (!res.headersSent && !aborted) res.status(502).type('text/plain').send('播客流传输失败')
    abortUpstream()
  })

  if (req.method !== 'HEAD') upstream.pipe(res)
  return { ok: true }
}

/** Subsonic position 为毫秒 */
export function listBookmarks(userId) {
  const history = listPlayHistory(userId, { limit: 40 })
  const bookmarks = []
  for (const item of history) {
    const posSec = Number(item.progress?.positionSec) || 0
    if (posSec < 1 && !item.progress?.completed) continue
    const entry = toPodcastEpisode(item, { progress: item.progress })
    if (!entry) continue
    bookmarks.push({
      position: Math.round(posSec * 1000),
      comment: item.progress?.completed ? 'completed' : '',
      created: isoFromUnix(item.progress?.updatedAt) || new Date().toISOString(),
      changed: isoFromUnix(item.progress?.updatedAt) || new Date().toISOString(),
      entry,
    })
  }
  return bookmarks
}

export function createBookmark(userId, episodeSubsonicId, positionMs, comment = '') {
  const episodeId = parsePodcastEpisodeId(episodeSubsonicId)
  if (!episodeId) return null
  const ep = getEpisodeForUser(userId, episodeId)
  if (!ep) return null
  const positionSec = Math.max(0, Number(positionMs) || 0) / 1000
  const completed = String(comment || '').toLowerCase() === 'completed'
    || (ep.duration > 30 && positionSec >= ep.duration * 0.92)
  const progress = upsertProgress(userId, episodeId, {
    positionSec,
    durationSec: ep.duration || 0,
    completed,
    reset: true,
  })
  const entry = toPodcastEpisode(ep, { progress })
  return {
    position: Math.round((Number(progress?.positionSec) || positionSec) * 1000),
    comment: comment || '',
    created: new Date().toISOString(),
    changed: new Date().toISOString(),
    entry,
  }
}

export function deleteBookmark(userId, episodeSubsonicId) {
  const episodeId = parsePodcastEpisodeId(episodeSubsonicId)
  if (!episodeId) return false
  return deleteProgress(userId, episodeId)
}
