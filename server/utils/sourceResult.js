/** 从音源脚本 musicUrl 返回值中解析可播放/下载链接 */
export function extractMusicUrl(data) {
  if (data == null || data === '') return ''

  if (typeof data === 'string') {
    const trimmed = data.trim()
    if (/^https?:\/\//i.test(trimmed) || trimmed.startsWith('/api/play/')) return trimmed
    return ''
  }

  if (typeof data !== 'object') return ''

  const direct = [data.url, data.musicUrl, data.link, data.playUrl, data.src]
    .find((v) => typeof v === 'string' && v.trim())
  if (direct) return direct.trim()

  if (data.data != null) return extractMusicUrl(data.data)
  if (data.body != null) return extractMusicUrl(data.body)

  return ''
}

/**
 * 部分付费音源在密钥失效 / 客户端被拒时仍返回 200，但链接是固定占位 mp3（无法真正播放）。
 * @see ikun v3 → cdn-img.gitcode.com/...mp3?response-content-type=audio/mpeg
 */
export function isPlaceholderMusicUrl(url = '') {
  const u = String(url || '').trim()
  if (!u) return false
  if (/cdn-img\.gitcode\.com\/.+\.mp3/i.test(u)) return true
  if (/response-content-type=audio\/mpeg/i.test(u) && /gitcode\.com/i.test(u)) return true
  return false
}

export function assertMusicUrl(data) {
  const url = extractMusicUrl(data)
  if (!url) throw new Error('未获取到URL')
  if (isPlaceholderMusicUrl(url)) {
    throw new Error('音源返回了无效占位链接（密钥可能失效、额度用尽，或该源拒绝当前客户端）。请在设置中检查音源密钥，或换其它音源重试')
  }
  return url
}
