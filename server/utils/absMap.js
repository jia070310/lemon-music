/**
 * Audiobookshelf 兼容：柠檬播客 → ABS「有声书」book 库
 * （箭头「有声书」只认 mediaType=book；Subsonic 连接不会出现该入口）
 */
import {
  getEpisodeForUser,
  getFeed,
  getProgress,
  listEpisodes,
  listFeeds,
  listPlayHistory,
} from './podcastStore.js'

/** 对外宣称的 ABS 兼容版本（箭头要求 ≥ 2.0，勿用柠檬自身 1.x） */
export const ABS_COMPAT_VERSION = '2.26.0'
export const ABS_LIBRARY_ID = 'lib_lemon_audiobooks'
export const ABS_FOLDER_ID = 'fol_lemon_audiobooks'

export function absItemId(feedId) {
  return `li_${String(feedId || '').trim()}`
}

export function parseAbsItemId(id) {
  const raw = String(id || '')
  if (!raw.startsWith('li_')) return ''
  return raw.slice(3)
}

export function absEpisodeId(episodeId) {
  return `ep_${String(episodeId || '').trim()}`
}

export function parseAbsEpisodeId(id) {
  const raw = String(id || '')
  if (!raw.startsWith('ep_')) return ''
  return raw.slice(3)
}

export function absServerSettings() {
  return {
    id: 'server-settings',
    scannerFindCovers: false,
    scannerCoverProvider: 'itunes',
    scannerParseSubtitle: false,
    scannerPreferMatchedMetadata: false,
    scannerDisableWatcher: true,
    storeCoverWithItem: false,
    storeMetadataWithItem: false,
    metadataFileFormat: 'json',
    chromecastEnabled: false,
    dateFormat: 'MM/dd/yyyy',
    language: 'zh-cn',
    logLevel: 2,
    version: ABS_COMPAT_VERSION,
  }
}

export function absLibrary() {
  const now = Date.now()
  return {
    id: ABS_LIBRARY_ID,
    name: '柠檬有声书',
    folders: [{
      id: ABS_FOLDER_ID,
      fullPath: '/lemon-audiobooks',
      libraryId: ABS_LIBRARY_ID,
      addedAt: now,
    }],
    displayOrder: 1,
    icon: 'audiobook',
    mediaType: 'book',
    provider: 'itunes',
    settings: {
      coverAspectRatio: 1,
      disableWatcher: true,
      autoScanCronExpression: null,
    },
    createdAt: now,
    lastUpdate: now,
  }
}

function msFromUnix(sec) {
  const n = Number(sec) || 0
  if (n <= 0) return Date.now()
  return n > 1e12 ? n : n * 1000
}

function loadFeedEpisodes(userId, feedId) {
  const data = listEpisodes(userId, feedId, { page: 1, limit: 200 })
  return data?.episodes || []
}

function streamUrlForEpisode(epAbsId, token = '') {
  const q = token ? `?token=${encodeURIComponent(token)}` : ''
  return `/abs/stream/${epAbsId}${q}`
}

function episodeToAudioFile(ep, index) {
  const duration = Math.max(0, Number(ep.duration) || 0)
  const publishedAt = msFromUnix(ep.pubDate)
  const title = ep.title || `第 ${index} 章`
  return {
    index,
    ino: String(ep.id),
    metadata: {
      filename: `${title}.mp3`,
      ext: '.mp3',
      path: `/lemon-audiobooks/${ep.feedId}/${ep.id}.mp3`,
      relPath: `${ep.id}.mp3`,
      size: 0,
      mtimeMs: publishedAt,
      ctimeMs: publishedAt,
      birthtimeMs: publishedAt,
    },
    addedAt: publishedAt,
    updatedAt: publishedAt,
    trackNumFromMeta: index,
    discNumFromMeta: null,
    trackNumFromFilename: index,
    discNumFromFilename: null,
    manuallyVerified: false,
    exclude: false,
    error: null,
    format: 'MP3',
    duration,
    bitRate: 128000,
    language: null,
    codec: 'mp3',
    timeBase: '1/14112000',
    channels: 2,
    channelLayout: 'stereo',
    chapters: [],
    embeddedCoverArt: null,
    metaTags: {
      tagAlbum: ep.feedTitle || '',
      tagArtist: ep.feedAuthor || '',
      tagTitle: title,
      tagTrack: String(index),
    },
    mimeType: 'audio/mpeg',
    // 柠檬扩展：便于 play/stream 反查
    _lemonEpisodeId: ep.id,
  }
}

function buildTracksAndChapters(episodes, libraryItemId, token = '') {
  const audioFiles = []
  const tracks = []
  const chapters = []
  let offset = 0
  episodes.forEach((ep, i) => {
    const index = i + 1
    const duration = Math.max(0, Number(ep.duration) || 0)
    const file = episodeToAudioFile(ep, index)
    audioFiles.push(file)
    const epAbsId = absEpisodeId(ep.id)
    const title = ep.title || `第 ${index} 章`
    tracks.push({
      index,
      startOffset: offset,
      duration,
      title: `${title}.mp3`,
      contentUrl: streamUrlForEpisode(epAbsId, token),
      mimeType: 'audio/mpeg',
      metadata: file.metadata,
      _lemonEpisodeId: ep.id,
      _episodeAbsId: epAbsId,
    })
    chapters.push({
      id: i,
      start: offset,
      end: offset + duration,
      title,
    })
    offset += duration
  })
  return { audioFiles, tracks, chapters, totalDuration: offset }
}

/** 全书绝对进度 → 某一集 + 集内秒数 */
export function mapAbsoluteTimeToEpisode(episodes, absoluteSec) {
  const t = Math.max(0, Number(absoluteSec) || 0)
  if (!episodes.length) return null
  let remaining = t
  for (let i = 0; i < episodes.length; i++) {
    const ep = episodes[i]
    const dur = Math.max(0, Number(ep.duration) || 0)
    if (dur <= 0) {
      if (i === episodes.length - 1) {
        return { episode: ep, positionSec: remaining, absoluteSec: t }
      }
      continue
    }
    if (remaining < dur || i === episodes.length - 1) {
      return {
        episode: ep,
        positionSec: Math.min(remaining, dur),
        absoluteSec: t,
      }
    }
    remaining -= dur
  }
  const last = episodes[episodes.length - 1]
  return { episode: last, positionSec: Number(last.duration) || 0, absoluteSec: t }
}

/** 某一集进度 → 全书绝对秒数 */
export function mapEpisodeToAbsoluteTime(episodes, episodeId, positionSec) {
  let offset = 0
  for (const ep of episodes) {
    if (ep.id === episodeId) return offset + Math.max(0, Number(positionSec) || 0)
    offset += Math.max(0, Number(ep.duration) || 0)
  }
  return Math.max(0, Number(positionSec) || 0)
}

export function toAbsLibraryItem(userId, feed, { expanded = false, token = '' } = {}) {
  if (!feed?.id) return null
  const libraryItemId = absItemId(feed.id)
  const addedAt = msFromUnix(feed.createdAt)
  const updatedAt = msFromUnix(feed.lastFetchedAt || feed.createdAt)
  const authorName = feed.author || '未知'

  let episodes = []
  let audioFiles = []
  let tracks = []
  let chapters = []
  let totalDuration = 0
  const numEpisodes = Number(feed.episodeCount) || 0

  if (expanded) {
    episodes = loadFeedEpisodes(userId, feed.id)
    const built = buildTracksAndChapters(episodes, libraryItemId, token)
    audioFiles = built.audioFiles
    tracks = built.tracks
    chapters = built.chapters
    totalDuration = built.totalDuration
  }

  const meta = {
    title: feed.title || '未命名有声书',
    titleIgnorePrefix: feed.title || '未命名有声书',
    subtitle: null,
    authors: authorName ? [{ id: `aut_${feed.id}`, name: authorName }] : [],
    narrators: [],
    series: [],
    genres: ['Audiobook', 'Podcast'],
    publishedYear: null,
    publishedDate: null,
    publisher: null,
    description: feed.description || '',
    isbn: null,
    asin: null,
    language: null,
    explicit: false,
    abridged: false,
    authorName,
    authorNameLF: authorName,
    narratorName: '',
    seriesName: '',
  }

  const media = {
    libraryItemId,
    metadata: meta,
    coverPath: null,
    tags: [],
    numTracks: expanded ? audioFiles.length : numEpisodes,
    numAudioFiles: expanded ? audioFiles.length : numEpisodes,
    numChapters: expanded ? chapters.length : numEpisodes,
    numMissingParts: 0,
    numInvalidAudioFiles: 0,
    duration: totalDuration,
    size: 0,
    ebookFormat: null,
  }
  if (expanded) {
    media.audioFiles = audioFiles
    media.chapters = chapters
    media.tracks = tracks
    media.ebookFile = null
  }

  return {
    id: libraryItemId,
    ino: String(feed.id),
    libraryId: ABS_LIBRARY_ID,
    folderId: ABS_FOLDER_ID,
    path: `/lemon-audiobooks/${feed.id}`,
    relPath: feed.id,
    isFile: false,
    mtimeMs: updatedAt,
    ctimeMs: addedAt,
    birthtimeMs: addedAt,
    addedAt,
    updatedAt,
    isMissing: false,
    isInvalid: false,
    mediaType: 'book',
    media,
    libraryFiles: [],
    size: 0,
  }
}

export function listAbsItems(userId, { limit = 50, page = 0, minified = false, token = '' } = {}) {
  const feeds = listFeeds(userId)
  const start = Math.max(0, Number(page) || 0) * Math.max(1, Number(limit) || 50)
  const lim = Math.min(200, Math.max(1, Number(limit) || 50))
  const slice = feeds.slice(start, start + lim)
  const results = slice
    .map((f) => toAbsLibraryItem(userId, f, { expanded: !minified, token }))
    .filter(Boolean)
  return {
    results,
    total: feeds.length,
    limit: lim,
    page: Math.max(0, Number(page) || 0),
    minified: Boolean(minified),
  }
}

export function getAbsItem(userId, itemId, { expanded = true, token = '' } = {}) {
  const feedId = parseAbsItemId(itemId)
  if (!feedId) return null
  const feed = getFeed(userId, feedId)
  if (!feed) return null
  return toAbsLibraryItem(userId, feed, { expanded, token })
}

/** 保留：按集取「章节」信息（play/:episodeId 仍可用） */
export function getAbsEpisode(userId, itemId, episodeId) {
  const feedId = parseAbsItemId(itemId)
  const epId = parseAbsEpisodeId(episodeId)
  if (!feedId || !epId) return null
  const ep = getEpisodeForUser(userId, epId)
  if (!ep || ep.feedId !== feedId) return null
  const duration = Math.max(0, Number(ep.duration) || 0)
  const publishedAt = msFromUnix(ep.pubDate)
  return {
    libraryItemId: absItemId(feedId),
    id: absEpisodeId(ep.id),
    index: 1,
    title: ep.title || '未命名章节',
    subtitle: '',
    description: ep.description || '',
    pubDate: ep.pubDate ? new Date(publishedAt).toUTCString() : '',
    audioFile: episodeToAudioFile(ep, 1),
    publishedAt,
    addedAt: publishedAt,
    updatedAt: publishedAt,
    duration,
    size: 0,
    _lemonEpisodeId: ep.id,
  }
}

export function toAbsMediaProgress(userId, item) {
  const feedId = item.feedId
  const episodeId = item.id
  if (!feedId || !episodeId) return null
  const libraryItemId = absItemId(feedId)
  const episodes = loadFeedEpisodes(userId, feedId)
  const positionSec = Math.max(0, Number(item.progress?.positionSec) || 0)
  const currentTime = mapEpisodeToAbsoluteTime(episodes, episodeId, positionSec)
  const duration = episodes.reduce((s, ep) => s + Math.max(0, Number(ep.duration) || 0), 0)
    || Math.max(0, Number(item.progress?.durationSec) || Number(item.duration) || 0)
  const isFinished = Boolean(item.progress?.completed)
  const progress = duration > 0 ? Math.min(1, currentTime / duration) : (isFinished ? 1 : 0)
  const lastUpdate = msFromUnix(item.progress?.updatedAt)
  return {
    id: libraryItemId,
    libraryItemId,
    episodeId: null,
    duration,
    progress,
    currentTime,
    isFinished,
    hideFromContinueListening: false,
    lastUpdate,
    startedAt: lastUpdate,
    finishedAt: isFinished ? lastUpdate : null,
  }
}

export function listAbsMediaProgress(userId) {
  // 每个 feed 只保留最新一条进度
  const byItem = new Map()
  for (const item of listPlayHistory(userId, { limit: 40 })) {
    const progress = toAbsMediaProgress(userId, item)
    if (!progress) continue
    if (!byItem.has(progress.libraryItemId)) byItem.set(progress.libraryItemId, progress)
  }
  return [...byItem.values()]
}

export function getAbsProgressFor(userId, libraryItemId, episodeId = '') {
  const feedId = parseAbsItemId(libraryItemId)
  if (!feedId) return null
  const feed = getFeed(userId, feedId)
  if (!feed) return null

  if (episodeId) {
    const epId = parseAbsEpisodeId(episodeId)
    const ep = getEpisodeForUser(userId, epId)
    if (!ep || ep.feedId !== feedId) return null
    const progress = getProgress(userId, epId)
    if (!progress) return null
    return toAbsMediaProgress(userId, { ...ep, progress })
  }

  // 全书：取该 feed 下最近进度
  const history = listPlayHistory(userId, { limit: 40 })
    .filter((h) => h.feedId === feedId)
  if (!history.length) return null
  return toAbsMediaProgress(userId, history[0])
}

export function buildPlaySession(userId, libraryItem, {
  episode = null,
  currentTime = 0,
  token = '',
} = {}) {
  const tracks = libraryItem.media?.tracks || []
  const chapters = libraryItem.media?.chapters || []
  const duration = Math.max(0, Number(libraryItem.media?.duration) || 0)
  let start = Math.max(0, Number(currentTime) || 0)
  let episodeId = null
  let displayTitle = libraryItem.media?.metadata?.title || ''
  let audioTracks = tracks

  if (episode) {
    episodeId = episode.id
    displayTitle = episode.title || displayTitle
    const track = tracks.find((t) => t._episodeAbsId === episode.id || t._lemonEpisodeId === episode._lemonEpisodeId)
    if (track) {
      start = track.startOffset + Math.max(0, Number(currentTime) || 0)
      audioTracks = tracks
    } else {
      const dur = Math.max(0, Number(episode.duration) || 0)
      audioTracks = [{
        index: 1,
        startOffset: 0,
        duration: dur,
        title: `${episode.title || 'chapter'}.mp3`,
        contentUrl: streamUrlForEpisode(episode.id, token),
        mimeType: 'audio/mpeg',
        metadata: episode.audioFile?.metadata,
      }]
      start = Math.max(0, Number(currentTime) || 0)
    }
  }

  const sessionId = `play_${libraryItem.id}_${Date.now().toString(36)}`
  const now = Date.now()
  return {
    id: sessionId,
    userId: String(userId),
    libraryId: ABS_LIBRARY_ID,
    libraryItemId: libraryItem.id,
    episodeId,
    mediaType: 'book',
    mediaMetadata: libraryItem.media?.metadata || {},
    chapters,
    displayTitle,
    displayAuthor: libraryItem.media?.metadata?.authorName || '',
    coverPath: null,
    duration: audioTracks.length > 1 ? duration : (audioTracks[0]?.duration || duration),
    playMethod: 3,
    mediaPlayer: 'unknown',
    deviceInfo: {},
    date: new Date().toISOString().slice(0, 10),
    dayOfWeek: new Date().toLocaleDateString('en-US', { weekday: 'long' }),
    timeListening: 0,
    startTime: start,
    currentTime: start,
    startedAt: now,
    updatedAt: now,
    audioTracks: audioTracks.map(({ _lemonEpisodeId, _episodeAbsId, ...rest }) => rest),
    videoTrack: null,
    libraryItem,
  }
}

export function personalizedShelves(userId, token = '') {
  const continueItems = listAbsMediaProgress(userId)
    .filter((p) => !p.isFinished && p.currentTime > 5)
    .slice(0, 10)
    .map((p) => {
      const item = getAbsItem(userId, p.libraryItemId, { expanded: false, token })
      if (!item) return null
      return { ...item, progress: p.progress, recentEpisode: null }
    })
    .filter(Boolean)

  const recent = listAbsItems(userId, { limit: 10, page: 0, minified: true, token }).results || []

  return [
    {
      id: 'continue-listening',
      label: 'Continue Listening',
      labelStringKey: 'LabelContinueListening',
      type: 'books',
      entities: continueItems,
    },
    {
      id: 'recently-added',
      label: 'Recently Added',
      labelStringKey: 'LabelRecentlyAdded',
      type: 'books',
      entities: recent,
    },
  ]
}
