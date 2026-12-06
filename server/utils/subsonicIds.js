import { createHash } from 'crypto'

export function trackIdOf(track) {
  return String(track?.trackId || track?.track_id || '').trim()
}

export function artistIdOf(name) {
  return `ar-${encodeURIComponent(String(name || '未知艺术家'))}`
}

export function parseArtistId(id) {
  const raw = String(id || '')
  if (!raw.startsWith('ar-')) return ''
  try {
    return decodeURIComponent(raw.slice(3))
  } catch {
    return raw.slice(3)
  }
}

export function albumIdOf(artist, album) {
  const a = String(artist || '未知艺术家')
  const b = String(album || '未知专辑')
  return `al-${encodeURIComponent(a)}|${encodeURIComponent(b)}`
}

export function parseAlbumId(id) {
  const raw = String(id || '')
  if (!raw.startsWith('al-')) return null
  const body = raw.slice(3)
  const idx = body.indexOf('|')
  if (idx < 0) return null
  try {
    return {
      artist: decodeURIComponent(body.slice(0, idx)),
      album: decodeURIComponent(body.slice(idx + 1)),
    }
  } catch {
    return {
      artist: body.slice(0, idx),
      album: body.slice(idx + 1),
    }
  }
}

export function folderIdOf(index) {
  return `fo-${Number(index) || 0}`
}

export function parseFolderId(id) {
  const raw = String(id || '')
  if (!raw.startsWith('fo-')) return -1
  const n = Number.parseInt(raw.slice(3), 10)
  return Number.isFinite(n) ? n : -1
}

export function playlistIdOf(id) {
  return `pl-${String(id || '').trim()}`
}

export function parsePlaylistId(id) {
  const raw = String(id || '')
  if (!raw.startsWith('pl-')) return String(id || '')
  return raw.slice(3)
}

/** 网络曲 Subsonic id：ol- + base64url(trackKey)，如 wy:123 → ol-... */
export function onlineTrackIdOf(key) {
  const k = String(key || '').trim()
  if (!k || k.startsWith('local:')) return ''
  return `ol-${Buffer.from(k, 'utf8').toString('base64url')}`
}

export function parseOnlineTrackId(id) {
  const raw = String(id || '')
  if (!raw.startsWith('ol-')) return ''
  try {
    return Buffer.from(raw.slice(3), 'base64url').toString('utf8')
  } catch {
    return ''
  }
}

/** 网络专辑：oa- + base64url(source:albumId) */
export function onlineAlbumIdOf(source, albumId) {
  const s = String(source || '').trim()
  const a = String(albumId || '').trim()
  if (!s || !a) return ''
  return `oa-${Buffer.from(`${s}:${a}`, 'utf8').toString('base64url')}`
}

export function parseOnlineAlbumId(id) {
  const raw = String(id || '')
  if (!raw.startsWith('oa-')) return null
  try {
    const body = Buffer.from(raw.slice(3), 'base64url').toString('utf8')
    const idx = body.indexOf(':')
    if (idx <= 0) return null
    const source = body.slice(0, idx).trim()
    const albumId = body.slice(idx + 1).trim()
    if (!source || !albumId) return null
    return { source, albumId, key: `${source}:${albumId}` }
  } catch {
    return null
  }
}

export function isOnlineAlbumId(id) {
  return String(id || '').startsWith('oa-')
}

/** 网络歌单：op- + base64url(source:playlistId) */
export function onlinePlaylistIdOf(source, playlistId) {
  const s = String(source || '').trim()
  const p = String(playlistId || '').trim()
  if (!s || !p) return ''
  return `op-${Buffer.from(`${s}:${p}`, 'utf8').toString('base64url')}`
}

export function parseOnlinePlaylistId(id) {
  const raw = String(id || '')
  if (!raw.startsWith('op-')) return null
  try {
    const body = Buffer.from(raw.slice(3), 'base64url').toString('utf8')
    const idx = body.indexOf(':')
    if (idx <= 0) return null
    const source = body.slice(0, idx).trim()
    const playlistId = body.slice(idx + 1).trim()
    if (!source || !playlistId) return null
    return { source, playlistId, key: `${source}:${playlistId}` }
  } catch {
    return null
  }
}

export function isOnlinePlaylistId(id) {
  return String(id || '').startsWith('op-')
}

/** Web 收藏 id：net:source:platformId */
export function parseNetFavoriteId(id) {
  const matched = /^net:([^:]+):(.+)$/.exec(String(id || '').trim())
  if (!matched) return null
  const source = matched[1].trim()
  const platformId = matched[2].trim()
  if (!source || !platformId) return null
  return { source, platformId, key: `${source}:${platformId}` }
}

/**
 * 把柠檬 Web / Subsonic 收藏条目解析为网络专辑（oa-）
 * Web 侧常用 net:source:albumId，并带 source + albumId 字段
 */
export function resolveFavoriteNetworkAlbum(fav) {
  if (!fav || typeof fav !== 'object') return null
  const id = String(fav.id || '').trim()
  if (isOnlineAlbumId(id)) {
    const parsed = parseOnlineAlbumId(id)
    return parsed ? { ...parsed, subsonicId: id } : null
  }
  const source = String(fav.source || '').trim()
  const albumId = String(fav.albumId || fav.rawAlbumId || '').trim()
  if (source && albumId && source !== 'local') {
    const subsonicId = onlineAlbumIdOf(source, albumId)
    return subsonicId
      ? { source, albumId, key: `${source}:${albumId}`, subsonicId }
      : null
  }
  const net = parseNetFavoriteId(id)
  if (net && net.source !== 'local') {
    const subsonicId = onlineAlbumIdOf(net.source, net.platformId)
    return subsonicId
      ? { source: net.source, albumId: net.platformId, key: net.key, subsonicId }
      : null
  }
  return null
}

/**
 * 网络歌手收藏：优先用名字生成 oar-（Subsonic 艺人按名浏览）
 * Web 侧常用 net:source:artistId
 */
export function resolveFavoriteNetworkArtist(fav) {
  if (!fav || typeof fav !== 'object') return null
  const id = String(fav.id || '').trim()
  const name = String(fav.name || '').trim()
  if (isOnlineArtistId(id)) {
    const parsedName = parseOnlineArtistId(id) || name
    if (!parsedName) return null
    return {
      name: parsedName,
      subsonicId: onlineArtistIdOf(parsedName),
      source: String(fav.source || '').trim(),
      artistId: String(fav.artistId || '').trim(),
    }
  }
  const source = String(fav.source || '').trim()
  const artistId = String(fav.artistId || '').trim()
  const net = parseNetFavoriteId(id)
  const isNetwork = (source && source !== 'local' && (artistId || name))
    || (net && net.source !== 'local')
  if (!isNetwork) return null
  const displayName = name || (net ? net.platformId : '') || artistId
  if (!displayName) return null
  return {
    name: displayName,
    subsonicId: onlineArtistIdOf(displayName),
    source: source || net?.source || '',
    artistId: artistId || net?.platformId || '',
  }
}

export function favoriteCoverUrl(fav) {
  if (!fav || typeof fav !== 'object') return ''
  return String(fav.cover || fav.img || fav.picUrl || fav.avatar || '').trim()
}

/** 网络艺人：oar- + base64url(name) */
export function onlineArtistIdOf(name) {
  const n = String(name || '').trim() || '未知艺术家'
  return `oar-${Buffer.from(n, 'utf8').toString('base64url')}`
}

export function parseOnlineArtistId(id) {
  const raw = String(id || '')
  if (!raw.startsWith('oar-')) return ''
  try {
    return Buffer.from(raw.slice(4), 'base64url').toString('utf8')
  } catch {
    return ''
  }
}

export function isOnlineArtistId(id) {
  return String(id || '').startsWith('oar-')
}

/** 网络 MV：om- + base64url(platform:mvId)，供标准 getVideos / stream 与柠檬扩展 onlineMv */
export function onlineMvIdOf(platform, mvId) {
  const p = String(platform || '').trim().toLowerCase()
  const id = String(mvId || '').trim()
  if (!p || p === 'all' || !id) return ''
  return `om-${Buffer.from(`${p}:${id}`, 'utf8').toString('base64url')}`
}

export function parseOnlineMvId(id) {
  const raw = String(id || '')
  if (!raw.startsWith('om-')) return null
  try {
    const body = Buffer.from(raw.slice(3), 'base64url').toString('utf8')
    const idx = body.indexOf(':')
    if (idx <= 0) return null
    const platform = body.slice(0, idx).trim().toLowerCase()
    const mvId = body.slice(idx + 1).trim()
    if (!platform || platform === 'all' || !mvId) return null
    return { platform, mvId, key: `${platform}:${mvId}` }
  } catch {
    return null
  }
}

export function isOnlineMvId(id) {
  return String(id || '').startsWith('om-')
}

/** 从任意艺人 id / 名称解析可读艺人名（ar- / oar- / 裸 encodeURIComponent） */
export function parseAnyArtistName(idOrName) {
  const raw = String(idOrName || '').trim()
  if (!raw) return ''
  if (isOnlineArtistId(raw)) return parseOnlineArtistId(raw) || ''
  if (raw.startsWith('ar-')) return parseArtistId(raw) || ''
  if (raw.startsWith('net:')) return ''
  try {
    const decoded = decodeURIComponent(raw)
    if (decoded && decoded !== raw) return decoded
  } catch { /* ignore */ }
  return raw
}

/**
 * 同一艺人在 Web / Subsonic 下可能的全部 id 键，用于收藏去重与 unstar
 * @param {object|string} favOrId
 */
function sanitizeArtistDisplayName(name, id = '') {
  const raw = String(name || '').trim()
  if (raw && !raw.startsWith('oar-') && !raw.startsWith('ar-') && !raw.startsWith('net:')) {
    return raw
  }
  return parseAnyArtistName(id) || parseAnyArtistName(raw) || ''
}

export function artistFavoriteIdentityKeys(favOrId) {
  const keys = new Set()
  if (favOrId && typeof favOrId === 'object') {
    const id = String(favOrId.id || '').trim()
    const name = sanitizeArtistDisplayName(favOrId.name, id)
    if (id) keys.add(id)
    if (name) {
      keys.add(artistIdOf(name))
      keys.add(onlineArtistIdOf(name))
      keys.add(encodeURIComponent(name))
    }
    const net = parseNetFavoriteId(id)
    if (net) keys.add(`net:${net.source}:${net.platformId}`)
    const source = String(favOrId.source || '').trim()
    const artistId = String(favOrId.artistId || '').trim()
    if (source && artistId && source !== 'local') {
      keys.add(`net:${source}:${artistId}`)
    }
    return [...keys].filter(Boolean)
  }
  const id = String(favOrId || '').trim()
  if (!id) return []
  keys.add(id)
  const name = sanitizeArtistDisplayName('', id)
  if (name) {
    keys.add(artistIdOf(name))
    keys.add(onlineArtistIdOf(name))
    keys.add(encodeURIComponent(name))
  }
  return [...keys].filter(Boolean)
}

export function artistFavoritesOverlap(a, b) {
  const left = new Set(artistFavoriteIdentityKeys(a))
  if (!left.size) return false
  return artistFavoriteIdentityKeys(b).some((k) => left.has(k))
}

/** 播客频道：pc- + feedId */
export function podcastChannelIdOf(feedId) {
  const id = String(feedId || '').trim()
  if (!id) return ''
  return id.startsWith('pc-') ? id : `pc-${id}`
}

export function parsePodcastChannelId(id) {
  const raw = String(id || '')
  if (!raw.startsWith('pc-')) return ''
  return raw.slice(3)
}

export function isPodcastChannelId(id) {
  return String(id || '').startsWith('pc-')
}

/** 播客单集：pe- + episodeId */
export function podcastEpisodeIdOf(episodeId) {
  const id = String(episodeId || '').trim()
  if (!id) return ''
  return id.startsWith('pe-') ? id : `pe-${id}`
}

export function parsePodcastEpisodeId(id) {
  const raw = String(id || '')
  if (!raw.startsWith('pe-')) return ''
  return raw.slice(3)
}

export function isPodcastEpisodeId(id) {
  return String(id || '').startsWith('pe-')
}

/** 网络电台：ir- + stationId（与 OpenSubsonic coverArt 惯例一致） */
export function internetRadioIdOf(stationId) {
  const id = String(stationId || '').trim()
  if (!id) return ''
  return id.startsWith('ir-') ? id : `ir-${id}`
}

export function parseInternetRadioId(id) {
  const raw = String(id || '')
  if (!raw.startsWith('ir-')) return ''
  return raw.slice(3)
}

export function isInternetRadioId(id) {
  return String(id || '').startsWith('ir-')
}

/** Radio Browser 公共台：rb- + stationuuid */
export function publicRadioIdOf(stationuuid) {
  const id = String(stationuuid || '').trim()
  if (!id) return ''
  return id.startsWith('rb-') ? id : `rb-${id}`
}

export function parsePublicRadioId(id) {
  const raw = String(id || '')
  if (!raw.startsWith('rb-')) return ''
  return raw.slice(3)
}

export function isPublicRadioId(id) {
  return String(id || '').startsWith('rb-')
}

/** 稳定短哈希，用于无 UUID 场景 */
export function shortHash(text) {
  return createHash('sha1').update(String(text || '')).digest('hex').slice(0, 16)
}
