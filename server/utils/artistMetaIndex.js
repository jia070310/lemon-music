/**
 * 收藏艺人元数据索引：专辑数 / 歌曲数来自「搜索歌手」结果（与搜索页一致），
 * 收藏时后台写入；列表页只读索引。收藏歌手详情页歌曲仍只显示本地，专辑展示全量。
 */
import { getDB } from '../db.js'
import { createLimiter, withTimeout } from './asyncLimit.js'
import { AVAILABLE_SOURCES, searchArtists, fetchArtist } from '../plugin/onlineMediaRegistry.js'
import { getStoredActiveSourceIds } from './activeSources.js'
import { getDisplaySources } from './displaySources.js'
import { isPlatformEnabled } from './enabledPlatforms.js'

/** 算法版本：5 = 直接用搜索歌手的 albumCount/songCount（如酷狗 186/3069） */
const ALGO_VERSION = 5
const INDEX_TTL_MS = 30 * 24 * 60 * 60 * 1000
const refreshLimiter = createLimiter(2)
const pending = new Set()

function normalizeName(name) {
  return String(name || '').trim()
}

function nameKey(name) {
  return normalizeName(name).toLowerCase()
}

function nameScore(query, candidate) {
  const q = String(query || '').trim().toLowerCase()
  const n = String(candidate || '').trim().toLowerCase()
  if (!q || !n) return 0
  if (q === n) return 100
  if (n.includes(q) || q.includes(n)) return 80
  return 0
}

export function ensureArtistMetaIndexTable() {
  const db = getDB()
  if (!db) return
  db.exec(`
    CREATE TABLE IF NOT EXISTS artist_meta_index (
      name_key TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      album_count INTEGER NOT NULL DEFAULT 0,
      song_count INTEGER NOT NULL DEFAULT 0,
      img TEXT NOT NULL DEFAULT '',
      source TEXT NOT NULL DEFAULT '',
      artist_id TEXT NOT NULL DEFAULT '',
      updated_at INTEGER NOT NULL DEFAULT 0,
      algo INTEGER NOT NULL DEFAULT 1
    );
  `)
  try {
    const cols = db.prepare(`PRAGMA table_info(artist_meta_index)`).all()
    if (!cols.some((c) => c.name === 'algo')) {
      db.exec(`ALTER TABLE artist_meta_index ADD COLUMN algo INTEGER NOT NULL DEFAULT 1`)
    }
  } catch { /* ignore */ }
}

function rowToMeta(row) {
  if (!row) return null
  return {
    name: String(row.name || ''),
    albumCount: Math.max(0, Number(row.album_count) || 0),
    songCount: Math.max(0, Number(row.song_count) || 0),
    img: String(row.img || ''),
    source: String(row.source || ''),
    artistId: String(row.artist_id || ''),
    updatedAt: Number(row.updated_at) || 0,
    algo: Number(row.algo) || 1,
  }
}

/** @param {string[]} names */
export function getArtistMetaFromIndex(names = []) {
  ensureArtistMetaIndexTable()
  const db = getDB()
  const out = {}
  if (!db) return out
  const uniq = []
  const seen = new Set()
  for (const raw of names || []) {
    const name = normalizeName(raw)
    const key = nameKey(name)
    if (!name || !key || seen.has(key)) continue
    seen.add(key)
    uniq.push({ name, key })
  }
  if (!uniq.length) return out
  const stmt = db.prepare('SELECT * FROM artist_meta_index WHERE name_key = ?')
  for (const { name, key } of uniq) {
    const meta = rowToMeta(stmt.get(key))
    if (meta) out[name] = meta
  }
  return out
}

export function upsertArtistMeta(meta = {}) {
  ensureArtistMetaIndexTable()
  const db = getDB()
  const name = normalizeName(meta.name)
  const key = nameKey(name)
  if (!db || !key) return null
  const albumCount = Math.max(0, Number(meta.albumCount) || 0)
  const songCount = Math.max(0, Number(meta.songCount) || 0)
  const img = String(meta.img || '').trim()
  const source = String(meta.source || '').trim()
  const artistId = String(meta.artistId || '').trim()
  const updatedAt = Number(meta.updatedAt) || Date.now()
  const algo = Number(meta.algo) || ALGO_VERSION
  db.prepare(`
    INSERT INTO artist_meta_index (
      name_key, name, album_count, song_count, img, source, artist_id, updated_at, algo
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(name_key) DO UPDATE SET
      name = excluded.name,
      album_count = CASE
        WHEN excluded.album_count > 0 THEN excluded.album_count
        ELSE artist_meta_index.album_count
      END,
      song_count = CASE
        WHEN excluded.song_count > 0 THEN excluded.song_count
        ELSE artist_meta_index.song_count
      END,
      img = CASE
        WHEN excluded.img != '' THEN excluded.img
        ELSE artist_meta_index.img
      END,
      source = CASE
        WHEN excluded.source != '' THEN excluded.source
        ELSE artist_meta_index.source
      END,
      artist_id = CASE
        WHEN excluded.artist_id != '' THEN excluded.artist_id
        ELSE artist_meta_index.artist_id
      END,
      updated_at = excluded.updated_at,
      algo = excluded.algo
  `).run(key, name, albumCount, songCount, img, source, artistId, updatedAt, algo)
  return getArtistMetaFromIndex([name])[name] || null
}

function isFresh(meta, now = Date.now()) {
  if (!meta) return false
  if (Number(meta.algo) !== ALGO_VERSION) return false
  const at = Number(meta.updatedAt) || 0
  if (!at) return false
  if (Number(meta.albumCount) > 0 || Number(meta.songCount) > 0) {
    return now - at <= INDEX_TTL_MS
  }
  return now - at < 60 * 60 * 1000
}

function listSearchSources(userId, prefer = '') {
  const order = ['kg', 'wy', 'kw', 'tx', 'mg']
  let display = {}
  try { display = getDisplaySources(userId) || {} } catch { display = {} }
  let active = []
  try { active = getStoredActiveSourceIds?.(userId) || [] } catch { active = [] }
  const activeSet = new Set((active || []).map(String))
  const candidates = order.filter((k) => {
    if (!AVAILABLE_SOURCES[k]) return false
    try {
      if (display[k]?.searchable === false) return false
      if (userId && !isPlatformEnabled(userId, k)) return false
    } catch { /* allow */ }
    return true
  })
  const ranked = []
  const preferKey = String(prefer || '').trim()
  if (preferKey && AVAILABLE_SOURCES[preferKey]) ranked.push(preferKey)
  for (const k of candidates) {
    if (activeSet.has(k) && !ranked.includes(k)) ranked.push(k)
  }
  for (const k of candidates) {
    if (!ranked.includes(k)) ranked.push(k)
  }
  return ranked.length ? ranked : ['kg', 'wy']
}

/**
 * 从「搜索歌手」取专辑数/歌曲数（与搜索页歌手卡片一致）
 */
async function lookupSearchArtistStats(userId, artistName, sourceHint = '') {
  const name = normalizeName(artistName)
  if (!name) return null
  const sources = listSearchSources(userId, sourceHint).slice(0, 3)
  let best = null

  for (const source of sources) {
    try {
      const searched = await withTimeout(
        searchArtists(name, source, 1, 5),
        10000,
        '歌手搜索超时',
      )
      const list = searched?.list || []
      let pick = null
      let score = 0
      for (const item of list) {
        const s = nameScore(name, item?.name)
        if (s > score) {
          score = s
          pick = item
        }
      }
      if (!pick?.id || score < 80) continue

      let albumCount = Number(pick.albumCount) || 0
      let songCount = Number(pick.songCount) || 0
      let img = String(pick.img || '').trim()
      let resolvedName = String(pick.name || name).trim() || name
      let artistId = String(pick.id)

      // 详情常能补全/校正 albumSize、musicSize
      try {
        const detail = await withTimeout(
          fetchArtist(source, pick.id),
          15000,
          '获取歌手超时',
        )
        const info = detail?.info || {}
        if (Number(info.albumCount) > albumCount) albumCount = Number(info.albumCount) || 0
        if (Number(info.songCount) > songCount) songCount = Number(info.songCount) || 0
        if (info.img) img = String(info.img).trim()
        if (info.name) resolvedName = String(info.name).trim() || resolvedName
        if (info.id) artistId = String(info.id)
      } catch { /* 搜索结果已可用 */ }

      if (!albumCount && !songCount && !img) continue
      const candidate = {
        name: resolvedName,
        albumCount,
        songCount,
        img,
        source,
        artistId,
        _score: score + (albumCount > 0 ? 20 : 0) + (songCount > 0 ? 10 : 0) + (img ? 5 : 0),
      }
      if (!best || candidate._score > best._score) best = candidate
      // 精确命中且专辑数已有：优先当前音源（与搜索页一致），不必再扫其它源
      if (score >= 100 && albumCount > 0) break
    } catch (e) {
      console.warn('[artistMetaIndex] search failed:', name, source, e?.message || e)
    }
  }

  if (!best) return null
  const { _score, ...rest } = best
  return rest
}

async function refreshOne(userId, artistName, seed = null) {
  const name = normalizeName(artistName)
  if (!nameKey(name)) return null
  try {
    // 收藏瞬间可带上搜索页已有数字，先入库再后台校正
    if (seed && (Number(seed.albumCount) > 0 || Number(seed.songCount) > 0)) {
      upsertArtistMeta({
        name: seed.name || name,
        albumCount: Number(seed.albumCount) || 0,
        songCount: Number(seed.songCount) || 0,
        img: seed.img || '',
        source: seed.source || '',
        artistId: seed.artistId || '',
        updatedAt: Date.now(),
        algo: ALGO_VERSION,
      })
    }

    const stats = await lookupSearchArtistStats(userId, name, seed?.source || '')
    if (!stats) {
      if (seed && (Number(seed.albumCount) > 0 || Number(seed.songCount) > 0)) {
        return getArtistMetaFromIndex([name])[name] || null
      }
      return upsertArtistMeta({
        name,
        albumCount: 0,
        songCount: 0,
        img: '',
        source: '',
        artistId: '',
        updatedAt: Date.now(),
        algo: ALGO_VERSION,
      })
    }

    return upsertArtistMeta({
      ...stats,
      updatedAt: Date.now(),
      algo: ALGO_VERSION,
    })
  } catch (e) {
    console.warn('[artistMetaIndex] refresh failed:', name, e?.message || e)
    return null
  }
}

/**
 * @param {string} userId
 * @param {string[]} names
 * @param {{ force?: boolean, seedByName?: Record<string, object> }} [opts]
 */
export function enqueueArtistMetaIndex(userId, names = [], opts = {}) {
  const force = !!opts.force
  const seedByName = opts.seedByName || {}
  const now = Date.now()
  const existing = force ? {} : getArtistMetaFromIndex(names)
  for (const raw of names || []) {
    const name = normalizeName(raw)
    const key = nameKey(name)
    if (!key) continue
    if (!force && isFresh(existing[name], now)) continue
    if (pending.has(key)) continue
    pending.add(key)
    const seed = seedByName[name] || seedByName[key] || null
    void refreshLimiter(async () => {
      try {
        await refreshOne(userId, name, seed)
      } finally {
        pending.delete(key)
      }
    })
  }
}

export function enqueueFavoriteArtistsMeta(userId, favoriteArtists = []) {
  const names = []
  const seedByName = {}
  for (const a of favoriteArtists || []) {
    const name = normalizeName(a?.name)
    if (!name) continue
    names.push(name)
    seedByName[name] = {
      name,
      albumCount: Number(a?.albumCount) || 0,
      songCount: Number(a?.songCount || a?.trackCount) || 0,
      img: a?.cover || a?.img || a?.picUrl || '',
      source: a?.source || '',
      artistId: a?.artistId || '',
    }
  }
  if (!names.length) return
  enqueueArtistMetaIndex(userId, names, { seedByName })
}
