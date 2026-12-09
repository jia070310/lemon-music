import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'lemon-lh13-test-'))
const configDir = path.join(tmpRoot, 'config')
const downloadDir = path.join(tmpRoot, 'downloads')
fs.mkdirSync(downloadDir, { recursive: true })
process.env.CONFIG_PATH = configDir
process.env.DOWNLOAD_PATH = downloadDir

const { initDB, getDB } = await import('../db.js')
initDB(configDir)

const { createUser } = await import('./auth.js')
const { setGlobalSettings } = await import('./userSettings.js')
const { setGlobalDefaultSourceIds } = await import('./activeSources.js')
const { loadSource, unloadSource } = await import('../sourceManager.js')
const { bindOnlineMedia, unbindOnlineMedia } = await import('../plugin/onlineMediaRegistry.js')
const {
  assertLosslessContentType,
  inspectLosslessFirstChunk,
} = await import('./audioFormat.js')
const {
  encodeDownloadUrlSafe,
  isSourceExhaustedError,
} = await import('./downloadQuality.js')
const { assertPublicHttpUrl } = await import('./safeHttpUrl.js')
const { isEncryptedAudioUrl } = await import('./sourceResult.js')
const {
  DOWNLOAD_HEALTH_TTL_MS,
  recordDownloadSourceFeedback,
  getDownloadSourceScore,
  clearDownloadSourceHealth,
} = await import('./sourceHealth.js')
const {
  initDownloadQueue,
  markDownloadQueueBootReady,
  shutdownDownloadQueue,
  enqueueDownloadTasks,
  orderDownloadSourceIds,
  streamToFile,
} = await import('../routes/download.js')

function makeValidFlacPayload(totalBytes = 320 * 1024) {
  const buf = Buffer.alloc(totalBytes, 0x00)
  // fLaC magic + minimal STREAMINFO metadata block (last=1, type=0, len=34)
  buf.write('fLaC', 0, 'ascii')
  buf[4] = 0x80
  buf[5] = 0x00
  buf[6] = 0x00
  buf[7] = 0x22
  // min/max block size 4096
  buf.writeUInt16BE(4096, 8)
  buf.writeUInt16BE(4096, 10)
  // sample rate 44100 (20 bits), channels 2 (3 bits -> 1), bps 16 (5 bits -> 15), total samples ~180s
  // 44100 = 0x0AC44; byte18=0x0A, byte19=0xC4, byte20=0x42, byte21=0xF0, bytes22-25=samples
  buf[18] = 0x0a
  buf[19] = 0xc4
  buf[20] = 0x42
  buf[21] = 0xf0
  buf.writeUInt32BE(44100 * 180, 22)
  return buf
}

function makeFakeMp3Payload(totalBytes = 128 * 1024) {
  const buf = Buffer.alloc(totalBytes, 0x55)
  buf.write('ID3', 0, 'ascii')
  buf[3] = 3
  buf[4] = 0
  buf[5] = 0
  buf[6] = 0
  buf[7] = 0
  buf[8] = 0
  buf[9] = 0
  buf[10] = 0xff
  buf[11] = 0xfb
  buf[12] = 0x90
  buf[13] = 0x00
  return buf
}

function makeFtypM4aPayload(totalBytes = 32 * 1024) {
  const buf = Buffer.alloc(totalBytes, 0x00)
  buf.writeUInt32BE(24, 0)
  buf.write('ftyp', 4, 'ascii')
  buf.write('M4A ', 8, 'ascii')
  buf.writeUInt32BE(0, 12)
  buf.write('M4A ', 16, 'ascii')
  buf.write('isom', 20, 'ascii')
  return buf
}

function listenServer(server) {
  return new Promise((resolve, reject) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      resolve(`http://127.0.0.1:${addr.port}`)
    })
    server.on('error', reject)
  })
}

function closeServer(server) {
  return new Promise((resolve) => {
    try {
      server.close(() => resolve())
    } catch {
      resolve()
    }
  })
}

async function waitFor(predicate, timeoutMs = 8000, intervalMs = 25) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    const val = await predicate()
    if (val) return val
    await new Promise((r) => setTimeout(r, intervalMs))
  }
  throw new Error(`waitFor timed out after ${timeoutMs}ms`)
}

const validFlacPayload = makeValidFlacPayload()
const fakeMp3Payload = makeFakeMp3Payload()
const ftypM4aPayload = makeFtypM4aPayload()

const testUser = createUser({
  username: 'lh13_tester',
  password: 'Password123!',
  role: 'admin',
})

setGlobalSettings({
  'download.savePath': downloadDir,
  'download.savePathGroupBy': 'none',
  'download.isEmbedPic': 'false',
  'download.isEmbedLyric': 'false',
  'download.isDownloadLrc': 'false',
  'download.isUseOtherSource': 'true',
  'download.maxDownloadNum': '2',
})

initDownloadQueue({ deferPump: true })
markDownloadQueueBootReady()

test.after(async () => {
  try { await shutdownDownloadQueue() } catch {}
  try { unbindOnlineMedia() } catch {}
  try { clearDownloadSourceHealth() } catch {}
  try { getDB().close() } catch {}
  try { fs.rmSync(tmpRoot, { recursive: true, force: true }) } catch {}
})

test('LH-13 #1a: inspectLosslessFirstChunk 精准区分真无损/假无损/杜比与 ALAC ftyp', () => {
  // 真无损容器均放行（即使国内 CDN 错标 audio/mpeg）
  assert.equal(inspectLosslessFirstChunk(Buffer.from('fLaC0000000000000000'), 'flac', 'audio/mpeg').decision, 'pass')
  assert.equal(inspectLosslessFirstChunk(Buffer.from('RIFF\x24\x00\x00\x00WAVEfmt '), 'flac').decision, 'pass')
  assert.equal(inspectLosslessFirstChunk(Buffer.from('MAC 0000000000000000'), 'hires').decision, 'pass')
  assert.equal(inspectLosslessFirstChunk(Buffer.from('FRM80000000000000000'), 'master').decision, 'pass')
  assert.equal(inspectLosslessFirstChunk(Buffer.from('DSD 0000000000000000'), 'master').decision, 'pass')

  // ID3v2 后紧跟 fLaC 放行
  const id3Flac = Buffer.concat([
    Buffer.from([0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]),
    Buffer.from('fLaC00000000'),
  ])
  assert.equal(inspectLosslessFirstChunk(id3Flac, 'flac').decision, 'pass')

  // ftyp (M4A/ALAC/Dolby) 不在首包误杀；atmos 档位直接放行
  assert.equal(inspectLosslessFirstChunk(ftypM4aPayload.subarray(0, 64), 'flac').decision, 'pass')
  assert.equal(inspectLosslessFirstChunk(fakeMp3Payload.subarray(0, 64), 'atmos_plus').decision, 'pass')
  assert.equal(inspectLosslessFirstChunk(fakeMp3Payload.subarray(0, 64), '320k').decision, 'pass')

  // ID3 MP3 / MP3 帧同步 / OggS / HTML / JSON 均立即拒接 FAKE_LOSSLESS
  const rId3 = inspectLosslessFirstChunk(fakeMp3Payload.subarray(0, 64), 'flac')
  assert.equal(rId3.decision, 'reject')
  assert.equal(rId3.error?.code, 'FAKE_LOSSLESS')

  const rSync = inspectLosslessFirstChunk(Buffer.from([0xff, 0xfb, 0x90, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]), 'flac')
  assert.equal(rSync.decision, 'reject')
  assert.equal(rSync.error?.code, 'FAKE_LOSSLESS')

  const rOgg = inspectLosslessFirstChunk(Buffer.from('OggS0000000000000000'), 'flac24bit')
  assert.equal(rOgg.decision, 'reject')
  assert.equal(rOgg.error?.code, 'FAKE_LOSSLESS')

  const rHtml = inspectLosslessFirstChunk(Buffer.from('<!DOCTYPE html><html>403</html>'), 'flac', 'text/html')
  assert.equal(rHtml.decision, 'reject')
  assert.equal(rHtml.error?.code, 'FAKE_LOSSLESS')

  assert.throws(() => assertLosslessContentType('text/html; charset=utf-8', 'flac'), (e) => e?.code === 'FAKE_LOSSLESS')
  assert.throws(() => assertLosslessContentType('audio/ogg', 'flac'), (e) => e?.code === 'FAKE_LOSSLESS')
  assert.throws(() => assertLosslessContentType('audio/aac', 'flac'), (e) => e?.code === 'FAKE_LOSSLESS')
  assert.doesNotThrow(() => assertLosslessContentType('audio/mpeg', 'flac'))
})

test('LH-13 #1b: streamToFile 首包早停毫秒中止并清理 .part，Range 续传 offset>0 跳过首包校验', async () => {
  let fakeChunksSent = 0
  const srv = http.createServer((req, res) => {
    if (req.url === '/slow-fake-mp3.flac') {
      res.writeHead(200, { 'Content-Type': 'application/octet-stream' })
      res.write(fakeMp3Payload.subarray(0, 4096))
      fakeChunksSent = 1
      const timer = setInterval(() => {
        if (res.destroyed || res.writableEnded || fakeChunksSent >= 80) {
          clearInterval(timer)
          if (!res.writableEnded) res.end()
          return
        }
        fakeChunksSent += 1
        res.write(Buffer.alloc(16 * 1024, 0x55))
      }, 15)
      req.on('close', () => clearInterval(timer))
      return
    }
    if (req.url === '/slow-ogg.flac') {
      res.writeHead(200, { 'Content-Type': 'audio/ogg' })
      res.end(Buffer.from('OggS0000000000000000'))
      return
    }
    if (req.url === '/resume-flac.flac') {
      // 模拟 Range 206 续传：续传首块恰好以 0xff 0xfb 开头（中间音频帧字节），绝不可误判为 MP3
      const range = String(req.headers.range || '')
      assert.ok(range.startsWith('bytes=64-'), `expected Range bytes=64-, got ${range}`)
      const tail = Buffer.alloc(1024, 0x22)
      tail[0] = 0xff
      tail[1] = 0xfb
      res.writeHead(206, {
        'Content-Type': 'audio/flac',
        'Content-Range': `bytes 64-${64 + tail.length - 1}/${64 + tail.length}`,
        'Content-Length': String(tail.length),
      })
      res.end(tail)
      return
    }
    if (req.url === '/flac-with-mpeg-ct.flac') {
      res.writeHead(200, { 'Content-Type': 'audio/mpeg' })
      res.end(validFlacPayload.subarray(0, 8192))
      return
    }
    if (req.url === '/atmos-ftyp.m4a') {
      res.writeHead(200, { 'Content-Type': 'audio/mp4' })
      res.end(ftypM4aPayload)
      return
    }
    res.writeHead(404)
    res.end()
  })
  const base = await listenServer(srv)

  try {
    // 1. 假无损 MP3 首包毫秒早停且清理 .part
    const fakePart = path.join(tmpRoot, 'fake-early.part')
    const t0 = Date.now()
    await assert.rejects(
      () => streamToFile(`${base}/slow-fake-mp3.flac`, fakePart, 't-fake-1', new AbortController(), 'flac', 'tx'),
      (err) => err?.code === 'FAKE_LOSSLESS',
    )
    const elapsed = Date.now() - t0
    assert.ok(elapsed < 600, `expected millisecond early stop, took ${elapsed}ms`)
    assert.ok(fakeChunksSent < 8, `expected early abort before streaming full file, sent ${fakeChunksSent} chunks`)
    assert.equal(fs.existsSync(fakePart), false, '.part file must be removed after FAKE_LOSSLESS early stop')

    // 2. audio/ogg 响应头立即早停并清理 .part
    const oggPart = path.join(tmpRoot, 'ogg-early.part')
    await assert.rejects(
      () => streamToFile(`${base}/slow-ogg.flac`, oggPart, 't-fake-2', new AbortController(), 'flac', 'tx'),
      (err) => err?.code === 'FAKE_LOSSLESS',
    )
    assert.equal(fs.existsSync(oggPart), false)

    // 3. Range offset > 0 续传跳过首包校验（即使续传字节以 0xff 0xfb 开头也不误杀）
    const resumePart = path.join(tmpRoot, 'resume-ok.part')
    fs.writeFileSync(resumePart, validFlacPayload.subarray(0, 64))
    await streamToFile(`${base}/resume-flac.flac`, resumePart, 't-resume-1', new AbortController(), 'flac', 'tx')
    assert.equal(fs.statSync(resumePart).size, 64 + 1024)

    // 4. 国内 CDN 错标 Content-Type: audio/mpeg 但实为 fLaC → 放行
    const mpegCtFlac = path.join(tmpRoot, 'flac-mpeg-ct.part')
    await streamToFile(`${base}/flac-with-mpeg-ct.flac`, mpegCtFlac, 't-flac-ct', new AbortController(), 'flac', 'tx')
    assert.equal(fs.statSync(mpegCtFlac).size, 8192)

    // 5. 杜比 atmos_plus M4A ftyp 放行
    const atmosPart = path.join(tmpRoot, 'atmos.part')
    await streamToFile(`${base}/atmos-ftyp.m4a`, atmosPart, 't-atmos', new AbortController(), 'atmos_plus', 'tx')
    assert.equal(fs.statSync(atmosPart).size, ftypM4aPayload.length)
  } finally {
    await closeServer(srv)
  }
})

test('LH-13 #2: 下载期纯内存短期健康评分（降权/提权、无损有损隔离、TTL 自动过期、尊重锁定源、不写 DB）', () => {
  clearDownloadSourceHealth()
  const dbBefore = getDB().prepare("SELECT value FROM settings WHERE key = 'source.health'").get()
  const t0 = 1_700_000_000_000

  // src_bad 无损假无损 + 穷尽 → 降权；src_good 真无损成功 → 提权
  recordDownloadSourceFeedback('src_bad', 'tx', { lossless: true, ok: false, reason: 'fake_lossless', now: t0 })
  recordDownloadSourceFeedback('src_bad', 'tx', { lossless: true, ok: false, reason: 'exhausted', now: t0 + 1000 })
  recordDownloadSourceFeedback('src_good', 'tx', { lossless: true, ok: true, reason: 'ok', now: t0 + 2000 })

  const badScore = getDownloadSourceScore('src_bad', 'tx', { lossless: true, now: t0 + 3000 })
  const goodScore = getDownloadSourceScore('src_good', 'tx', { lossless: true, now: t0 + 3000 })
  assert.ok(badScore.score < 0, `expected negative score for bad source, got ${badScore.score}`)
  assert.ok(goodScore.score > 0, `expected positive score for good source, got ${goodScore.score}`)

  // 无损与有损桶完全隔离：tx 无损降权不影响 tx 320k 有损评分
  const badLossyScore = getDownloadSourceScore('src_bad', 'tx', { lossless: false, now: t0 + 3000 })
  assert.equal(badLossyScore.score, 0)

  // orderDownloadSourceIds 动态把高分源排第一，降权源置后但仍保留为兜底
  const ranked = orderDownloadSourceIds(['src_bad', 'src_mid', 'src_good'], { source: 'tx' }, null, {
    platform: 'tx',
    quality: 'flac',
    now: t0 + 3000,
  })
  assert.deepEqual(ranked, ['src_good', 'src_mid', 'src_bad'])

  // 尊重任务显式指定的优先/锁定源
  const pinned = orderDownloadSourceIds(['src_bad', 'src_mid', 'src_good'], {
    source: 'tx',
    sourceApiId: 'src_bad',
  }, null, {
    platform: 'tx',
    quality: 'flac',
    now: t0 + 3000,
  })
  assert.deepEqual(pinned, ['src_bad', 'src_good', 'src_mid'])

  // TTL 过期后自动归零恢复（不永久拉黑）
  const expired = getDownloadSourceScore('src_bad', 'tx', {
    lossless: true,
    now: t0 + DOWNLOAD_HEALTH_TTL_MS + 5000,
  })
  assert.equal(expired.score, 0)
  assert.equal(expired.failCount, 0)

  // 纯内存状态，不写 DB source.health
  const dbAfter = getDB().prepare("SELECT value FROM settings WHERE key = 'source.health'").get()
  assert.deepEqual(dbAfter, dbBefore)
  clearDownloadSourceHealth()
})

test('LH-13 #4: encodeDownloadUrlSafe 幂等安全编码、不二次编码签名参数、保持 SSRF 与加密容器拦截', async () => {
  const raw = 'https://fs.ios.kugou.com/20261209/周杰伦 - 기억을 걷는 시간 [Live].flac?sign=a%2Bb%3Dc&guid=1%202&tag=晴天 1'
  const encoded = encodeDownloadUrlSafe(raw)
  assert.equal(
    encoded,
    'https://fs.ios.kugou.com/20261209/%E5%91%A8%E6%9D%B0%E4%BC%A6%20-%20%EA%B8%B0%EC%96%B5%EC%9D%84%20%EA%B1%B7%EB%8A%94%20%EC%8B%9C%EA%B0%84%20[Live].flac?sign=a%2Bb%3Dc&guid=1%202&tag=%E6%99%B4%E5%A4%A9%201',
  )
  // 绝不出现 %25 二次编码
  assert.equal(encoded.includes('%25'), false)
  // 严格幂等
  assert.equal(encodeDownloadUrlSafe(encoded), encoded)

  // 非法协议与私网 SSRF 仍拦截
  assert.equal(encodeDownloadUrlSafe('javascript:alert(1)'), 'javascript:alert(1)')
  await assert.rejects(() => assertPublicHttpUrl(encodeDownloadUrlSafe('http://127.0.0.1/中文.flac')))
  await assert.rejects(() => assertPublicHttpUrl(encodeDownloadUrlSafe('file:///etc/passwd')))

  // 加密容器后缀仍被识别
  assert.equal(isEncryptedAudioUrl(encodeDownloadUrlSafe('https://cdn.example.com/周杰伦 - 晴天.mflac?t=1')), true)

  // 实机 HTTP 验证：含未转义中文/韩文/空格 URL 经编码后 streamToFile 可正常下载，不报 ERR_UNESCAPED_CHARACTERS
  let receivedPath = ''
  const uniSrv = http.createServer((req, res) => {
    receivedPath = req.url
    res.writeHead(200, { 'Content-Type': 'audio/flac' })
    res.end(validFlacPayload.subarray(0, 4096))
  })
  const uniBase = await listenServer(uniSrv)
  try {
    const outPart = path.join(tmpRoot, 'unicode-url.part')
    await streamToFile(
      `${uniBase}/周杰伦 - 기억을 걷는 시간.flac?sig=a%2Bb%3D`,
      outPart,
      't-unicode',
      new AbortController(),
      'flac',
      'kg',
    )
    assert.equal(receivedPath, '/%E5%91%A8%E6%9D%B0%E4%BC%A6%20-%20%EA%B8%B0%EC%96%B5%EC%9D%84%20%EA%B1%B7%EB%8A%94%20%EC%8B%9C%EA%B0%84.flac?sig=a%2Bb%3D')
    assert.equal(fs.statSync(outPart).size, 4096)
  } finally {
    await closeServer(uniSrv)
  }
})

test('LH-13 #3 & #5: 聚合源穷尽不跑 3/3、流断流保留 .part 续传、原平台全源优先再跨平台且动态提权', async () => {
  clearDownloadSourceHealth()
  assert.equal(isSourceExhaustedError(new Error('所有后端均失败（共9个）')), true)
  assert.equal(isSourceExhaustedError(new Error('没有可用的音源')), true)
  assert.equal(isSourceExhaustedError(new Error('socket hang up')), false)
  assert.equal(isSourceExhaustedError(Object.assign(new Error('read timeout'), { code: 'ETIMEDOUT' })), false)

  let streamDropCount = 0
  let flakyRangeResumed = false
  const calls = []
  const cdnSrv = http.createServer((req, res) => {
    const reqUrl = String(req.url || '')
    const mTrace = reqUrl.match(/^\/(fake-mp3|good-flac|flaky-flac)\/([^/]+)\/([^/]+)\/([^/?]+)\.flac/)
    if (mTrace && !String(req.headers.range || '').startsWith('bytes=0-')) {
      calls.push({ src: mTrace[2], plat: mTrace[3], sid: mTrace[4], kind: mTrace[1] })
    }
    if (reqUrl.startsWith('/fake-mp3/')) {
      res.writeHead(200, { 'Content-Type': 'application/octet-stream' })
      res.end(fakeMp3Payload)
      return
    }
    if (reqUrl.startsWith('/good-flac/')) {
      res.writeHead(200, {
        'Content-Type': 'audio/flac',
        'Content-Length': String(validFlacPayload.length),
      })
      res.end(validFlacPayload)
      return
    }
    if (reqUrl.startsWith('/flaky-flac/')) {
      const range = String(req.headers.range || '')
      if (!range && streamDropCount === 0) {
        streamDropCount += 1
        res.writeHead(200, {
          'Content-Type': 'audio/flac',
          'Content-Length': String(validFlacPayload.length),
        })
        res.write(validFlacPayload.subarray(0, 64 * 1024))
        setTimeout(() => res.destroy(), 20)
        return
      }
      const m = /^bytes=(\d+)-$/.exec(range)
      const start = m ? Number(m[1]) : 0
      if (start > 0) flakyRangeResumed = true
      const slice = validFlacPayload.subarray(start)
      res.writeHead(start > 0 ? 206 : 200, {
        'Content-Type': 'audio/flac',
        ...(start > 0 ? { 'Content-Range': `bytes ${start}-${validFlacPayload.length - 1}/${validFlacPayload.length}` } : {}),
        'Content-Length': String(slice.length),
      })
      res.end(slice)
      return
    }
    res.writeHead(404)
    res.end()
  })
  const cdnBase = await listenServer(cdnSrv)

  const origConsoleWarn = console.warn
  console.warn = (...args) => {
    const line = args.map(String).join(' ')
    const m = line.match(/\[音源\]\s+(\S+)\s+musicUrl\/(\S+)\s+失败:/)
    if (m) {
      calls.push({ src: m[1], plat: m[2], sid: '', kind: 'reject' })
    }
    return origConsoleWarn(...args)
  }
  let crossPlatformSearchCount = 0

  bindOnlineMedia({
    AVAILABLE_SOURCES: {
      tx: { name: 'QQ音乐' },
      wy: { name: '网易云' },
    },
    searchMusic: async (keyword, source) => {
      crossPlatformSearchCount += 1
      if (source === 'wy') {
        return {
          list: [{
            name: 'CrossOnlySong',
            singer: 'SingerC',
            source: 'wy',
            songId: 'wy_cross_1',
            duration: 180,
          }],
        }
      }
      return { list: [] }
    },
    getLyric: async () => ({ lyric: '', tlyric: '', rlyric: '', ylyric: '' }),
    getPic: async () => '',
  })

  // 源 1：在 tx 上报聚合源穷尽 / 假无损
  const srcExhaustScript = `
    const { EVENT_NAMES, on, send } = globalThis.lx
    on(EVENT_NAMES.request, ({ action, source, info }) => {
      if (action === 'musicUrl') {
        const sid = String(info?.musicInfo?.songId || '')
        if (sid === 'song_exhaust') return Promise.reject(new Error('所有后端均失败（共9个）'))
        if (sid === 'song_fake') return Promise.resolve('${cdnBase}/fake-mp3/src_exhaust/' + source + '/' + sid + '.flac')
        if (sid === 'song_cross' || sid === 'wy_cross_1') return Promise.reject(new Error('所有后端均失败（共3个）'))
        return Promise.resolve('${cdnBase}/good-flac/src_exhaust/' + source + '/' + sid + '.flac')
      }
      return Promise.reject(new Error('unsupported'))
    })
    send(EVENT_NAMES.inited, {
      sources: {
        tx: { name: 'QQ音乐', type: 'music', actions: ['musicUrl'], qualitys: ['flac', '320k'] },
        wy: { name: '网易云', type: 'music', actions: ['musicUrl'], qualitys: ['flac', '320k'] },
      },
    })
  `

  // 源 2：在 tx 上正常出真 FLAC（对 song_cross 仅在 wy 上出真 FLAC）
  const srcGoodScript = `
    const { EVENT_NAMES, on, send } = globalThis.lx
    on(EVENT_NAMES.request, ({ action, source, info }) => {
      if (action === 'musicUrl') {
        const sid = String(info?.musicInfo?.songId || '')
        if (sid === 'song_cross' && source === 'tx') {
          return Promise.reject(new Error('所有后端均失败（共3个）'))
        }
        if (sid === 'song_flaky') {
          return Promise.resolve('${cdnBase}/flaky-flac/src_good/' + source + '/' + sid + '.flac')
        }
        return Promise.resolve('${cdnBase}/good-flac/src_good/' + source + '/' + sid + '.flac')
      }
      return Promise.reject(new Error('unsupported'))
    })
    send(EVENT_NAMES.inited, {
      sources: {
        tx: { name: 'QQ音乐', type: 'music', actions: ['musicUrl'], qualitys: ['flac', '320k'] },
        wy: { name: '网易云', type: 'music', actions: ['musicUrl'], qualitys: ['flac', '320k'] },
      },
    })
  `

  try {
    await loadSource('src_exhaust', srcExhaustScript)
    await loadSource('src_good', srcGoodScript)
    setGlobalDefaultSourceIds(['src_exhaust', 'src_good'])

    // 场景 A：src_exhaust 报「所有后端均失败（共9个）」→ 仅调 1 次（绝不 3/3），立刻同平台切 src_good 成功且零跨平台搜索
    const { added: [t1] } = enqueueDownloadTasks(testUser.id, [{
      name: 'ExhaustSong',
      singer: 'SingerA',
      source: 'tx',
      songId: 'song_exhaust',
      quality: 'flac',
      duration: 180,
    }])

    const row1 = await waitFor(() => {
      const r = getDB().prepare('SELECT * FROM download_tasks WHERE id = ?').get(t1)
      return r?.status === 'completed' || r?.status === 'error' ? r : null
    })
    assert.equal(row1.status, 'completed', `task1 failed: ${row1.error}`)
    const t1ExhaustCalls = calls.filter((c) => c.src === 'src_exhaust')
    assert.equal(t1ExhaustCalls.length, 1, `exhausted source must NOT retry 3/3, got ${t1ExhaustCalls.length}`)
    assert.equal(crossPlatformSearchCount, 0, 'original platform secondary source hit must trigger 0 cross-platform searches')

    // 场景 B：动态健康提权生效 —— 下一首 tx 无损直接先走 src_good，完全跳过已被降权的 src_exhaust
    calls.length = 0
    const { added: [t2] } = enqueueDownloadTasks(testUser.id, [{
      name: 'BoostSong',
      singer: 'SingerB',
      source: 'tx',
      songId: 'song_fake',
      quality: 'flac',
      duration: 180,
    }])

    const row2 = await waitFor(() => {
      const r = getDB().prepare('SELECT * FROM download_tasks WHERE id = ?').get(t2)
      return r?.status === 'completed' || r?.status === 'error' ? r : null
    })
    assert.equal(row2.status, 'completed', `task2 failed: ${row2.error}`)
    assert.deepEqual(
      calls.map((c) => `${c.src}|${c.plat}`),
      ['src_good|tx'],
      'healthy source should be dynamically promoted to first try',
    )
    assert.equal(crossPlatformSearchCount, 0)

    // 场景 C：原平台全源失败 → 进入阶段二跨平台补源（先试完 tx 两源，再搜 wy 并在 wy 上成功，绝不重跑已失败组合）
    calls.length = 0
    const { added: [t3] } = enqueueDownloadTasks(testUser.id, [{
      name: 'CrossOnlySong',
      singer: 'SingerC',
      source: 'tx',
      songId: 'song_cross',
      quality: 'flac',
      duration: 180,
    }])

    const row3 = await waitFor(() => {
      const r = getDB().prepare('SELECT * FROM download_tasks WHERE id = ?').get(t3)
      return r?.status === 'completed' || r?.status === 'error' ? r : null
    })
    assert.equal(row3.status, 'completed', `task3 failed: ${row3.error}`)
    const seq3 = calls.map((c) => `${c.src}|${c.plat}`)
    // 前两次必须都在原平台 tx，随后才进入 wy，且无任何重复组合
    assert.equal(seq3[0].endsWith('|tx'), true)
    assert.equal(seq3[1].endsWith('|tx'), true)
    assert.ok(seq3.slice(2).every((k) => k.endsWith('|wy')), `expected wy after tx exhausted, got ${JSON.stringify(seq3)}`)
    assert.equal(new Set(seq3).size, seq3.length, `must not repeat tried (source, platform) pairs: ${JSON.stringify(seq3)}`)
    assert.ok(crossPlatformSearchCount >= 1)

    // 场景 D：流传输中途网络断流仍保留 .part 断点续传并重试成功
    setGlobalDefaultSourceIds(['src_good'])
    const { added: [t4] } = enqueueDownloadTasks(testUser.id, [{
      name: 'FlakyStreamSong',
      singer: 'SingerD',
      source: 'tx',
      songId: 'song_flaky',
      quality: 'flac',
      duration: 180,
    }])

    const row4 = await waitFor(() => {
      const r = getDB().prepare('SELECT * FROM download_tasks WHERE id = ?').get(t4)
      return r?.status === 'completed' || r?.status === 'error' ? r : null
    })
    assert.equal(row4.status, 'completed', `flaky stream resume failed: ${row4.error}`)
    assert.equal(streamDropCount, 1)
    assert.equal(flakyRangeResumed, true, 'flaky mid-stream disconnect must resume via Range with .part')
    assert.ok(fs.statSync(row4.file_path).size >= validFlacPayload.length)
  } finally {
    console.warn = origConsoleWarn
    try { unloadSource('src_exhaust') } catch {}
    try { unloadSource('src_good') } catch {}
    await closeServer(cdnSrv)
  }
})
