import path from 'path'
import { splitArtists } from './artistTag.js'
import { isPlaceholderName } from './filenameParse.js'
import { getPinyinInitial } from '../../shared/pinyinInitial.js'

export function sanitizePathSegment(name) {
  const cleaned = String(name || '').replace(/[\\/:*?"<>|]/g, '_').trim()
  if (!cleaned || cleaned === '.' || cleaned === '..') return ''
  return cleaned
}

const VARIOUS_ARTISTS_DIR = '群星 (Various Artists)'

function parseTaskMeta(task = {}) {
  let meta = task.meta
  if (typeof meta === 'string') {
    try { meta = JSON.parse(meta || '{}') } catch { meta = {} }
  }
  return meta && typeof meta === 'object' ? meta : {}
}

/** 真实可用的目录名：去掉空串与「未知专辑」等占位 */
function usablePathSegment(raw) {
  const text = String(raw || '').trim()
  if (!text || isPlaceholderName(text)) return ''
  return sanitizePathSegment(text)
}

export function resolveDownloadGroupMode(settings = {}) {
  const mode = String(settings['download.savePathGroupBy'] || '').trim()
  if (
    mode === 'artist'
    || mode === 'album'
    || mode === 'artist-album'
    || mode === 'initial-artist'
    || mode === 'initial-artist-album'
  ) {
    return mode
  }
  if (settings['download.isSavePathGroupByListName'] === 'true') return 'album'
  return 'none'
}

function resolveGroupMode(settings = {}) {
  return resolveDownloadGroupMode(settings)
}

/** 多歌手归档到群星；单歌手取唯一署名（占位歌手视为无） */
function pickArtistSegment(task = {}) {
  const artists = splitArtists(task.singer || task.albumArtist || '')
  if (artists.length >= 2) return VARIOUS_ARTISTS_DIR
  const one = String(artists[0] || '').trim()
  if (!one || isPlaceholderName(one)) return ''
  return one
}

/** 专辑分组名：任务列优先，其次 meta；未知/空不建文件夹 */
function pickAlbumSegment(task = {}) {
  const meta = parseTaskMeta(task)
  return usablePathSegment(task.album || meta.album || '')
}

function pickGroupSegment(mode, task = {}) {
  if (mode === 'album') return pickAlbumSegment(task)
  if (mode === 'artist') return pickArtistSegment(task)
  return ''
}

function namesEqual(a, b) {
  return String(a || '').localeCompare(String(b || ''), undefined, { sensitivity: 'accent' }) === 0
}

/**
 * 把分组段接到 savePath 上；若末尾已是这些段（含同名套娃），先剥掉再只拼一层。
 * 例：download/专辑/专辑 + [专辑] → download/专辑
 *     download/周杰伦 + [周杰伦, 七里香] → download/周杰伦/七里香
 *     download/Z/周杰伦 + [Z, 周杰伦, 七里香] → download/Z/周杰伦/七里香
 *
 * @param {string} savePath
 * @param {string[]} [segments]
 * @param {{ minPrefixMatch?: number, stripRepeatFirst?: boolean, exactFirstSegment?: boolean }} [options]
 */
export function joinDownloadGroupSegments(savePath, segments = [], options = {}) {
  const segs = (Array.isArray(segments) ? segments : [])
    .map((s) => sanitizePathSegment(s))
    .filter(Boolean)
  if (!segs.length) return savePath

  const minPrefixMatch = Math.max(1, Math.min(segs.length, Number(options?.minPrefixMatch) || 1))
  const stripRepeatFirst = options?.stripRepeatFirst !== false
  const exactFirstSegment = options?.exactFirstSegment === true

  const segmentMatches = (actual, expected, segIdx) => {
    if (segIdx === 0 && exactFirstSegment) return String(actual || '') === String(expected || '')
    return namesEqual(actual, expected)
  }

  let root = path.resolve(savePath || '.')

  const collectTail = (dirPath) => {
    const out = []
    let cur = dirPath
    for (let i = 0; i < 64; i++) {
      const parent = path.dirname(cur)
      const base = path.basename(cur)
      if (!base || parent === cur) break
      out.unshift(base)
      cur = parent
    }
    return out
  }

  const tail = collectTail(root)

  // 末尾已匹配「分组路径前缀」的最长长度（满足 minPrefixMatch，避免单字首字母误剥普通父目录）
  let matchedPrefix = 0
  const max = Math.min(tail.length, segs.length)
  for (let n = max; n >= minPrefixMatch; n--) {
    let ok = true
    for (let i = 0; i < n; i++) {
      if (!segmentMatches(tail[tail.length - n + i], segs[i], i)) {
        ok = false
        break
      }
    }
    if (ok) {
      matchedPrefix = n
      break
    }
  }

  for (let i = 0; i < matchedPrefix; i++) {
    const parent = path.dirname(root)
    if (parent === root) break
    root = parent
  }

  // 若末尾连续套娃了完整的分组段（如 /Z/周杰伦/Z/周杰伦），继续剥离完整重复前缀
  if (matchedPrefix >= minPrefixMatch) {
    for (let guard = 0; guard < 16; guard++) {
      const curTail = collectTail(root)
      if (curTail.length < matchedPrefix) break
      let repeated = true
      for (let i = 0; i < matchedPrefix; i++) {
        if (!segmentMatches(curTail[curTail.length - matchedPrefix + i], segs[i], i)) {
          repeated = false
          break
        }
      }
      if (!repeated) break
      for (let i = 0; i < matchedPrefix; i++) {
        const parent = path.dirname(root)
        if (parent === root) break
        root = parent
      }
    }
  }

  // 单段或首段同名套娃：仅在允许剥首段时继续剥到不再是 segs[0]
  if (stripRepeatFirst) {
    while (segmentMatches(path.basename(root), segs[0], 0)) {
      const parent = path.dirname(root)
      if (parent === root) break
      root = parent
    }
  }

  const baseRoot = path.resolve(root)
  const joined = path.resolve(baseRoot, ...segs)
  const rootPrefix = baseRoot.endsWith(path.sep) ? baseRoot : `${baseRoot}${path.sep}`
  if (joined !== baseRoot && !joined.startsWith(rootPrefix)) {
    return path.resolve(savePath || '.')
  }
  return joined
}

/** 从任务或 meta 取出歌单文件夹名（循序/批量下载可选） */
function pickListName(task = {}) {
  if (task.listName) return task.listName
  const meta = parseTaskMeta(task)
  if (meta.listName) return meta.listName
  return ''
}

/** 根据设置解析下载保存目录（可在根目录下按首字母/歌手/专辑分子文件夹；可选歌单文件夹前缀） */
export function resolveDownloadGroupDir(savePath, settings, task) {
  const listName = usablePathSegment(pickListName(task))
  let base = savePath
  if (listName) {
    base = joinDownloadGroupSegments(savePath, [listName])
  }

  const mode = resolveGroupMode(settings)

  if (mode === 'initial-artist') {
    const artist = usablePathSegment(pickArtistSegment(task))
    if (!artist) return base
    const initial = getPinyinInitial(artist)
    return joinDownloadGroupSegments(base, [initial, artist], {
      minPrefixMatch: 2,
      stripRepeatFirst: false,
      exactFirstSegment: true,
    })
  }

  if (mode === 'initial-artist-album') {
    const artist = usablePathSegment(pickArtistSegment(task))
    const album = pickAlbumSegment(task)
    if (artist) {
      const initial = getPinyinInitial(artist)
      const segs = album ? [initial, artist, album] : [initial, artist]
      return joinDownloadGroupSegments(base, segs, {
        minPrefixMatch: 2,
        stripRepeatFirst: false,
        exactFirstSegment: true,
      })
    }
    if (album) return joinDownloadGroupSegments(base, [album])
    return base
  }

  if (mode === 'artist-album') {
    const artist = usablePathSegment(pickArtistSegment(task))
    const album = pickAlbumSegment(task)
    // 有专辑无歌手：仍按专辑落一层，避免再落到「未知专辑」
    if (artist && album) return joinDownloadGroupSegments(base, [artist, album])
    if (artist) return joinDownloadGroupSegments(base, [artist])
    if (album) return joinDownloadGroupSegments(base, [album])
    return base
  }

  const segment = usablePathSegment(pickGroupSegment(mode, task))
  if (!segment) return base
  return joinDownloadGroupSegments(base, [segment])
}
