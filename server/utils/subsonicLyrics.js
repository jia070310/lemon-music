import { readMeta } from '../meta.js'
import { hasLrcTimestamps, normalizeLyricText } from './lyric.js'
import { getTrackById, queryCachedTracks } from './libraryCache.js'
import { userMusicDirs } from './subsonicCatalog.js'

const LRC_LINE_RE = /^((?:\[\d{1,2}:\d{2}(?:\.\d{1,3})?\])+)\s*(.*)$/

function parseLrcTimeToMs(label) {
  const m = String(label || '').trim().match(/^(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?$/)
  if (!m) return 0
  const mm = Number(m[1]) || 0
  const ss = Number(m[2]) || 0
  let frac = m[3] || '0'
  if (frac.length === 1) frac = `${frac}00`
  else if (frac.length === 2) frac = `${frac}0`
  const ms = Number(frac.slice(0, 3)) || 0
  return ((mm * 60) + ss) * 1000 + ms
}

/** LRC / 纯文本 → OpenSubsonic structuredLyrics.line */
export function lyricTextToLines(text) {
  const raw = normalizeLyricText(text)
  if (!raw) return { synced: false, lines: [] }
  const rows = raw.split('\n').map((l) => l.trim()).filter(Boolean)
  const synced = hasLrcTimestamps(raw)
  if (!synced) {
    return {
      synced: false,
      lines: rows.map((value) => ({ value })),
    }
  }
  const lines = []
  for (const row of rows) {
    const m = row.match(LRC_LINE_RE)
    if (!m) continue
    const stamps = m[1].match(/\d{1,2}:\d{2}(?:\.\d{1,3})?/g) || []
    const value = String(m[2] || '').trim()
    if (!value) continue
    for (const stamp of stamps) {
      lines.push({ start: parseLrcTimeToMs(stamp), value })
    }
  }
  lines.sort((a, b) => a.start - b.start)
  return { synced: lines.length > 0, lines: lines.length ? lines : rows.map((value) => ({ value })) }
}

export async function readTrackLyricText(filePath) {
  if (!filePath) return ''
  try {
    const meta = await readMeta(filePath)
    return normalizeLyricText(meta?.lyric || '')
  } catch {
    return ''
  }
}

export async function lyricsForTrack(track) {
  const text = await readTrackLyricText(track?.filePath)
  if (!text) return null
  const { synced, lines } = lyricTextToLines(text)
  return {
    displayArtist: track.artist || track.albumArtist || '',
    displayTitle: track.title || '',
    lang: 'xxx',
    offset: 0,
    synced,
    line: lines,
  }
}

/** getLyrics：按 artist+title 找库内曲目并读内嵌/.lrc */
export async function findLyricsByArtistTitle(userId, artist, title) {
  const dirs = userMusicDirs(userId)
  const qTitle = String(title || '').trim()
  const qArtist = String(artist || '').trim()
  if (!qTitle && !qArtist) return null

  const seen = new Set()
  const candidates = []
  const pushAll = (items) => {
    for (const t of items || []) {
      const key = t.filePath || t.trackId
      if (!key || seen.has(key)) continue
      seen.add(key)
      candidates.push(t)
    }
  }
  // 多策略检索，避免「歌手+歌名」拼接搜不到
  if (qTitle) {
    pushAll(queryCachedTracks({ dirs, page: 1, limit: 40, maxLimit: 50, q: qTitle, sort: 'title' }).items)
  }
  if (qArtist && qTitle) {
    pushAll(queryCachedTracks({
      dirs, page: 1, limit: 40, maxLimit: 50, q: qTitle, artist: qArtist, sort: 'title',
    }).items)
  }
  if (qArtist) {
    pushAll(queryCachedTracks({ dirs, page: 1, limit: 20, maxLimit: 50, q: qArtist, sort: 'title' }).items)
  }

  const titleLower = qTitle.toLowerCase()
  const artistLower = qArtist.toLowerCase()
  candidates.sort((a, b) => {
    const score = (t) => {
      let s = 0
      const tt = String(t.title || '').toLowerCase()
      const aa = String(t.artist || '').toLowerCase()
      if (titleLower && tt === titleLower) s += 8
      else if (titleLower && tt.includes(titleLower)) s += 3
      if (artistLower && (aa === artistLower || aa.includes(artistLower))) s += 4
      if (t.hasLyrics) s += 1
      return s
    }
    return score(b) - score(a)
  })

  for (const track of candidates.slice(0, 12)) {
    const text = await readTrackLyricText(track.filePath)
    if (text) {
      return {
        artist: track.artist || qArtist,
        title: track.title || qTitle,
        value: text,
      }
    }
  }
  return {
    artist: qArtist,
    title: qTitle,
    value: '',
  }
}

export async function lyricsListForSongId(userId, songId) {
  const dirs = userMusicDirs(userId)
  const track = getTrackById(songId, dirs)
  if (!track) return null
  const structured = await lyricsForTrack(track)
  return {
    track,
    structuredLyrics: structured ? [structured] : [],
  }
}
