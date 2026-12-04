import { getDB } from '../db.js'
import { ensureLibraryCacheTable, buildDirSqlFilter } from './libraryCache.js'
import {
  MOOD_CATEGORIES,
  MOOD_TAGS,
  classifyMoodPoint,
  isMoodCategoryId,
  isMoodTagId,
  matchMoodTag,
  pointMatchesMoodFilter,
} from './moodTaxonomy.js'

function moodBaseWhere(dirs) {
  const filter = buildDirSqlFilter(dirs)
  if (dirs && !filter) return null
  const whereExtra = filter ? ` AND (${filter.where})` : ''
  const params = filter ? [...filter.params] : []
  return {
    where: `mood_status = 'ok'
      AND mood_valence IS NOT NULL
      AND mood_arousal IS NOT NULL${whereExtra}`,
    params,
  }
}

/**
 * 分类 + 标签（含歌曲数），供 Subsonic getMoodMap
 */
export function queryMoodCatalog({ dirs = null } = {}) {
  ensureLibraryCacheTable()
  const db = getDB()
  if (!db) {
    return {
      analyzedCount: 0,
      categories: MOOD_CATEGORIES.map((c) => ({ ...c, songCount: 0 })),
      tags: [],
    }
  }
  const base = moodBaseWhere(dirs)
  if (!base) {
    return {
      analyzedCount: 0,
      categories: MOOD_CATEGORIES.map((c) => ({ ...c, songCount: 0 })),
      tags: [],
    }
  }

  const analyzedCount = db.prepare(`SELECT COUNT(*) AS c FROM library_index WHERE ${base.where}`)
    .get(...base.params)?.c || 0

  const rows = db.prepare(`
    SELECT mood_valence AS x, mood_arousal AS y
    FROM library_index
    WHERE ${base.where}
  `).all(...base.params)

  const catCounts = Object.fromEntries(MOOD_CATEGORIES.map((c) => [c.id, 0]))
  const tagCounts = Object.fromEntries(MOOD_TAGS.map((t) => [t.id, 0]))
  for (const r of rows) {
    const x = Number(r.x)
    const y = Number(r.y)
    const cat = classifyMoodPoint(x, y)
    catCounts[cat] = (catCounts[cat] || 0) + 1
    for (const t of MOOD_TAGS) {
      if (matchMoodTag(t.id, x, y)) tagCounts[t.id] = (tagCounts[t.id] || 0) + 1
    }
  }

  const categories = MOOD_CATEGORIES.map((c) => ({
    id: c.id,
    name: c.name,
    songCount: catCounts[c.id] || 0,
  }))

  // 标签：主分类也作为可点标签返回（与 Web 总览一致），再加通勤/回忆
  const tags = [
    ...categories.map((c) => ({ id: c.id, name: c.name, songCount: c.songCount })),
    ...MOOD_TAGS.map((t) => ({
      id: t.id,
      name: t.name,
      songCount: tagCounts[t.id] || 0,
    })),
  ].filter((t) => t.songCount > 0)

  return { analyzedCount, categories, tags }
}

/**
 * 按分类或标签分页取曲（返回 library 轨对象，供 toChildSong）
 */
export function queryMoodSongsPage({
  category = '',
  tag = '',
  offset = 0,
  size = 50,
  dirs = null,
} = {}) {
  ensureLibraryCacheTable()
  const cat = String(category || '').trim()
  const tg = String(tag || '').trim()
  if (!cat && !tg) {
    const err = new Error('Required parameter is missing: category or tag')
    err.code = 10
    throw err
  }
  if (cat && !isMoodCategoryId(cat)) {
    const err = new Error(`Unknown mood category: ${cat}`)
    err.code = 70
    throw err
  }
  if (tg && !isMoodTagId(tg) && !isMoodCategoryId(tg)) {
    const err = new Error(`Unknown mood tag: ${tg}`)
    err.code = 70
    throw err
  }

  const db = getDB()
  const off = Math.max(0, Math.min(1_000_000, Number(offset) || 0))
  const lim = Math.max(1, Math.min(500, Number(size) || 50))
  if (!db) return { items: [], total: 0, offset: off, size: lim, category: cat, tag: tg }

  const base = moodBaseWhere(dirs)
  if (!base) return { items: [], total: 0, offset: off, size: lim, category: cat, tag: tg }

  const rows = db.prepare(`
    SELECT file_path, title, artist, album, album_artist, year, genre, duration, format,
           mood_valence, mood_arousal, mood_bpm, has_picture, has_lyrics, mtime, size, track_id, track_no,
           CAST(json_extract(meta_json, '$.sampleRate') AS INTEGER) AS sample_rate,
           CAST(json_extract(meta_json, '$.bitsPerSample') AS INTEGER) AS bits_per_sample
    FROM library_index
    WHERE ${base.where}
    ORDER BY title COLLATE NOCASE ASC, file_path ASC
  `).all(...base.params)

  const matched = []
  for (const r of rows) {
    const x = Number(r.mood_valence)
    const y = Number(r.mood_arousal)
    if (!pointMatchesMoodFilter({ category: cat, tag: tg }, x, y)) continue
    matched.push(r)
  }

  const total = matched.length
  const slice = matched.slice(off, off + lim)
  const items = slice.map((r) => ({
    trackId: String(r.track_id || '').trim() || undefined,
    track_id: String(r.track_id || '').trim() || undefined,
    filePath: r.file_path,
    title: r.title || '',
    artist: r.artist || '',
    albumArtist: r.album_artist || '',
    album: r.album || '',
    year: r.year || '',
    genre: r.genre || '',
    duration: r.duration || 0,
    format: r.format || '',
    track: r.track_no || '',
    hasPicture: Boolean(r.has_picture),
    hasLyrics: Boolean(r.has_lyrics),
    mtime: r.mtime,
    size: r.size,
    sampleRate: Number(r.sample_rate) || 0,
    bitsPerSample: Number(r.bits_per_sample) || 0,
    moodValence: Number(r.mood_valence),
    moodArousal: Number(r.mood_arousal),
    moodBpm: Number(r.mood_bpm) || 0,
  }))

  return {
    items,
    total,
    offset: off,
    size: lim,
    category: cat,
    tag: tg,
  }
}
