/**
 * 箭头音乐深链：
 * - 新增平台：type=add-platform
 * - 自定义媒体源：type=lyric | album-cover | artist-avatar | artist-info
 * 参数值须 URL 编码。
 */

function enc(value) {
  return encodeURIComponent(String(value ?? '').trim())
}

function trimHost(url) {
  return String(url || '').trim().replace(/\/+$/, '')
}

/**
 * @param {{
 *   platform?: string,
 *   url?: string,
 *   auth?: 'api-key' | 'password',
 *   apiKey?: string,
 *   username?: string,
 *   password?: string,
 *   remark?: string,
 * }} opts
 */
export function buildAmcfyAddPlatformDeepLink(opts = {}) {
  const platform = String(opts.platform || 'subsonic').trim() || 'subsonic'
  const url = String(opts.url || '').trim()
  const auth = opts.auth === 'password' ? 'password' : 'api-key'
  const remark = String(opts.remark || '柠檬音乐').trim() || '柠檬音乐'
  const parts = [
    'type=add-platform',
    `platform=${enc(platform)}`,
    `auth=${enc(auth)}`,
    `remark=${enc(remark)}`,
  ]
  if (url) parts.push(`url=${enc(url)}`)
  if (auth === 'api-key') {
    const apiKey = String(opts.apiKey || '').trim()
    if (apiKey) parts.push(`apiKey=${enc(apiKey)}`)
  } else {
    const username = String(opts.username || '').trim()
    const password = String(opts.password || '').trim()
    if (username) parts.push(`username=${enc(username)}`)
    if (password) parts.push(`password=${enc(password)}`)
  }
  return `amcfy://app/api?${parts.join('&')}`
}

/**
 * 箭头自定义媒体源深链（歌词 / 封面 / 头像 / 简介）
 * @param {{ type: string, url: string, title?: string, headers?: string }} opts
 */
export function buildAmcfyCustomApiDeepLink(opts = {}) {
  const type = String(opts.type || '').trim()
  const url = String(opts.url || '').trim()
  if (!type || !url) return ''
  const parts = [`type=${enc(type)}`, `url=${enc(url)}`]
  const title = String(opts.title || '').trim()
  const headers = String(opts.headers || '').trim()
  if (title) parts.push(`title=${enc(title)}`)
  if (headers) parts.push(`headers=${enc(headers)}`)
  return `amcfy://app/api?${parts.join('&')}`
}

/**
 * 柠檬 → 箭头：四类 mediaByMeta 助手服务地址 + 深链
 * @param {{ serverUrl: string, apiKey?: string, username?: string, password?: string }} opts
 * @returns {{ lyric: string, cover: string, avatar: string, info: string, labels: Record<string,string> }}
 */
export function buildLemonAmcfyMediaDeepLinks(opts = {}) {
  const host = trimHost(opts.serverUrl)
  const apiKey = String(opts.apiKey || '').trim()
  const username = String(opts.username || '').trim()
  const password = String(opts.password || '').trim()

  let headers = ''
  const authQuery = []
  if (apiKey) {
    headers = `Authorization: Bearer ${apiKey}`
  } else if (username && password) {
    // 无 API Key 时把 u/p 放进服务地址查询参数
    authQuery.push(`u=${encodeURIComponent(username)}`, `p=${encodeURIComponent(password)}`)
  }

  const q = (...extra) => {
    const parts = [...extra, 'c=amcfy', 'v=1.16.1', ...authQuery]
    return parts.join('&')
  }

  const services = {
    lyric: {
      type: 'lyric',
      title: '柠檬歌词',
      url: `${host}/rest/getLyricsByMeta.view?${q('artist={artist}', 'title={title}')}`,
    },
    cover: {
      type: 'album-cover',
      title: '柠檬封面',
      url: `${host}/rest/getCoverByMeta.view?${q('title={title}', 'artist={artist}', 'album={album}', 'size=500')}`,
    },
    avatar: {
      type: 'artist-avatar',
      title: '柠檬艺人头像',
      url: `${host}/rest/getArtistAvatarByName.view?${q('artist={artist}', 'size=500')}`,
    },
    info: {
      type: 'artist-info',
      title: '柠檬艺人简介',
      url: `${host}/rest/getArtistInfoByName.view?${q('artist={artist}')}`,
    },
  }

  const out = { lyric: '', cover: '', avatar: '', info: '', labels: {} }
  for (const [key, item] of Object.entries(services)) {
    out.labels[key] = item.title
    out[key] = buildAmcfyCustomApiDeepLink({
      type: item.type,
      url: item.url,
      title: item.title,
      headers,
    })
  }
  return out
}
