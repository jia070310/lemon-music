import { getAppVersion } from './version.js'

export const SUBSONIC_API_VERSION = '1.16.1'
export const SUBSONIC_SERVER_TYPE = 'Lemon Music'
export const SUBSONIC_OPEN_EXTENSIONS = [
  { name: 'formPost', versions: [1] },
  { name: 'transcodeOffset', versions: [1] },
  // OpenSubsonic：apiKey 鉴权 + tokenInfo
  { name: 'apiKeyAuthentication', versions: [1] },
  // OpenSubsonic：getTranscodeDecision / getTranscodeStream
  { name: 'transcoding', versions: [1] },
  // OpenSubsonic：findSonicPath / getSonicSimilarTracks（元数据近似分，无声学指纹）
  { name: 'sonicSimilarity', versions: [1] },
  // OpenSubsonic：getTopSongs 支持 artist id
  { name: 'topSongsByArtistId', versions: [1] },
  // 结构化歌词：箭头等客户端用 getLyricsBySongId 读内嵌/.lrc，不会改原文件
  { name: 'songLyrics', versions: [1] },
  // 官方播客扩展：按单集 id 取元数据（见 OpenSubsonic getPodcastEpisode）
  { name: 'getPodcastEpisode', versions: [1] },
  // 柠檬情绪地图：getMoodMap / getMoodSongs
  { name: 'moodMap', versions: [1] },
  // 柠檬公共电台目录：getPublicRadioStations / searchPublicRadio
  { name: 'radioBrowser', versions: [1] },
  // 柠檬网络歌单：searchOnlinePlaylists / getOnlinePlaylist（本地歌单仍用标准 getPlaylists）
  { name: 'onlinePlaylists', versions: [1] },
  // 柠檬网络 MV：searchOnlineMvs / getOnlineMv；标准 getVideos / getVideoInfo / stream?id=om-… 同步可用（依赖 community.mv）
  { name: 'onlineMv', versions: [1] },
  // 柠檬媒体助手：getLyricsByMeta / getCoverByMeta / getArtistAvatarByName / getArtistInfoByName
  { name: 'mediaByMeta', versions: [1] },
  // 柠檬曲目列表：getNewestSongs / getRecentSongs（专辑级仍用 getAlbumList2）
  { name: 'songLists', versions: [1] },
  // 柠檬播放历史：getRecentArtists（歌曲见 songLists；专辑见标准 getAlbumList2?type=recent）
  { name: 'playHistory', versions: [1] },
  // 柠檬听歌排行：getMostPlayedSongs / getMostPlayedAlbums / getMostPlayedArtists
  { name: 'playRank', versions: [1] },
  // 柠檬每日推荐：getDailyMix（仅本地库，与 Web 口味同源思路）
  { name: 'dailyMix', versions: [1] },
  // OpenSubsonic：playback timeline（reportPlayback → getNowPlaying）
  { name: 'playbackReport', versions: [1] },
  // OpenSubsonic：按索引的播放队列
  { name: 'indexBasedQueue', versions: [1] },
]

function escapeXml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function attrsToXml(attrs = {}) {
  return Object.entries(attrs)
    .filter(([, v]) => v !== undefined && v !== null)
    .map(([k, v]) => {
      // boolean 在 XML 属性里写成 true/false
      const raw = typeof v === 'boolean' ? (v ? 'true' : 'false') : v
      return `${k}="${escapeXml(raw)}"`
    })
    .join(' ')
}

function valueToXml(key, value, indent = 1) {
  const pad = '  '.repeat(indent)
  if (value == null) return ''
  if (Array.isArray(value)) {
    return value.map((item) => valueToXml(key, item, indent)).join('')
  }
  if (typeof value === 'object') {
    const { children, _attrs, value: textContent, ...rest } = value
    // 有 value 文本字段时（如 lyrics line），作元素正文，其余作属性
    const attrEntries = Object.entries(rest).filter(([, v]) => v == null || typeof v !== 'object')
    const attrs = {
      ...(_attrs || {}),
      ...Object.fromEntries(
        textContent != null && typeof textContent !== 'object'
          ? attrEntries
          : Object.entries(rest).filter(([, v]) => v == null || typeof v !== 'object'),
      ),
    }
    const childEntries = Object.entries(rest).filter(([, v]) => v != null && typeof v === 'object')
    if (children && typeof children === 'object') {
      for (const [ck, cv] of Object.entries(children)) childEntries.push([ck, cv])
    }
    const attrStr = attrsToXml(attrs)
    if (textContent != null && typeof textContent !== 'object' && !childEntries.length) {
      return `${pad}<${key}${attrStr ? ` ${attrStr}` : ''}>${escapeXml(textContent)}</${key}>\n`
    }
    if (!childEntries.length) {
      return `${pad}<${key}${attrStr ? ` ${attrStr}` : ''} />\n`
    }
    let out = `${pad}<${key}${attrStr ? ` ${attrStr}` : ''}>\n`
    for (const [ck, cv] of childEntries) out += valueToXml(ck, cv, indent + 1)
    out += `${pad}</${key}>\n`
    return out
  }
  return `${pad}<${key}>${escapeXml(value)}</${key}>\n`
}

export function buildSubsonicJson(status, body = {}, { version = SUBSONIC_API_VERSION } = {}) {
  return {
    'subsonic-response': {
      status,
      version,
      type: SUBSONIC_SERVER_TYPE,
      serverVersion: getAppVersion(),
      openSubsonic: true,
      ...body,
    },
  }
}

export function buildSubsonicXml(status, body = {}, { version = SUBSONIC_API_VERSION } = {}) {
  const rootAttrs = attrsToXml({
    xmlns: 'http://subsonic.org/restapi',
    status,
    version,
    type: SUBSONIC_SERVER_TYPE,
    serverVersion: getAppVersion(),
    openSubsonic: 'true',
  })
  let xml = `<?xml version="1.0" encoding="UTF-8"?>\n<subsonic-response ${rootAttrs}>\n`
  for (const [k, v] of Object.entries(body || {})) {
    xml += valueToXml(k, v, 1)
  }
  xml += '</subsonic-response>'
  return xml
}

export function sendSubsonicOk(res, req, body = {}) {
  const format = String(req.subsonicFormat || req.query?.f || 'xml').toLowerCase()
  const payload = buildSubsonicJson('ok', body)
  if (format === 'json') {
    return res.type('application/json; charset=utf-8').json(payload)
  }
  if (format === 'jsonp') {
    const cb = String(req.query?.callback || 'callback').replace(/[^\w.$]/g, '')
    return res.type('application/javascript; charset=utf-8')
      .send(`${cb}(${JSON.stringify(payload)});`)
  }
  return res.type('application/xml; charset=utf-8').send(buildSubsonicXml('ok', body))
}

export function sendSubsonicError(res, req, code, message) {
  const format = String(req.subsonicFormat || req.query?.f || 'xml').toLowerCase()
  const body = { error: { code, message } }
  // JSON 里 error 是对象；XML 用属性
  if (format === 'json') {
    return res.status(200).type('application/json; charset=utf-8')
      .json(buildSubsonicJson('failed', body))
  }
  if (format === 'jsonp') {
    const cb = String(req.query?.callback || 'callback').replace(/[^\w.$]/g, '')
    return res.status(200).type('application/javascript; charset=utf-8')
      .send(`${cb}(${JSON.stringify(buildSubsonicJson('failed', body))});`)
  }
  const xmlBody = {
    error: { _attrs: { code, message } },
  }
  return res.status(200).type('application/xml; charset=utf-8')
    .send(buildSubsonicXml('failed', xmlBody))
}

/**
 * 二进制接口（getAvatar / getCoverArt / stream / download）失败时：
 * OpenSubsonic 约定返回 XML，且 Content-Type 须以 text/xml 开头（忽略 f=json）。
 */
export function sendSubsonicBinaryError(res, _req, code, message) {
  const xmlBody = {
    error: { _attrs: { code, message } },
  }
  return res.status(200).type('text/xml; charset=utf-8')
    .send(buildSubsonicXml('failed', xmlBody))
}
