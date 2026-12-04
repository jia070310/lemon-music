/**
 * OpenSubsonic 补齐：播放队列 / Now Playing / 分享 / 聊天 / Jukebox / 用户角色扩展
 */
import { randomBytes } from 'crypto'
import { getDB } from '../db.js'
import { getUserSettings, setUserSettings } from './userSettings.js'
import { getSongDetail, getAlbumDetail, listMusicFolders } from './subsonicCatalog.js'
import {
  getPodcastEpisodeChild,
  isPodcastEpisodeId,
} from './subsonicPodcast.js'
import {
  findOnlineSnapshot,
  isOnlineTrackId,
  parseOnlineTrackId,
  toChildOnlineSong,
} from './subsonicOnline.js'
import { avatarUpdatedAtMs } from './userAvatar.js'

const PLAY_QUEUE_KEY = 'subsonic.playQueue'
const SHARES_KEY = 'subsonic.shares'
const ROLES_KEY = 'subsonic.roles'
const CHAT_SETTINGS_KEY = 'subsonic.chatMessages'
const NOW_PLAYING_TTL_MS = 60 * 60 * 1000
const CHAT_TTL_MS = 6 * 60 * 60 * 1000

/** @type {Map<string, object>} userId -> nowPlaying entry meta */
const nowPlayingByUser = new Map()

/** @type {Map<string, object>} userId -> jukebox state */
const jukeboxByUser = new Map()

function readJsonSetting(userId, key, fallback) {
  try {
    const raw = getUserSettings(userId)[key]
    if (!raw) return fallback
    return JSON.parse(raw)
  } catch {
    return fallback
  }
}

function writeJsonSetting(userId, key, value) {
  setUserSettings(userId, { [key]: JSON.stringify(value) })
}

function readGlobalJson(key, fallback) {
  const db = getDB()
  if (!db) return fallback
  try {
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key)
    if (!row?.value) return fallback
    return JSON.parse(row.value)
  } catch {
    return fallback
  }
}

function writeGlobalJson(key, value) {
  const db = getDB()
  if (!db) return
  db.prepare(`
    INSERT INTO settings (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `).run(key, JSON.stringify(value))
}

export function paramList(params, key) {
  const v = params?.[key]
  if (v == null || v === '') return []
  if (Array.isArray(v)) {
    return v.flatMap((x) => String(x || '').split(',')).map((s) => s.trim()).filter(Boolean)
  }
  return String(v).split(',').map((s) => s.trim()).filter(Boolean)
}

export function parseBoolParam(v, defaultValue = false) {
  if (v == null || v === '') return defaultValue
  const s = String(v).trim().toLowerCase()
  if (['1', 'true', 'yes', 'on'].includes(s)) return true
  if (['0', 'false', 'no', 'off'].includes(s)) return false
  return defaultValue
}

export function defaultSubsonicRoles(isAdmin = false) {
  return {
    adminRole: Boolean(isAdmin),
    settingsRole: true,
    streamRole: true,
    jukeboxRole: true,
    downloadRole: true,
    uploadRole: false,
    playlistRole: true,
    coverArtRole: true,
    commentRole: true,
    podcastRole: true,
    shareRole: true,
    videoConversionRole: false,
  }
}

export function getSubsonicRoles(user) {
  const stored = readJsonSetting(user.id, ROLES_KEY, null)
  const base = defaultSubsonicRoles(user.role === 'admin')
  if (!stored || typeof stored !== 'object') return base
  return { ...base, ...stored, adminRole: user.role === 'admin' }
}

export function setSubsonicRoles(userId, roles = {}) {
  const next = { ...defaultSubsonicRoles(false), ...roles }
  delete next.adminRole
  writeJsonSetting(userId, ROLES_KEY, next)
  return next
}

export function buildSubsonicUserPayload(user) {
  const roles = getSubsonicRoles(user)
  const avatarVersion = avatarUpdatedAtMs(user) || 0
  return {
    username: user.username,
    email: user.email || '',
    ...roles,
    scrobblingEnabled: true,
    avatarVersion,
    folder: listMusicFolders(user.id).map((f) => f.id),
  }
}

export function resolveChildById(userId, id) {
  const tid = String(id || '').trim()
  if (!tid) return null
  if (isPodcastEpisodeId(tid)) return getPodcastEpisodeChild(userId, tid) || null
  if (isOnlineTrackId(tid)) {
    const key = parseOnlineTrackId(tid)
    if (!key) return null
    const snap = findOnlineSnapshot(userId, key)
    return toChildOnlineSong(snap || { key }, key)
  }
  return getSongDetail(userId, tid) || null
}

export function resolveShareEntries(userId, ids = []) {
  const out = []
  const seen = new Set()
  for (const raw of ids) {
    const id = String(raw || '').trim()
    if (!id || seen.has(id)) continue
    seen.add(id)
    const song = resolveChildById(userId, id)
    if (song) {
      out.push(song)
      continue
    }
    const album = getAlbumDetail(userId, id)
    if (album?.song?.length) {
      for (const s of album.song) {
        if (s?.id && !seen.has(s.id)) {
          seen.add(s.id)
          out.push(s)
        }
      }
      continue
    }
  }
  return out
}

/* ---------- Play queue ---------- */

export function getPlayQueueState(userId) {
  const raw = readJsonSetting(userId, PLAY_QUEUE_KEY, null)
  if (!raw || typeof raw !== 'object') {
    return {
      ids: [],
      current: '',
      currentIndex: -1,
      position: 0,
      changed: '',
      changedBy: '',
    }
  }
  return {
    ids: Array.isArray(raw.ids) ? raw.ids.map(String) : [],
    current: String(raw.current || ''),
    currentIndex: Number.isFinite(Number(raw.currentIndex)) ? Number(raw.currentIndex) : -1,
    position: Math.max(0, Number(raw.position) || 0),
    changed: String(raw.changed || ''),
    changedBy: String(raw.changedBy || ''),
  }
}

export function savePlayQueueState(userId, {
  ids,
  current,
  currentIndex,
  position,
  changedBy,
} = {}) {
  const list = Array.isArray(ids) ? ids.map(String).filter(Boolean) : []
  let idx = Number.isFinite(Number(currentIndex)) ? Number(currentIndex) : -1
  let cur = String(current || '')
  if (list.length === 0) {
    idx = -1
    cur = ''
  } else if (cur) {
    const found = list.indexOf(cur)
    idx = found >= 0 ? found : Math.min(Math.max(idx, 0), list.length - 1)
    if (found < 0 && idx >= 0) cur = list[idx]
  } else if (idx >= 0 && idx < list.length) {
    cur = list[idx]
  } else {
    idx = 0
    cur = list[0]
  }
  const state = {
    ids: list,
    current: cur,
    currentIndex: list.length ? idx : -1,
    position: Math.max(0, Number(position) || 0),
    changed: new Date().toISOString(),
    changedBy: String(changedBy || ''),
  }
  writeJsonSetting(userId, PLAY_QUEUE_KEY, state)
  return state
}

export function clearPlayQueueState(userId, changedBy = '') {
  return savePlayQueueState(userId, {
    ids: [],
    current: '',
    currentIndex: -1,
    position: 0,
    changedBy,
  })
}

export function playQueueToResponse(userId, username, { byIndex = false } = {}) {
  const state = getPlayQueueState(userId)
  const entry = state.ids.map((id) => resolveChildById(userId, id)).filter(Boolean)
  if (byIndex) {
    return {
      playQueueByIndex: {
        currentIndex: state.currentIndex,
        position: state.position,
        username,
        changed: state.changed || undefined,
        changedBy: state.changedBy || undefined,
        entry,
      },
    }
  }
  return {
    playQueue: {
      current: state.current || undefined,
      position: state.position,
      username,
      changed: state.changed || undefined,
      changedBy: state.changedBy || undefined,
      entry,
    },
  }
}

/* ---------- Now playing ---------- */

export function touchNowPlaying(user, child, {
  client = '',
  playerId = 0,
  minutesAgo = 0,
  state = 'playing',
  positionMs = 0,
  playbackRate = 1,
} = {}) {
  if (!user?.id || !child?.id) return
  nowPlayingByUser.set(user.id, {
    ...child,
    username: user.username,
    minutesAgo: Math.max(0, Number(minutesAgo) || 0),
    playerId: Number(playerId) || 0,
    playerName: String(client || ''),
    state: String(state || 'playing'),
    positionMs: Math.max(0, Number(positionMs) || 0),
    playbackRate: Number(playbackRate) || 1,
    _updatedAt: Date.now(),
  })
}

export function reportNowPlaying(user, {
  id,
  state,
  positionMs,
  playbackRate,
  client,
  playerId,
} = {}) {
  if (!user?.id) return
  const prev = nowPlayingByUser.get(user.id)
  const child = id ? resolveChildById(user.id, id) : null
  const base = child || prev
  if (!base?.id) return
  touchNowPlaying(user, base, {
    client: client || prev?.playerName || '',
    playerId: playerId ?? prev?.playerId ?? 0,
    state: state || prev?.state || 'playing',
    positionMs: positionMs != null ? positionMs : (prev?.positionMs || 0),
    playbackRate: playbackRate != null ? playbackRate : (prev?.playbackRate || 1),
  })
}

export function listNowPlayingEntries() {
  const now = Date.now()
  const out = []
  for (const [userId, entry] of nowPlayingByUser.entries()) {
    const age = now - (entry._updatedAt || 0)
    if (age > NOW_PLAYING_TTL_MS) {
      nowPlayingByUser.delete(userId)
      continue
    }
    const { _updatedAt, ...rest } = entry
    out.push({
      ...rest,
      minutesAgo: Math.max(0, Math.floor(age / 60000)),
    })
  }
  return out
}

/* ---------- Shares ---------- */

function allSharesRaw() {
  return readGlobalJson(SHARES_KEY, [])
}

function writeAllShares(list) {
  writeGlobalJson(SHARES_KEY, Array.isArray(list) ? list : [])
}

function sharePublicUrl(req, share) {
  const env = String(process.env.LEMON_PUBLIC_URL || '').replace(/\/+$/, '')
  let base = env
  if (!base && req) {
    const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim()
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost').split(',')[0].trim()
    base = `${proto}://${host}`
  }
  if (!base) base = 'http://localhost'
  return `${base}/share/${share.id}?secret=${encodeURIComponent(share.secret)}`
}

function toShareResponse(req, share, userIdForEntries) {
  const expired = share.expires && Number(share.expires) > 0 && Date.now() > Number(share.expires)
  const entry = expired
    ? []
    : resolveShareEntries(userIdForEntries || share.userId, share.entryIds || [])
  const out = {
    id: String(share.id),
    url: sharePublicUrl(req, share),
    description: share.description || '',
    username: share.username || '',
    created: share.created || new Date(0).toISOString(),
    visitCount: Number(share.visitCount) || 0,
    entry,
  }
  if (share.expires) out.expires = new Date(Number(share.expires)).toISOString()
  if (share.lastVisited) out.lastVisited = new Date(Number(share.lastVisited)).toISOString()
  return out
}

export function listSharesForUser(req, user) {
  const roles = getSubsonicRoles(user)
  const all = allSharesRaw()
  const mine = roles.adminRole
    ? all
    : all.filter((s) => s.userId === user.id)
  return mine.map((s) => toShareResponse(req, s, s.userId))
}

export function createShareForUser(req, user, { ids, description, expires } = {}) {
  const entryIds = [...new Set((ids || []).map(String).filter(Boolean))]
  if (!entryIds.length) return null
  const share = {
    id: String(Date.now()) + randomBytes(2).toString('hex'),
    secret: randomBytes(9).toString('base64url'),
    userId: user.id,
    username: user.username,
    description: String(description || ''),
    expires: expires != null && Number(expires) > 0 ? Number(expires) : 0,
    created: new Date().toISOString(),
    visitCount: 0,
    lastVisited: 0,
    entryIds,
  }
  const all = allSharesRaw()
  all.unshift(share)
  writeAllShares(all.slice(0, 500))
  return toShareResponse(req, share, user.id)
}

export function updateShareForUser(user, { id, description, expires } = {}) {
  const all = allSharesRaw()
  const idx = all.findIndex((s) => String(s.id) === String(id))
  if (idx < 0) return false
  const share = all[idx]
  const roles = getSubsonicRoles(user)
  if (share.userId !== user.id && !roles.adminRole) return false
  if (description !== undefined) share.description = String(description || '')
  if (expires !== undefined) {
    share.expires = expires === '' || expires == null ? 0 : Number(expires) || 0
  }
  all[idx] = share
  writeAllShares(all)
  return true
}

export function deleteShareForUser(user, id) {
  const all = allSharesRaw()
  const roles = getSubsonicRoles(user)
  const next = all.filter((s) => {
    if (String(s.id) !== String(id)) return true
    if (s.userId === user.id || roles.adminRole) return false
    return true
  })
  if (next.length === all.length) return false
  writeAllShares(next)
  return true
}

export function getShareByIdSecret(id, secret) {
  const share = allSharesRaw().find((s) => String(s.id) === String(id))
  if (!share) return null
  if (String(share.secret || '') !== String(secret || '')) return null
  if (share.expires && Number(share.expires) > 0 && Date.now() > Number(share.expires)) return null
  return share
}

export function bumpShareVisit(id) {
  const all = allSharesRaw()
  const idx = all.findIndex((s) => String(s.id) === String(id))
  if (idx < 0) return
  all[idx].visitCount = (Number(all[idx].visitCount) || 0) + 1
  all[idx].lastVisited = Date.now()
  writeAllShares(all)
}

/* ---------- Chat ---------- */

export function listChatMessages(since = 0) {
  const now = Date.now()
  const list = (readGlobalJson(CHAT_SETTINGS_KEY, []) || [])
    .filter((m) => {
      const t = Number(m.time) || 0
      if (now - t > CHAT_TTL_MS) return false
      if (since && t <= Number(since)) return false
      return true
    })
    .slice(-200)
  return list.map((m) => ({
    username: m.username,
    time: Number(m.time) || 0,
    message: m.message || '',
  }))
}

export function addChatMessage(username, message) {
  const text = String(message || '').trim()
  if (!text) return null
  const list = (readGlobalJson(CHAT_SETTINGS_KEY, []) || []).filter((m) => {
    return Date.now() - (Number(m.time) || 0) <= CHAT_TTL_MS
  })
  const row = {
    username: String(username || 'user'),
    time: Date.now(),
    message: text.slice(0, 500),
  }
  list.push(row)
  writeGlobalJson(CHAT_SETTINGS_KEY, list.slice(-200))
  return row
}

/* ---------- Jukebox (无服务端扬声器，仅状态机) ---------- */

function emptyJukebox() {
  return {
    currentIndex: -1,
    playing: false,
    gain: 0.5,
    position: 0,
    ids: [],
    _startedAt: 0,
    _positionAtStart: 0,
  }
}

function getJukebox(userId) {
  if (!jukeboxByUser.has(userId)) jukeboxByUser.set(userId, emptyJukebox())
  return jukeboxByUser.get(userId)
}

function jukeboxPosition(state) {
  if (!state.playing) return Math.max(0, Number(state.position) || 0)
  const elapsed = Math.floor((Date.now() - (state._startedAt || Date.now())) / 1000)
  return Math.max(0, (Number(state._positionAtStart) || 0) + elapsed)
}

function jukeboxStatusPayload(state) {
  return {
    currentIndex: Number(state.currentIndex) || 0,
    playing: Boolean(state.playing),
    gain: Number(state.gain) || 0.5,
    position: jukeboxPosition(state),
  }
}

export function jukeboxControl(userId, {
  action,
  index,
  offset,
  ids,
  gain,
} = {}) {
  const state = getJukebox(userId)
  const act = String(action || '').trim()
  const idList = Array.isArray(ids) ? ids.map(String).filter(Boolean) : []

  const freezePos = () => {
    state.position = jukeboxPosition(state)
    state.playing = false
    state._startedAt = 0
    state._positionAtStart = state.position
  }

  switch (act) {
    case 'get':
      break
    case 'status':
      break
    case 'start':
      state.playing = true
      state._startedAt = Date.now()
      state._positionAtStart = Number(state.position) || 0
      if (state.currentIndex < 0 && state.ids.length) state.currentIndex = 0
      break
    case 'stop':
      freezePos()
      break
    case 'skip': {
      const i = index != null ? Number(index) : state.currentIndex
      if (Number.isFinite(i) && i >= 0 && i < state.ids.length) state.currentIndex = i
      state.position = Math.max(0, Number(offset) || 0)
      state.playing = true
      state._startedAt = Date.now()
      state._positionAtStart = state.position
      break
    }
    case 'add':
      state.ids.push(...idList)
      if (state.currentIndex < 0 && state.ids.length) state.currentIndex = 0
      break
    case 'clear':
      Object.assign(state, emptyJukebox())
      break
    case 'remove': {
      const i = Number(index)
      if (Number.isFinite(i) && i >= 0 && i < state.ids.length) {
        state.ids.splice(i, 1)
        if (state.currentIndex >= state.ids.length) state.currentIndex = state.ids.length - 1
        if (!state.ids.length) Object.assign(state, emptyJukebox())
      }
      break
    }
    case 'shuffle': {
      for (let i = state.ids.length - 1; i > 0; i -= 1) {
        const j = Math.floor(Math.random() * (i + 1));
        [state.ids[i], state.ids[j]] = [state.ids[j], state.ids[i]]
      }
      break
    }
    case 'set':
      state.ids = [...idList]
      state.currentIndex = state.ids.length ? Math.max(0, state.currentIndex) : -1
      if (state.currentIndex >= state.ids.length) state.currentIndex = 0
      break
    case 'setGain':
      state.gain = Math.min(1, Math.max(0, Number(gain) || 0))
      break
    default:
      return { error: `Unknown jukebox action: ${act}` }
  }

  jukeboxByUser.set(userId, state)
  const status = jukeboxStatusPayload(state)
  if (act === 'get') {
    const entry = state.ids.map((id) => resolveChildById(userId, id)).filter(Boolean)
    return {
      jukeboxPlaylist: {
        ...status,
        entry,
      },
    }
  }
  return { jukeboxStatus: status }
}
