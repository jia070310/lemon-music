/**
 * 箭头等客户端自定义媒体源助手：按歌名/艺人名出歌词、封面、头像、简介（不依赖曲库 id）。
 */
import { readEmbeddedCover } from '../meta.js'
import { findLibraryTrackByIdentity, queryCachedTracks } from './libraryCache.js'
import { userMusicDirs } from './subsonicCatalog.js'
import { onlineArtistIdOf } from './subsonicIds.js'
import { coverArtForOnlineArtist } from './subsonicOnline.js'
import { fetchTrackCover, fetchTrackLyric } from './trackMeta.js'
import { findLyricsByArtistTitle } from './subsonicLyrics.js'
import { lookupArtistBioByName } from './artistBio.js'
import { normalizeLyricText } from './lyric.js'
import { detectImageMime } from './fetchPic.js'
import {
  buildLocalCoverCacheKey,
  buildRemoteCoverCacheKey,
  getCachedCover,
  setCachedCover,
} from './coverCache.js'

function preferSize(size) {
  const n = Number(size)
  if (!Number.isFinite(n) || n <= 0) return 0
  return Math.min(800, Math.max(120, Math.round(n)))
}

function asCoverResult(buffer, mimeHint = '') {
  if (!buffer?.length) return null
  const mime = mimeHint || detectImageMime(buffer) || 'image/jpeg'
  return { buffer, mime }
}

function norm(s) {
  return String(s || '').trim().toLowerCase()
}

/** 本地库：优先精确 title+artist，其次带 album 过滤 */
async function localCoverByMeta(userId, { title, artist, album }) {
  const dirs = userMusicDirs(userId)
  if (!dirs.length) return null

  let track = null
  if (title) {
    track = findLibraryTrackByIdentity({ title, artist }, dirs)
  }
  if (!track && title && album) {
    const hit = queryCachedTracks({
      dirs,
      page: 1,
      limit: 20,
      maxLimit: 40,
      q: title,
      artist: artist || undefined,
      album,
      sort: 'title',
    })
    track = hit.items?.[0] || null
  }
  if (!track?.filePath && !track?.path) return null
  const filePath = track.filePath || track.path
  const cacheKey = buildLocalCoverCacheKey(filePath)
  const cached = getCachedCover(cacheKey)
  if (cached?.buffer?.length) return cached
  try {
    const cover = await readEmbeddedCover(filePath)
    if (!cover?.buffer?.length) return null
    const mime = cover.mime || detectImageMime(cover.buffer) || 'image/jpeg'
    setCachedCover(cacheKey, cover.buffer, mime, undefined, {})
    return { buffer: cover.buffer, mime }
  } catch {
    return null
  }
}

/**
 * 按 title / artist / album 找封面（本地内嵌优先，再在线搜）。
 * @returns {Promise<{ buffer: Buffer, mime: string } | null>}
 */
export async function coverArtByMeta(userId, { title = '', artist = '', album = '', size = 0 } = {}) {
  const qTitle = String(title || '').trim()
  const qArtist = String(artist || '').trim()
  const qAlbum = String(album || '').trim()
  if (!qTitle && !qArtist && !qAlbum) return null

  const local = await localCoverByMeta(userId, {
    title: qTitle,
    artist: qArtist,
    album: qAlbum,
  })
  if (local?.buffer?.length) return local

  const keywordParts = [qTitle, qArtist, qAlbum].filter(Boolean)
  const cacheSeed = `meta:${norm(qTitle)}|${norm(qArtist)}|${norm(qAlbum)}|${preferSize(size)}`
  const remoteKey = buildRemoteCoverCacheKey(cacheSeed, preferSize(size))
  const cached = getCachedCover(remoteKey)
  if (cached?.buffer?.length) return cached

  try {
    const buf = await fetchTrackCover({
      musicInfo: {
        name: qTitle || qAlbum,
        singer: qArtist,
        album: qAlbum,
      },
      task: {
        name: qTitle || qAlbum,
        singer: qArtist,
      },
      asBuffer: true,
      useOtherSource: true,
      userId,
    })
    const hit = asCoverResult(buf)
    if (hit) {
      setCachedCover(remoteKey, hit.buffer, hit.mime)
      return hit
    }
  } catch (e) {
    console.warn('[subsonic] coverArtByMeta', keywordParts.join(' '), e?.message || e)
  }
  return null
}

/**
 * 按艺人名出头像（复用网络艺人封面补全）。
 * @returns {Promise<{ buffer: Buffer, mime: string } | null>}
 */
export async function artistAvatarByName(userId, { artist = '', size = 0 } = {}) {
  const name = String(artist || '').trim()
  if (!name || name === '未知艺术家' || name === '未知歌手') return null
  try {
    return await coverArtForOnlineArtist(userId, onlineArtistIdOf(name), size)
  } catch (e) {
    console.warn('[subsonic] artistAvatarByName', name, e?.message || e)
    return null
  }
}

/**
 * 按 artist+title 取歌词正文（本地内嵌/.lrc → 在线）。
 * @returns {Promise<{ artist: string, title: string, lyric: string } | null>}
 */
export async function lyricsByMeta(userId, { artist = '', title = '' } = {}) {
  const qArtist = String(artist || '').trim()
  const qTitle = String(title || '').trim()
  if (!qArtist && !qTitle) return null

  const found = await findLyricsByArtistTitle(userId, qArtist, qTitle)
  if (found?.value) {
    return {
      artist: found.artist || qArtist,
      title: found.title || qTitle,
      lyric: normalizeLyricText(found.value),
    }
  }

  try {
    const lrc = await fetchTrackLyric({
      musicInfo: { name: qTitle, singer: qArtist },
      userId,
    })
    const lyric = normalizeLyricText(lrc?.lyric || '')
    if (lyric) {
      return { artist: qArtist, title: qTitle, lyric }
    }
  } catch (e) {
    console.warn('[subsonic] lyricsByMeta', qArtist, qTitle, e?.message || e)
  }
  return null
}

/**
 * 按艺人名取简介（扁平 JSON，方便箭头自定义「简介路径」）。
 * @returns {Promise<{ name: string, biography: string, img: string, source: string } | null>}
 */
export async function artistInfoByName(userId, { artist = '' } = {}) {
  const name = String(artist || '').trim()
  if (!name || name === '未知艺术家' || name === '未知歌手') return null
  try {
    const bio = await lookupArtistBioByName(userId, name)
    const biography = String(bio?.desc || '').trim()
    const img = String(bio?.img || '').trim()
    if (!biography && !img) return null
    return {
      name: String(bio?.name || name).trim() || name,
      biography,
      img,
      source: String(bio?.source || '').trim(),
    }
  } catch (e) {
    console.warn('[subsonic] artistInfoByName', name, e?.message || e)
    return null
  }
}
