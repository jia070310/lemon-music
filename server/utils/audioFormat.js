import fs from 'fs'

/** 需要真实无损容器的音质（禁止用 MP3/M4A 冒充 FLAC）
 * 注意：atmos / atmos_plus 实际为杜比 AAC/M4A，不算此类。
 */
export function isLosslessQuality(quality) {
  const q = String(quality || '').toLowerCase()
  if (q.includes('atmos')) return false
  return q.includes('flac')
    || q.includes('hires')
    || q.includes('master')
}

/** 杜比全景声等以 M4A/AAC 封装的音质 */
export function isM4aQuality(quality) {
  const q = String(quality || '').toLowerCase()
  return q.includes('atmos') || q === 'm4a' || q === 'aac' || q.includes('dolby')
}

/** 浏览器 <audio> 通常无法直出的 ISO BMFF 编码 / 品牌 */
const M4A_UNPLAYABLE_CODECS = new Set([
  'alac', // Apple Lossless
  'ec-3', // Dolby Digital Plus（Atmos 常用）
  'ac-3', // Dolby Digital
  'mlpa', // TrueHD
  'dtsc', 'dtsh', 'dtse', 'dtsl', // DTS 族
])
const M4A_UNPLAYABLE_BRANDS = new Set(['dby1', 'db4h', 'db4a'])
const M4A_CONTAINER_ATOMS = new Set([
  'moov', 'trak', 'mdia', 'minf', 'stbl', 'stsd', 'mp4a', 'enca', 'wave',
])

function readAscii4(buf, offset) {
  if (offset + 4 > buf.length) return ''
  return buf.toString('ascii', offset, offset + 4)
}

/** 解析 ftyp 品牌，避免封面二进制误伤 */
function readFtypBrands(buf) {
  if (buf.length < 16 || readAscii4(buf, 4) !== 'ftyp') return []
  const size = buf.readUInt32BE(0)
  if (size < 16) return []
  const end = Math.min(size, buf.length)
  const brands = [readAscii4(buf, 8)]
  for (let i = 16; i + 4 <= end; i += 4) {
    brands.push(readAscii4(buf, i))
  }
  return brands.filter(Boolean)
}

/**
 * 浅解析 ISO BMFF：只认「size + type」原子，不扫封面 JPEG 里的偶然四字节。
 * moov 被截断时仍进入容器，避免大封面把 alac 挤出首包探测窗口。
 */
function findUnplayableM4aCodec(buf) {
  const brands = readFtypBrands(buf)
  for (const b of brands) {
    if (M4A_UNPLAYABLE_BRANDS.has(b) || M4A_UNPLAYABLE_CODECS.has(b)) return b
  }

  const stack = [{ start: 0, end: buf.length, depth: 0 }]
  while (stack.length) {
    const { start, end, depth } = stack.pop()
    if (depth > 12) continue
    let i = start
    while (i + 8 <= end) {
      let size = buf.readUInt32BE(i)
      const type = readAscii4(buf, i + 4)
      let header = 8
      if (size === 1) {
        if (i + 16 > end) break
        const high = buf.readUInt32BE(i + 8)
        const low = buf.readUInt32BE(i + 12)
        size = high > 0 ? (end - i) : low
        header = 16
      } else if (size === 0) {
        size = end - i
      }
      if (size < header) break

      const truncated = i + size > end
      const boxEnd = truncated ? end : i + size

      if (M4A_UNPLAYABLE_CODECS.has(type)) return type

      if (M4A_CONTAINER_ATOMS.has(type)) {
        let child = i + header
        // stsd: version/flags(4) + entry_count(4)
        if (type === 'stsd') child = Math.min(i + header + 8, boxEnd)
        // mp4a/enca 样本描述：跳过固定头再看子原子（可能挂 wave/alac）
        if (type === 'mp4a' || type === 'enca') child = Math.min(i + header + 28, boxEnd)
        if (child < boxEnd) stack.push({ start: child, end: boxEnd, depth: depth + 1 })
      }

      // mdat 无编码信息；截断盒也无法再跳到下一兄弟
      if (type === 'mdat' || truncated) break
      i += size
    }
  }
  return ''
}

function readFileSlice(filePath, offset, length) {
  const buf = Buffer.alloc(length)
  const fd = fs.openSync(filePath, 'r')
  try {
    const n = fs.readSync(fd, buf, 0, length, offset)
    return n === length ? buf : buf.subarray(0, n)
  } finally {
    fs.closeSync(fd)
  }
}

/** 按 ftyp 后的 moov 声明大小读全（含大内嵌封面），上限 2MB */
function readM4aProbeBuffer(filePath, fileSize) {
  const headLen = Math.min(fileSize, 64 * 1024)
  const head = readFileSlice(filePath, 0, headLen)
  let offset = 0
  let sawMdatBeforeMoov = false
  while (offset + 8 <= head.length) {
    let boxSize = head.readUInt32BE(offset)
    const type = readAscii4(head, offset + 4)
    let header = 8
    if (boxSize === 1) {
      if (offset + 16 > head.length) break
      const high = head.readUInt32BE(offset + 8)
      const low = head.readUInt32BE(offset + 12)
      boxSize = high > 0 ? (fileSize - offset) : low
      header = 16
    } else if (boxSize === 0) {
      boxSize = fileSize - offset
    }
    if (boxSize < header) break

    if (type === 'moov') {
      const want = Math.min(boxSize, 2 * 1024 * 1024, fileSize - offset)
      if (want <= head.length - offset) return head.subarray(offset, offset + want)
      return readFileSlice(filePath, offset, want)
    }
    if (type === 'mdat') {
      sawMdatBeforeMoov = true
      break
    }
    if (offset + boxSize > head.length) break
    offset += boxSize
  }

  // moov 在文件尾：扫最后 1MB
  if (sawMdatBeforeMoov && fileSize > headLen) {
    const tailLen = Math.min(fileSize, 1024 * 1024)
    const tail = readFileSlice(filePath, fileSize - tailLen, tailLen)
    const needle = Buffer.from('moov')
    let idx = 0
    while (idx >= 0) {
      idx = tail.indexOf(needle, idx)
      if (idx < 0) break
      if (idx >= 4) {
        const size = tail.readUInt32BE(idx - 4)
        if (size >= 8 && size <= 2 * 1024 * 1024) {
          return tail.subarray(idx - 4)
        }
      }
      idx += 1
    }
    return Buffer.concat([head, tail])
  }

  // 回退：扩大首包到 2MB（覆盖「moov 很大 + 封面」）
  const fallbackLen = Math.min(fileSize, 2 * 1024 * 1024)
  if (fallbackLen > head.length) return readFileSlice(filePath, 0, fallbackLen)
  return head
}

/**
 * M4A/MP4 是否含浏览器难直出的编码（需 ffmpeg 转 AAC）。
 * 浅解析 box，不跑 ffprobe；避免内嵌封面导致误判。
 */
export function m4aNeedsBrowserTranscode(filePath) {
  const p = String(filePath || '')
  if (!p) return false
  const lower = p.toLowerCase()
  if (!(/\.(m4a|mp4|m4b)$/i.test(lower))) return false
  let size = 0
  try {
    size = fs.statSync(p).size || 0
  } catch {
    return false
  }
  if (size < 16) return false
  try {
    const buf = readM4aProbeBuffer(p, size)
    return Boolean(findUnplayableM4aCodec(buf))
  } catch {
    return false
  }
}

export function createFakeLosslessError(detail = '') {
  const hint = detail ? `（${String(detail).slice(0, 120)}）` : ''
  const err = new Error(`音源返回了假无损文件${hint}，已拒绝保存`)
  err.code = 'FAKE_LOSSLESS'
  return err
}

/**
 * 读取文件头判断容器类型（不解析完整元数据）
 * @returns {'flac'|'mp3'|'ogg'|'wav'|'m4a'|'unknown'}
 */
export function detectAudioContainer(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return 'unknown'
  const buf = Buffer.alloc(256)
  let n = 0
  try {
    const fd = fs.openSync(filePath, 'r')
    try {
      n = fs.readSync(fd, buf, 0, buf.length, 0)
    } finally {
      fs.closeSync(fd)
    }
  } catch {
    return 'unknown'
  }
  if (n < 4) return 'unknown'

  return detectAudioContainerFromBuffer(buf.subarray(0, n))
}

/**
 * 从缓冲区识别容器。部分音源会在 FLAC 前塞 ID3，需跳过后再认 fLaC。
 * @returns {'flac'|'mp3'|'ogg'|'wav'|'m4a'|'ape'|'unknown'}
 */
export function detectAudioContainerFromBuffer(buf) {
  if (!buf || buf.length < 4) return 'unknown'

  let offset = 0
  // ID3v2：跳过标签再判（否则带标签的真 FLAC 会被误判成 MP3）
  if (buf.slice(0, 3).toString('ascii') === 'ID3' && buf.length >= 10) {
    const size = ((buf[6] & 0x7f) << 21)
      | ((buf[7] & 0x7f) << 14)
      | ((buf[8] & 0x7f) << 7)
      | (buf[9] & 0x7f)
    const next = 10 + size
    if (next > 0 && next < buf.length) offset = next
  }

  const slice = (start, len) => buf.slice(offset + start, offset + start + len)
  const head = slice(0, 4)
  if (head.length < 4) {
    // 只有 ID3、后面读不到：按 mp3 处理
    if (offset > 0) return 'mp3'
    return 'unknown'
  }

  if (head.toString('ascii') === 'fLaC') return 'flac'
  if (head.toString('ascii') === 'OggS') return 'ogg'
  if (head.toString('ascii') === 'RIFF' && buf.length >= offset + 12 && slice(8, 4).toString('ascii') === 'WAVE') {
    return 'wav'
  }
  if (head.toString('ascii') === 'MAC ') return 'ape'
  if (slice(0, 3).toString('ascii') === 'ID3') return 'mp3'
  // MPEG frame sync
  if (buf[offset] === 0xff && (buf[offset + 1] & 0xe0) === 0xe0) return 'mp3'
  // ISO BMFF (m4a/mp4): ....ftyp
  if (buf.length >= offset + 8 && slice(4, 4).toString('ascii') === 'ftyp') return 'm4a'
  return 'unknown'
}

/**
 * 无损音质落盘后校验：必须是真实 FLAC（或明显的无损容器）。
 * QQ 等音源偶发返回「假 flac」（实为 MP3）却带 .flac 后缀。
 */
export function assertLosslessFile(filePath, quality) {
  if (!isLosslessQuality(quality)) return

  const kind = detectAudioContainer(filePath)
  if (kind === 'flac') {
    // 时长较长却极小：常见假文件/截断（可选加固）
    try {
      const size = fs.statSync(filePath).size
      if (size > 0 && size < 256 * 1024) {
        throw createFakeLosslessError(`文件过小 ${Math.round(size / 1024)}KB，不像完整 FLAC`)
      }
    } catch (e) {
      if (e?.code === 'FAKE_LOSSLESS') throw e
    }
    return
  }

  if (kind === 'mp3') {
    throw createFakeLosslessError('文件头为 MP3/ID3，不是 FLAC')
  }
  if (kind === 'm4a') {
    throw createFakeLosslessError('文件头为 M4A/MP4，不是 FLAC')
  }
  if (kind === 'ogg' || kind === 'wav') {
    // 少数音源用其它无损封装；若用户点的是 flac 档，仍视为不符
    throw createFakeLosslessError(`文件头为 ${kind.toUpperCase()}，不是 FLAC`)
  }
  throw createFakeLosslessError('无法识别为有效 FLAC')
}

/**
 * 响应头粗检：拦截明显不是音频的错误页与明确非无损容器 MIME（OGG/AAC）。
 * 注：部分国内 CDN 会把真实 FLAC 标成 audio/mpeg / octet-stream，
 * 因此 audio/mpeg 交由首包魔数 inspectLosslessFirstChunk() 联合判定，避免误杀真 FLAC。
 */
export function assertLosslessContentType(contentType, quality) {
  if (!isLosslessQuality(quality)) return
  const ct = String(contentType || '').toLowerCase().split(';')[0].trim()
  if (!ct) return
  if (/^(text\/|application\/(json|xml|javascript)|image\/)/.test(ct)) {
    throw createFakeLosslessError(`Content-Type=${ct}（像是错误页而非音频）`)
  }
  if (/^(audio\/(ogg|aac|x-aac)|application\/ogg)$/.test(ct)) {
    throw createFakeLosslessError(`Content-Type=${ct}（明确为有损音频，不是无损）`)
  }
}

/**
 * 流式首包（offset === 0）无损早停校验：
 * - 仅对需要真无损容器的档位生效（atmos / atmos_plus / 320k / 128k 直接放行）
 * - fLaC / RIFF..WAVE / MAC  / FRM8 / DSD  直接放行
 * - ftyp（MP4/M4A）：保守放行交由落盘后 assertLosslessFile() 兜底，避免误杀真 ALAC / 杜比
 * - ID3（非后跟 fLaC）、MPEG/ADTS 帧同步、OggS、HTML/JSON 文本错误页，或明确有损 Content-Type 且首包非无损魔数 → 立即抛 FAKE_LOSSLESS
 * @param {Buffer} buf
 * @param {string} quality
 * @param {string} [contentType]
 * @returns {{ decision: 'pass' | 'need_more' | 'reject', error?: Error, container?: string }}
 */
export function inspectLosslessFirstChunk(buf, quality, contentType = '') {
  if (!isLosslessQuality(quality)) return { decision: 'pass' }
  const b = Buffer.isBuffer(buf) ? buf : Buffer.alloc(0)
  const ct = String(contentType || '').toLowerCase().split(';')[0].trim()

  if (ct && /^(text\/|application\/(json|xml|javascript)|image\/)/.test(ct)) {
    return {
      decision: 'reject',
      error: createFakeLosslessError(`Content-Type=${ct}（像是错误页而非音频）`),
    }
  }
  if (ct && /^(audio\/(ogg|aac|x-aac)|application\/ogg)$/.test(ct)) {
    return {
      decision: 'reject',
      error: createFakeLosslessError(`Content-Type=${ct}（明确为有损音频，不是无损）`),
    }
  }
  if (b.length < 4) return { decision: 'need_more' }

  const head4 = b.subarray(0, 4).toString('ascii')

  // 明确真无损容器魔数：即使国内 CDN 错标 Content-Type: audio/mpeg 也立即放行
  if (head4 === 'fLaC') return { decision: 'pass', container: 'flac' }
  if (head4 === 'MAC ') return { decision: 'pass', container: 'ape' }
  if (head4 === 'FRM8' || head4 === 'DSD ') return { decision: 'pass', container: 'dsd' }
  if (head4 === 'RIFF') {
    if (b.length < 12) return { decision: 'need_more' }
    if (b.subarray(8, 12).toString('ascii') === 'WAVE') {
      return { decision: 'pass', container: 'wav' }
    }
  }

  // ISO BMFF (M4A/MP4)：前 64 字节无法可靠区分 ALAC/杜比 与 AAC，保守放行交由落盘后 assertLosslessFile 兜底
  if (b.length >= 8 && b.subarray(4, 8).toString('ascii') === 'ftyp') {
    return { decision: 'pass', container: 'm4a' }
  }
  if (b.length < 8 && b[0] === 0x00 && b[1] === 0x00) {
    return { decision: 'need_more' }
  }

  if (head4 === 'OggS') {
    return {
      decision: 'reject',
      container: 'ogg',
      error: createFakeLosslessError('首包为 OGG 有损容器，不是无损音频'),
    }
  }

  // ID3v2 头：若跳过小标签后紧跟 fLaC 则放行，否则判定为 MP3 假无损
  if (b.subarray(0, 3).toString('ascii') === 'ID3') {
    if (b.length < 10) return { decision: 'need_more' }
    const tagSize = ((b[6] & 0x7f) << 21)
      | ((b[7] & 0x7f) << 14)
      | ((b[8] & 0x7f) << 7)
      | (b[9] & 0x7f)
    const next = 10 + tagSize
    if (next >= 0 && next <= 252) {
      if (b.length < next + 4) return { decision: 'need_more' }
      if (b.subarray(next, next + 4).toString('ascii') === 'fLaC') {
        return { decision: 'pass', container: 'flac' }
      }
    }
    return {
      decision: 'reject',
      container: 'mp3',
      error: createFakeLosslessError('首包为 MP3/ID3，不是无损音频'),
    }
  }

  // MPEG / ADTS 帧同步（MP3 / AAC）
  if (b[0] === 0xff && (b[1] & 0xe0) === 0xe0) {
    return {
      decision: 'reject',
      container: 'mp3',
      error: createFakeLosslessError('首包为 MP3/AAC 帧，不是无损音频'),
    }
  }

  // HTML / XML / JSON 错误文本响应
  const headText = b.subarray(0, Math.min(b.length, 32)).toString('utf8').trimStart().toLowerCase()
  if (
    headText.startsWith('<!doctype')
    || headText.startsWith('<html')
    || headText.startsWith('<?xml')
    || (headText.startsWith('{') && headText.includes('"'))
  ) {
    return {
      decision: 'reject',
      error: createFakeLosslessError('首包为非音频错误文本，不是无损音频'),
    }
  }

  if (b.length < 16) return { decision: 'need_more' }

  // 明确有损 Content-Type 且首包非无损容器魔数
  if (ct && /^(audio\/(mpeg|mp3|ogg|aac|x-aac)|application\/ogg)$/.test(ct)) {
    return {
      decision: 'reject',
      error: createFakeLosslessError(`Content-Type=${ct} 且首包非无损容器`),
    }
  }

  return { decision: 'pass' }
}

/** 容器类型 → 建议扩展名（含点） */
export function extForAudioContainer(kind) {
  const map = {
    flac: '.flac',
    mp3: '.mp3',
    ogg: '.ogg',
    wav: '.wav',
    m4a: '.m4a',
    ape: '.ape',
  }
  return map[String(kind || '').toLowerCase()] || ''
}

/**
 * 检查扩展名为 .flac 的文件是否为伪无损（文件头不符或过小）。
 * @returns {{ fake: boolean, kind: string, size: number, reason: string, suggestedExt: string, issue: string }}
 */
export function inspectFakeFlacFile(filePath) {
  const kind = detectAudioContainer(filePath)
  let size = 0
  try {
    size = fs.statSync(filePath).size || 0
  } catch {
    return {
      fake: true,
      kind: 'unknown',
      size: 0,
      reason: '无法读取文件',
      suggestedExt: '',
      issue: 'unreadable',
    }
  }

  const suggestedExt = extForAudioContainer(kind)

  if (kind === 'flac') {
    if (size > 0 && size < 256 * 1024) {
      return {
        fake: true,
        kind,
        size,
        reason: `文件过小 ${Math.round(size / 1024)}KB，不像完整 FLAC`,
        suggestedExt: '.flac',
        issue: 'tiny',
      }
    }
    return { fake: false, kind, size, reason: '', suggestedExt: '.flac', issue: '' }
  }

  if (kind === 'mp3' || kind === 'm4a' || kind === 'ogg' || kind === 'wav' || kind === 'ape') {
    return {
      fake: true,
      kind,
      size,
      reason: `文件头为 ${kind.toUpperCase()}，不是 FLAC`,
      suggestedExt,
      issue: 'mismatch',
    }
  }

  return {
    fake: true,
    kind: 'unknown',
    size,
    reason: '无法识别为有效 FLAC',
    suggestedExt: '',
    issue: 'unknown',
  }
}
