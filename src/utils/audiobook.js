import { isMusicFreePlatformKey } from './platforms.js'

/**
 * 听书/小说搜索常返回「整本书」容器（封面有、不可直接播），
 * 需打开后再拉章节列表播放。
 */
export function getAudiobookAlbumId(item) {
  if (!item || typeof item !== 'object') return ''
  const mf = item.mfItem && typeof item.mfItem === 'object' ? item.mfItem : null
  return String(
    item.albumId
    || mf?.albumId
    || item.extra?.bookId
    || mf?.extra?.bookId
    || '',
  ).trim()
}

function hasPlayableTrackDuration(item, mf = null) {
  const dur = Number(item?.duration || mf?.duration || 0)
  if (dur > 0) return true
  const interval = String(item?.interval || mf?.interval || '').trim()
  return /^\d+:\d+/.test(interval)
}

export function isAudiobookContainer(item) {
  if (!item || typeof item !== 'object') return false
  const id = String(item.id || item.songId || item.songmid || '').trim()
  if (!id) return false

  const mf = item.mfItem && typeof item.mfItem === 'object' ? item.mfItem : null
  // 显式听书标记：喜马拉雅等插件回退搜专辑时会打 bookContainer / isAudio=false
  if (
    item.extra?.isAudio === false
    || item.extra?.bookContainer
    || mf?.extra?.isAudio === false
    || mf?.extra?.bookContainer
    || mf?.isAudio === false
  ) {
    return true
  }

  // 内置音源（QQ/酷我/网易等）只出歌曲，不会出「整本书」容器
  const source = String(item.source || mf?.platform || '').trim()
  if (!isMusicFreePlatformKey(source)) return false

  const albumId = getAudiobookAlbumId(item)
  // MusicFree 听书源：书容器常无时长，且 albumId 与 id 同书；有单曲时长的当歌，避免音乐插件误判
  if (albumId && albumId === id && !hasPlayableTrackDuration(item, mf)) return true

  // 喜马拉雅等：专辑结果带 worksNum、无单曲时长
  const works = Number(item.worksNum || mf?.worksNum || item.count || 0)
  if (works > 0 && !hasPlayableTrackDuration(item, mf)) return true

  return false
}

export function splitAudiobookSearchResults(list = []) {
  const books = []
  const songs = []
  for (const item of list || []) {
    if (isAudiobookContainer(item)) books.push(item)
    else songs.push(item)
  }
  return { books, songs }
}
