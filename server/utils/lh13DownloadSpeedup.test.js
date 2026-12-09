import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'lemon-lh13-test-'))
const configDir = path.join(tmpRoot, 'config')
const downloadDir = path.join(tmpRoot, 'downloads')
const musicRoot = path.join(tmpRoot, 'music')
fs.mkdirSync(downloadDir, { recursive: true })
fs.mkdirSync(musicRoot, { recursive: true })
process.env.CONFIG_PATH = configDir
process.env.DOWNLOAD_PATH = downloadDir

const { initDB, getDB } = await import('../db.js')
initDB(configDir)

const { createUser } = await import('./auth.js')
const { setGlobalSettings } = await import('./userSettings.js')
const { addMusicPath } = await import('./filePaths.js')
const { setGlobalDefaultSourceIds } = await import('./activeSources.js')
const { loadSource, unloadSource } = await import('../sourceManager.js')
const { bindOnlineMedia, unbindOnlineMedia } = await import('../plugin/onlineMediaRegistry.js')
const {
  assertLosslessContentType,
  assertLosslessFile,
  detectAudioContainer,
  detectAudioContainerFromBuffer,
  inspectLosslessFirstChunk,
} = await import('./audioFormat.js')
const {
  assertSafeDownloadUrl,
  encodeDownloadUrlSafe,
  isRetryableDownloadError,
  isSourceExhaustedError,
} = await import('./downloadQuality.js')
const { probeRemoteAudioDurationSeconds } = await import('./audioDuration.js')
const { assertPublicHttpUrl, SafeHttpUrlError } = await import('./safeHttpUrl.js')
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
  pauseTask,
  resumeTask,
  orderDownloadSourceIds,
  resolveDownloadUrl,
  shouldSkipSourceAfterError,
  streamToFile,
  setDownloadUrlValidatorForTest,
} = await import('../routes/download.js')

function makeValidFlacPayload(totalBytes = 320 * 1024, fillByte = 0x11) {
  const buf = Buffer.alloc(totalBytes, fillByte)
  // fLaC magic + minimal STREAMINFO metadata block (last=1, type=0, len=34)
  buf.write('fLaC', 0, 'ascii')
  buf[4] = 0x80
  buf[5] = 0x00
  buf[6] = 0x00
  buf[7] = 0x22
  buf.writeUInt16BE(4096, 8)
  buf.writeUInt16BE(4096, 10)
  buf[18] = 0x0a
  buf[19] = 0xc4
  buf[20] = 0x42
  buf[21] = 0xf0
  buf.writeUInt32BE(44100 * 180, 22)
  // 让每 1KB 有可辨识字节序列，便于验证 Range 续传逐字节拼接完整性
  for (let i = 64; i < totalBytes; i += 1024) {
    buf.writeUInt32BE(i, i)
  }
  return buf
}

function makeSynchsafeSize(size) {
  return Buffer.from([
    (size >>> 21) & 0x7f,
    (size >>> 14) & 0x7f,
    (size >>> 7) & 0x7f,
    size & 0x7f,
  ])
}

function makeId3PrefixedBuffer(tagSize, payloadBuf) {
  const header = Buffer.concat([
    Buffer.from([0x49, 0x44, 0x33, 0x03, 0x00, 0x00]),
    makeSynchsafeSize(tagSize),
  ])
  const padding = Buffer.alloc(tagSize, 0x00)
  return Buffer.concat([header, padding, payloadBuf])
}

function makeOggPage(payloadBuf, segmentCount = 1) {
  const head = Buffer.alloc(27 + segmentCount, 0x00)
  head.write('OggS', 0, 'ascii')
  head[4] = 0 // version
  head[5] = 0x02 // BOS
  head[26] = segmentCount
  head[27] = Math.min(255, payloadBuf.length)
  return Buffer.concat([head, payloadBuf])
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

function allowLocalBase(baseUrl) {
  return async (raw) => {
    if (String(raw || '').startsWith(`${baseUrl}/`)) return new URL(raw)
    return assertPublicHttpUrl(raw)
  }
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

addMusicPath(musicRoot)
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
  try { setDownloadUrlValidatorForTest(null) } catch {}
  try { unbindOnlineMedia() } catch {}
  try { clearDownloadSourceHealth() } catch {}
  try { getDB().close() } catch {}
  try { fs.rmSync(tmpRoot, { recursive: true, force: true }) } catch {}
})

test('LH-13 #1a (HOST-LH13-002): inspectLosslessFirstChunk 防误杀大 ID3v2 FLAC 与 Ogg FLAC，精准秒拒 MP3/Vorbis/Opus', () => {
  // 真无损容器均放行（即使国内 CDN 错标 audio/mpeg）
  assert.equal(inspectLosslessFirstChunk(Buffer.from('fLaC0000000000000000'), 'flac', 'audio/mpeg').decision, 'pass')
  assert.equal(inspectLosslessFirstChunk(Buffer.from('RIFF\x24\x00\x00\x00WAVEfmt '), 'flac').decision, 'pass')
  assert.equal(inspectLosslessFirstChunk(Buffer.from('MAC 0000000000000000'), 'hires').decision, 'pass')
  assert.equal(inspectLosslessFirstChunk(Buffer.from('FRM80000000000000000'), 'master').decision, 'pass')
  assert.equal(inspectLosslessFirstChunk(Buffer.from('DSD 0000000000000000'), 'master').decision, 'pass')

  // 小 ID3v2 + fLaC 放行
  const smallId3Flac = makeId3PrefixedBuffer(16, Buffer.from('fLaC00000000'))
  assert.equal(inspectLosslessFirstChunk(smallId3Flac, 'flac').decision, 'pass')

  // 大 ID3v2（4096B，超出 256B 首包窗口）+ fLaC：首包保守放行交落盘验证，且落盘 detectAudioContainer/assertLosslessFile 精准放行
  const largeId3Flac = makeId3PrefixedBuffer(4096, validFlacPayload)
  assert.equal(inspectLosslessFirstChunk(largeId3Flac.subarray(0, 256), 'flac', 'audio/mpeg').decision, 'pass')
  const largeId3FlacPath = path.join(tmpRoot, 'large-id3-real.flac')
  fs.writeFileSync(largeId3FlacPath, largeId3Flac)
  assert.equal(detectAudioContainer(largeId3FlacPath), 'flac')
  assert.doesNotThrow(() => assertLosslessFile(largeId3FlacPath, 'flac'))

  // 大 ID3v2 + MP3：首包放行后落盘仍能被 assertLosslessFile 拦下
  const largeId3Mp3 = makeId3PrefixedBuffer(4096, Buffer.concat([Buffer.from([0xff, 0xfb, 0x90, 0x00]), Buffer.alloc(300 * 1024, 0x55)]))
  assert.equal(inspectLosslessFirstChunk(largeId3Mp3.subarray(0, 256), 'flac').decision, 'pass')
  const largeId3Mp3Path = path.join(tmpRoot, 'large-id3-fake.flac')
  fs.writeFileSync(largeId3Mp3Path, largeId3Mp3)
  assert.equal(detectAudioContainer(largeId3Mp3Path), 'mp3')
  assert.throws(() => assertLosslessFile(largeId3Mp3Path, 'flac'), (e) => e?.code === 'FAKE_LOSSLESS')

  // 小 ID3v2 + MP3 秒拒
  const smallId3Mp3 = makeId3PrefixedBuffer(32, Buffer.from([0xff, 0xfb, 0x90, 0x00, 0x00, 0x00]))
  const rSmallId3Mp3 = inspectLosslessFirstChunk(smallId3Mp3, 'flac')
  assert.equal(rSmallId3Mp3.decision, 'reject')
  assert.equal(rSmallId3Mp3.error?.code, 'FAKE_LOSSLESS')

  const rZeroId3 = inspectLosslessFirstChunk(fakeMp3Payload.subarray(0, 64), 'flac')
  assert.equal(rZeroId3.decision, 'reject')
  assert.equal(rZeroId3.error?.code, 'FAKE_LOSSLESS')

  // Ogg 容器：Ogg+FLAC 放行；Ogg+Vorbis 与 Ogg+Opus 秒拒；未知 Ogg payload 交落盘兜底
  const oggFlac = makeOggPage(Buffer.concat([Buffer.from([0x7f]), Buffer.from('FLAC\x01\x00\x00\x00')]))
  const oggVorbis = makeOggPage(Buffer.concat([Buffer.from([0x01]), Buffer.from('vorbis\x00\x00')]))
  const oggOpus = makeOggPage(Buffer.from('OpusHead\x01\x02'))
  const oggUnknown = makeOggPage(Buffer.from('Speex   \x00\x00'))

  assert.equal(inspectLosslessFirstChunk(oggFlac, 'flac', 'audio/ogg').decision, 'pass')
  assert.equal(detectAudioContainerFromBuffer(oggFlac), 'flac')
  assert.equal(inspectLosslessFirstChunk(oggUnknown, 'flac', 'audio/ogg').decision, 'pass')

  const rVorbis = inspectLosslessFirstChunk(oggVorbis, 'flac', 'audio/ogg')
  assert.equal(rVorbis.decision, 'reject')
  assert.equal(rVorbis.error?.code, 'FAKE_LOSSLESS')

  const rOpus = inspectLosslessFirstChunk(oggOpus, 'flac24bit', 'application/ogg')
  assert.equal(rOpus.decision, 'reject')
  assert.equal(rOpus.error?.code, 'FAKE_LOSSLESS')

  // ftyp (M4A/ALAC/Dolby) 不在首包误杀；atmos 档位直接放行
  assert.equal(inspectLosslessFirstChunk(ftypM4aPayload.subarray(0, 64), 'flac').decision, 'pass')
  assert.equal(inspectLosslessFirstChunk(fakeMp3Payload.subarray(0, 64), 'atmos_plus').decision, 'pass')
  assert.equal(inspectLosslessFirstChunk(fakeMp3Payload.subarray(0, 64), '320k').decision, 'pass')

  // MP3 帧同步 / HTML 均立即拒接
  const rSync = inspectLosslessFirstChunk(Buffer.from([0xff, 0xfb, 0x90, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]), 'flac')
  assert.equal(rSync.decision, 'reject')
  assert.equal(rSync.error?.code, 'FAKE_LOSSLESS')

  const rHtml = inspectLosslessFirstChunk(Buffer.from('<!DOCTYPE html><html>403</html>'), 'flac', 'text/html')
  assert.equal(rHtml.decision, 'reject')
  assert.equal(rHtml.error?.code, 'FAKE_LOSSLESS')

  // assertLosslessContentType：不再无条件直拒 audio/ogg 与 application/ogg；仍拒 text/html 与 audio/aac
  assert.throws(() => assertLosslessContentType('text/html; charset=utf-8', 'flac'), (e) => e?.code === 'FAKE_LOSSLESS')
  assert.throws(() => assertLosslessContentType('audio/aac', 'flac'), (e) => e?.code === 'FAKE_LOSSLESS')
  assert.doesNotThrow(() => assertLosslessContentType('audio/ogg', 'flac'))
  assert.doesNotThrow(() => assertLosslessContentType('application/ogg', 'flac'))
  assert.doesNotThrow(() => assertLosslessContentType('audio/mpeg', 'flac'))
})

test('LH-13 #1b & #1c (HOST-LH13-002/003): 极小分片累计早停、大 ID3v2/Ogg FLAC 放行、Range 206 起点校验与逐字节拼接断言', async () => {
  let fakeChunksSent = 0
  const oggOpusStream = Buffer.concat([makeOggPage(Buffer.from('OpusHead\x01\x02')), Buffer.alloc(64 * 1024, 0x33)])
  const oggFlacStream = Buffer.concat([makeOggPage(Buffer.concat([Buffer.from([0x7f]), Buffer.from('FLAC\x01\x00\x00\x00')])), Buffer.alloc(4096, 0x44)])
  const largeId3FlacSmall = makeId3PrefixedBuffer(4096, validFlacPayload.subarray(0, 8192))

  // 构造可精确逐字节校验的 Range 续传样本（64B 后紧跟 0xff 0xfb，验证跳过首包校验且拼接一致）
  const resumeSourceBuf = Buffer.concat([
    validFlacPayload.subarray(0, 64),
    Buffer.from([0xff, 0xfb, 0xaa, 0xbb]),
    validFlacPayload.subarray(68, 4096),
  ])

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
    if (req.url === '/tiny-chunks-ogg-opus.flac') {
      res.writeHead(200, { 'Content-Type': 'audio/ogg' })
      let pos = 0
      const timer = setInterval(() => {
        if (res.destroyed || res.writableEnded || pos >= oggOpusStream.length) {
          clearInterval(timer)
          if (!res.writableEnded) res.end()
          return
        }
        res.write(oggOpusStream.subarray(pos, pos + 2))
        pos += 2
      }, 2)
      req.on('close', () => clearInterval(timer))
      return
    }
    if (req.url === '/tiny-chunks-ogg-flac.flac') {
      res.writeHead(200, { 'Content-Type': 'audio/ogg', 'Content-Length': String(oggFlacStream.length) })
      // 前 48 字节逐 2 字节发送，随后发剩余部分
      let pos = 0
      const timer = setInterval(() => {
        if (res.destroyed || res.writableEnded) {
          clearInterval(timer)
          return
        }
        if (pos < 48) {
          res.write(oggFlacStream.subarray(pos, pos + 2))
          pos += 2
        } else {
          clearInterval(timer)
          res.end(oggFlacStream.subarray(pos))
        }
      }, 2)
      req.on('close', () => clearInterval(timer))
      return
    }
    if (req.url === '/large-id3-flac.flac') {
      res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Content-Length': String(largeId3FlacSmall.length) })
      res.end(largeId3FlacSmall)
      return
    }
    if (req.url === '/resume-206-ok.flac') {
      const range = String(req.headers.range || '')
      assert.equal(range, 'bytes=64-')
      const tail = resumeSourceBuf.subarray(64)
      res.writeHead(206, {
        'Content-Type': 'audio/flac',
        'Content-Range': `bytes 64-${resumeSourceBuf.length - 1}/${resumeSourceBuf.length}`,
        'Content-Length': String(tail.length),
      })
      res.end(tail)
      return
    }
    if (req.url === '/resume-206-wrong-start.flac') {
      const tail = resumeSourceBuf.subarray(0, 1024)
      res.writeHead(206, {
        'Content-Type': 'audio/flac',
        'Content-Range': `bytes 0-${tail.length - 1}/${resumeSourceBuf.length}`,
        'Content-Length': String(tail.length),
      })
      res.end(tail)
      return
    }
    if (req.url === '/resume-206-missing-cr.flac') {
      res.writeHead(206, {
        'Content-Type': 'audio/flac',
        'Content-Length': '512',
      })
      res.end(Buffer.alloc(512, 0x22))
      return
    }
    if (req.url === '/resume-200-full-flac.flac') {
      // 忽略 Range 直接返回 200 完整真 FLAC
      res.writeHead(200, {
        'Content-Type': 'audio/flac',
        'Content-Length': String(resumeSourceBuf.length),
      })
      res.end(resumeSourceBuf)
      return
    }
    if (req.url === '/resume-200-fake-mp3.flac') {
      // 忽略 Range 返回 200 假 MP3 → 必须重新启用首包校验并秒拒 FAKE_LOSSLESS
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(fakeMp3Payload.length),
      })
      res.end(fakeMp3Payload)
      return
    }
    res.writeHead(404)
    res.end()
  })
  const base = await listenServer(srv)
  const validator = allowLocalBase(base)

  try {
    // 1. 假无损 MP3 首包毫秒早停且清理 .part
    const fakePart = path.join(tmpRoot, 'fake-early.part')
    const t0 = Date.now()
    await assert.rejects(
      () => streamToFile(`${base}/slow-fake-mp3.flac`, fakePart, 't-fake-1', new AbortController(), 'flac', 'tx', { assertUrlFn: validator }),
      (err) => err?.code === 'FAKE_LOSSLESS',
    )
    assert.ok(Date.now() - t0 < 600)
    assert.ok(fakeChunksSent < 8)
    assert.equal(fs.existsSync(fakePart), false)

    // 2. 逐 2 字节极小分片累计判定：Ogg Opus 秒拒清理 .part；Ogg FLAC 放行且逐字节完整
    const opusPart = path.join(tmpRoot, 'tiny-opus.part')
    await assert.rejects(
      () => streamToFile(`${base}/tiny-chunks-ogg-opus.flac`, opusPart, 't-opus', new AbortController(), 'flac', 'tx', { assertUrlFn: validator }),
      (err) => err?.code === 'FAKE_LOSSLESS',
    )
    assert.equal(fs.existsSync(opusPart), false)

    const oggFlacPart = path.join(tmpRoot, 'tiny-ogg-flac.part')
    await streamToFile(`${base}/tiny-chunks-ogg-flac.flac`, oggFlacPart, 't-ogg-flac', new AbortController(), 'flac', 'tx', { assertUrlFn: validator })
    assert.equal(Buffer.compare(fs.readFileSync(oggFlacPart), oggFlacStream), 0)

    // 3. 大 ID3v2 + FLAC 放行且逐字节完整
    const largeId3Part = path.join(tmpRoot, 'large-id3.part')
    await streamToFile(`${base}/large-id3-flac.flac`, largeId3Part, 't-large-id3', new AbortController(), 'flac', 'tx', { assertUrlFn: validator })
    assert.equal(Buffer.compare(fs.readFileSync(largeId3Part), largeId3FlacSmall), 0)

    // 4. 正确 206 续传：跳过首包校验（即使 64B 处是 0xff 0xfb）且拼接后逐字节与原文件 100% 一致
    const resumeOkPart = path.join(tmpRoot, 'resume-ok.part')
    fs.writeFileSync(resumeOkPart, resumeSourceBuf.subarray(0, 64))
    await streamToFile(`${base}/resume-206-ok.flac`, resumeOkPart, 't-resume-ok', new AbortController(), 'flac', 'tx', { assertUrlFn: validator })
    assert.equal(Buffer.compare(fs.readFileSync(resumeOkPart), resumeSourceBuf), 0, '206 resumed bytes must match full payload byte-for-byte')

    // 5. 错位 206（起点 0 !== 64）与缺少 Content-Range 的 206：拒接并抛 RANGE_RESET + 清理 .part
    assert.equal(isRetryableDownloadError(Object.assign(new Error('range mismatch'), { code: 'RANGE_RESET' })), true)
    const wrongStartPart = path.join(tmpRoot, 'resume-wrong-start.part')
    fs.writeFileSync(wrongStartPart, resumeSourceBuf.subarray(0, 64))
    await assert.rejects(
      () => streamToFile(`${base}/resume-206-wrong-start.flac`, wrongStartPart, 't-resume-wrong', new AbortController(), 'flac', 'tx', { assertUrlFn: validator }),
      (err) => err?.code === 'RANGE_RESET',
    )
    assert.equal(fs.existsSync(wrongStartPart), false, '.part must be removed on mismatched 206 start')

    const missingCrPart = path.join(tmpRoot, 'resume-missing-cr.part')
    fs.writeFileSync(missingCrPart, resumeSourceBuf.subarray(0, 64))
    await assert.rejects(
      () => streamToFile(`${base}/resume-206-missing-cr.flac`, missingCrPart, 't-resume-nocr', new AbortController(), 'flac', 'tx', { assertUrlFn: validator }),
      (err) => err?.code === 'RANGE_RESET',
    )
    assert.equal(fs.existsSync(missingCrPart), false, '.part must be removed when 206 lacks Content-Range')

    // 6. 忽略 Range 返回 200：真 FLAC 重写且逐字节一致；假 MP3 重启首包校验并秒拒 FAKE_LOSSLESS
    const fallback200OkPart = path.join(tmpRoot, 'resume-200-ok.part')
    fs.writeFileSync(fallback200OkPart, Buffer.alloc(64, 0x99))
    await streamToFile(`${base}/resume-200-full-flac.flac`, fallback200OkPart, 't-resume-200-ok', new AbortController(), 'flac', 'tx', { assertUrlFn: validator })
    assert.equal(Buffer.compare(fs.readFileSync(fallback200OkPart), resumeSourceBuf), 0)

    const fallback200FakePart = path.join(tmpRoot, 'resume-200-fake.part')
    fs.writeFileSync(fallback200FakePart, validFlacPayload.subarray(0, 64))
    await assert.rejects(
      () => streamToFile(`${base}/resume-200-fake-mp3.flac`, fallback200FakePart, 't-resume-200-fake', new AbortController(), 'flac', 'tx', { assertUrlFn: validator }),
      (err) => err?.code === 'FAKE_LOSSLESS',
    )
    assert.equal(fs.existsSync(fallback200FakePart), false)
  } finally {
    await closeServer(srv)
  }
})

test('LH-13 #2: 下载期纯内存短期健康评分（降权/提权、无损有损隔离、TTL 自动过期、尊重锁定源、不写 DB）', () => {
  clearDownloadSourceHealth()
  const dbBefore = getDB().prepare("SELECT value FROM settings WHERE key = 'source.health'").get()
  const t0 = 1_700_000_000_000

  recordDownloadSourceFeedback('src_bad', 'tx', { lossless: true, ok: false, reason: 'fake_lossless', now: t0 })
  recordDownloadSourceFeedback('src_bad', 'tx', { lossless: true, ok: false, reason: 'exhausted', now: t0 + 1000 })
  recordDownloadSourceFeedback('src_good', 'tx', { lossless: true, ok: true, reason: 'ok', now: t0 + 2000 })

  const badScore = getDownloadSourceScore('src_bad', 'tx', { lossless: true, now: t0 + 3000 })
  const goodScore = getDownloadSourceScore('src_good', 'tx', { lossless: true, now: t0 + 3000 })
  assert.ok(badScore.score < 0)
  assert.ok(goodScore.score > 0)

  assert.equal(getDownloadSourceScore('src_bad', 'tx', { lossless: false, now: t0 + 3000 }).score, 0)

  const ranked = orderDownloadSourceIds(['src_bad', 'src_mid', 'src_good'], { source: 'tx' }, null, {
    platform: 'tx',
    quality: 'flac',
    now: t0 + 3000,
  })
  assert.deepEqual(ranked, ['src_good', 'src_mid', 'src_bad'])

  const pinned = orderDownloadSourceIds(['src_bad', 'src_mid', 'src_good'], {
    source: 'tx',
    sourceApiId: 'src_bad',
  }, null, {
    platform: 'tx',
    quality: 'flac',
    now: t0 + 3000,
  })
  assert.deepEqual(pinned, ['src_bad', 'src_good', 'src_mid'])

  const expired = getDownloadSourceScore('src_bad', 'tx', {
    lossless: true,
    now: t0 + DOWNLOAD_HEALTH_TTL_MS + 5000,
  })
  assert.equal(expired.score, 0)
  assert.equal(expired.failCount, 0)

  const dbAfter = getDB().prepare("SELECT value FROM settings WHERE key = 'source.health'").get()
  assert.deepEqual(dbAfter, dbBefore)
  clearDownloadSourceHealth()
})

test('LH-13 #4 (HOST-LH13-003): URL authority 编码保真（保留 userinfo/显式端口）+ 生产三入口 SSRF/重定向/LH-07 加密容器全链路拦截', async () => {
  // 1. 幂等编码，绝不二次编码 %XX
  const raw = 'https://fs.ios.kugou.com/20261209/周杰伦 - 기억을 걷는 시간 [Live].flac?sign=a%2Bb%3Dc&guid=1%202&tag=晴天 1'
  const encoded = encodeDownloadUrlSafe(raw)
  assert.equal(
    encoded,
    'https://fs.ios.kugou.com/20261209/%E5%91%A8%E6%9D%B0%E4%BC%A6%20-%20%EA%B8%B0%EC%96%B5%EC%9D%84%20%EA%B1%B7%EB%8A%94%20%EC%8B%9C%EA%B0%84%20[Live].flac?sign=a%2Bb%3Dc&guid=1%202&tag=%E6%99%B4%E5%A4%A9%201',
  )
  assert.equal(encoded.includes('%25'), false)
  assert.equal(encodeDownloadUrlSafe(encoded), encoded)

  // 2. Unicode authority：保留显式默认端口 (:443) 且绝不静默丢弃 userinfo@
  const uniPortUrl = encodeDownloadUrlSafe('https://音乐.example.com:443/周杰伦.flac?sig=a%2Bb')
  assert.match(uniPortUrl, /^https:\/\/xn--[a-z0-9-]+\.example\.com:443\/%E5%91%A8%E6%9D%B0%E4%BC%A6\.flac\?sig=a%2Bb$/)
  assert.equal(encodeDownloadUrlSafe(uniPortUrl), uniPortUrl)

  const uniUserinfoUrl = encodeDownloadUrlSafe('https://alice:secret@音乐.example.com:443/周杰伦.flac')
  assert.ok(uniUserinfoUrl.includes('alice:secret@'), `must preserve userinfo for downstream rejection, got ${uniUserinfoUrl}`)
  assert.ok(uniUserinfoUrl.includes(':443/'), `must preserve explicit port, got ${uniUserinfoUrl}`)
  await assert.rejects(() => assertSafeDownloadUrl(uniUserinfoUrl), (e) => e instanceof SafeHttpUrlError)

  // 非法协议原样返回，下游拒接
  assert.equal(encodeDownloadUrlSafe('javascript:alert(1)'), 'javascript:alert(1)')
  await assert.rejects(() => assertSafeDownloadUrl('file:///etc/passwd'), (e) => e instanceof SafeHttpUrlError)
  assert.equal(isEncryptedAudioUrl(encodeDownloadUrlSafe('https://cdn.example.com/周杰伦 - 晴天.mflac?t=1')), true)

  // 3. 生产默认校验态（未放行内网）：验证 resolveDownloadUrl / probeRemoteAudioDurationSeconds / streamToFile 三个真实生产入口
  setDownloadUrlValidatorForTest(null)

  let internalSecretHitCount = 0
  const secretInternalSrv = http.createServer((req, res) => {
    internalSecretHitCount += 1
    res.writeHead(200, { 'Content-Type': 'audio/flac' })
    res.end(validFlacPayload.subarray(0, 4096))
  })
  const internalBase = await listenServer(secretInternalSrv)

  // 3a) resolveDownloadUrl 生产入口校验：内网 IP / userinfo+Unicode / 加密容器（含双重编码）全部拦下
  const urlCheckScript = `
    const { EVENT_NAMES, on, send } = globalThis.lx
    on(EVENT_NAMES.request, ({ action, info }) => {
      if (action === 'musicUrl') {
        const sid = String(info?.musicInfo?.songId || '')
        if (sid === 'priv') return Promise.resolve('${internalBase}/中文.flac')
        if (sid === 'uinfo') return Promise.resolve('https://alice:secret@音乐.example.com:443/晴天.flac')
        if (sid === 'enc') return Promise.resolve('https://8.8.8.8/周杰伦.%6d%66%6c%61%63?t=1')
      }
      return Promise.reject(new Error('unsupported'))
    })
    send(EVENT_NAMES.inited, {
      sources: { tx: { name: 'QQ音乐', type: 'music', actions: ['musicUrl'], qualitys: ['flac'] } },
    })
  `
  await loadSource('src_url_guard', urlCheckScript)
  setGlobalDefaultSourceIds(['src_url_guard'])

  let receivedUnicodePath = ''
  const redirectAndUnicodeSrv = http.createServer((req, res) => {
    if (req.url === '/redir-to-private.flac') {
      res.writeHead(302, { Location: `${internalBase}/stolen.flac` })
      res.end()
      return
    }
    if (req.url === '/redir-to-encrypted.flac') {
      res.writeHead(302, { Location: 'https://8.8.8.8/track.mflac?v=1' })
      res.end()
      return
    }
    if (req.url.startsWith('/%E5%91%A8%E6%9D%B0%E4%BC%A6')) {
      receivedUnicodePath = req.url
      res.writeHead(200, { 'Content-Type': 'audio/flac', 'Content-Length': '4096' })
      res.end(validFlacPayload.subarray(0, 4096))
      return
    }
    res.writeHead(404)
    res.end()
  })
  const redirBase = await listenServer(redirectAndUnicodeSrv)

  try {
    await assert.rejects(
      () => resolveDownloadUrl('tx', 'flac', { songId: 'priv', name: 'P', singer: 'S' }, {}, {}, testUser.id),
      (e) => e instanceof SafeHttpUrlError,
    )
    await assert.rejects(
      () => resolveDownloadUrl('tx', 'flac', { songId: 'uinfo', name: 'U', singer: 'S' }, {}, {}, testUser.id),
      (e) => e instanceof SafeHttpUrlError,
    )
    await assert.rejects(
      () => resolveDownloadUrl('tx', 'flac', { songId: 'enc', name: 'E', singer: 'S' }, {}, {}, testUser.id),
      (e) => e?.code === 'ENCRYPTED_AUDIO_URL',
    )

    // 3b) probeRemoteAudioDurationSeconds 生产入口校验：直连内网 / 元数据 / userinfo / .mflac 全部拒绝
    await assert.rejects(
      () => probeRemoteAudioDurationSeconds(`${internalBase}/probe.flac`, { source: 'tx', quality: 'flac' }),
      (e) => e instanceof SafeHttpUrlError,
    )
    await assert.rejects(
      () => probeRemoteAudioDurationSeconds('http://169.254.169.254/latest/meta-data/', { source: 'tx', quality: 'flac' }),
      (e) => e instanceof SafeHttpUrlError,
    )
    await assert.rejects(
      () => probeRemoteAudioDurationSeconds('https://alice:secret@音乐.example.com:443/a.flac', { source: 'tx', quality: 'flac' }),
      (e) => e instanceof SafeHttpUrlError,
    )
    await assert.rejects(
      () => probeRemoteAudioDurationSeconds('https://8.8.8.8/song.mflac', { source: 'tx', quality: 'flac' }),
      (e) => e?.code === 'ENCRYPTED_AUDIO_URL',
    )

    // 3c) streamToFile 生产入口校验：直连内网 / userinfo / .mflac 全部拒绝
    const dummyPart = path.join(tmpRoot, 'blocked-direct.part')
    await assert.rejects(
      () => streamToFile(`${internalBase}/direct.flac`, dummyPart, 't-blk-1', new AbortController(), 'flac', 'tx'),
      (e) => e instanceof SafeHttpUrlError,
    )
    await assert.rejects(
      () => streamToFile('https://alice:secret@音乐.example.com:443/a.flac', dummyPart, 't-blk-2', new AbortController(), 'flac', 'tx'),
      (e) => e instanceof SafeHttpUrlError,
    )
    await assert.rejects(
      () => streamToFile('https://8.8.8.8/song.mflac', dummyPart, 't-blk-3', new AbortController(), 'flac', 'tx'),
      (e) => e?.code === 'ENCRYPTED_AUDIO_URL',
    )

    // 3d) 逐跳重定向防 SSRF & 防跳转加密容器：仅模拟放行首跳 redirBase，第二跳走真实 assertPublicHttpUrl
    const allowFirstHopOnly = allowLocalBase(redirBase)
    await assert.rejects(
      () => probeRemoteAudioDurationSeconds(`${redirBase}/redir-to-private.flac`, { source: 'tx', quality: 'flac', assertUrlFn: allowFirstHopOnly }),
      (e) => e instanceof SafeHttpUrlError,
    )
    await assert.rejects(
      () => probeRemoteAudioDurationSeconds(`${redirBase}/redir-to-encrypted.flac`, { source: 'tx', quality: 'flac', assertUrlFn: allowFirstHopOnly }),
      (e) => e?.code === 'ENCRYPTED_AUDIO_URL',
    )
    await assert.rejects(
      () => streamToFile(`${redirBase}/redir-to-private.flac`, dummyPart, 't-redir-1', new AbortController(), 'flac', 'tx', { assertUrlFn: allowFirstHopOnly }),
      (e) => e instanceof SafeHttpUrlError,
    )
    await assert.rejects(
      () => streamToFile(`${redirBase}/redir-to-encrypted.flac`, dummyPart, 't-redir-2', new AbortController(), 'flac', 'tx', { assertUrlFn: allowFirstHopOnly }),
      (e) => e?.code === 'ENCRYPTED_AUDIO_URL',
    )
    assert.equal(internalSecretHitCount, 0, 'internal server must NEVER receive any request via direct or redirected download/probe')

    // 3e) 实机 HTTP 验证：含未转义中文/韩文/空格 URL 经编码后正常下载
    const outPart = path.join(tmpRoot, 'unicode-url.part')
    await streamToFile(
      `${redirBase}/周杰伦 - 기억을 걷는 시간.flac?sig=a%2Bb%3D`,
      outPart,
      't-unicode',
      new AbortController(),
      'flac',
      'kg',
      { assertUrlFn: allowFirstHopOnly },
    )
    assert.equal(receivedUnicodePath, '/%E5%91%A8%E6%9D%B0%E4%BC%A6%20-%20%EA%B8%B0%EC%96%B5%EC%9D%84%20%EA%B1%B7%EB%8A%94%20%EC%8B%9C%EA%B0%84.flac?sig=a%2Bb%3D')
    assert.equal(fs.statSync(outPart).size, 4096)
  } finally {
    try { unloadSource('src_url_guard') } catch {}
    await closeServer(redirectAndUnicodeSrv)
    await closeServer(secretInternalSrv)
  }
})

test('LH-13 #3 & #5: 聚合源取链穷尽不跑 3/3、流断流保留 .part 续传、原平台全源优先再跨平台且动态提权', async () => {
  clearDownloadSourceHealth()
  assert.equal(isSourceExhaustedError(new Error('所有后端均失败（共9个）')), true)
  assert.equal(isSourceExhaustedError(new Error('没有可用的音源')), true)
  assert.equal(isSourceExhaustedError(new Error('socket hang up')), false)
  assert.equal(isSourceExhaustedError(Object.assign(new Error('read timeout'), { code: 'ETIMEDOUT' })), false)
  // P2: 聚合穷尽错误仅在取链阶段（!enteredStreamPhase）触发跳过，不通过 shouldSkipSourceAfterError 无条件短路流阶段
  assert.equal(shouldSkipSourceAfterError(new Error('所有后端均失败（共9个）')), false)
  assert.equal(shouldSkipSourceAfterError(Object.assign(new Error('exhausted'), { code: 'SOURCE_EXHAUSTED' })), false)
  assert.equal(shouldSkipSourceAfterError(Object.assign(new Error('range'), { code: 'RANGE_RESET' })), false)
  assert.equal(shouldSkipSourceAfterError(Object.assign(new Error('fake'), { code: 'FAKE_LOSSLESS' })), true)
  assert.equal(shouldSkipSourceAfterError(new SafeHttpUrlError('禁止访问内网 IP')), true)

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
  setDownloadUrlValidatorForTest(allowLocalBase(cdnBase))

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

    // 场景 A：src_exhaust 报「所有后端均失败（共9个）」→ 仅调 1 次，立刻同平台切 src_good 成功且零跨平台搜索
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
    assert.equal(calls.filter((c) => c.src === 'src_exhaust').length, 1)
    assert.equal(crossPlatformSearchCount, 0)

    // 场景 B：动态健康提权生效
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
    assert.deepEqual(calls.map((c) => `${c.src}|${c.plat}`), ['src_good|tx'])
    assert.equal(crossPlatformSearchCount, 0)

    // 场景 C：原平台全源失败 → 进入阶段二跨平台补源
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
    assert.equal(seq3[0].endsWith('|tx'), true)
    assert.equal(seq3[1].endsWith('|tx'), true)
    assert.ok(seq3.slice(2).every((k) => k.endsWith('|wy')))
    assert.equal(new Set(seq3).size, seq3.length)
    assert.ok(crossPlatformSearchCount >= 1)

    // 场景 D：流传输中途断流保留 .part 断点续传并重试成功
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
    assert.equal(flakyRangeResumed, true)
    assert.ok(fs.statSync(row4.file_path).size >= validFlacPayload.length)
  } finally {
    console.warn = origConsoleWarn
    setDownloadUrlValidatorForTest(null)
    try { unloadSource('src_exhaust') } catch {}
    try { unloadSource('src_good') } catch {}
    await closeServer(cdnSrv)
  }
})

test('LH-13 #6 (HOST-LH13-001 & #003): 锁源与临时尝试分离、原/跨平台暂停重启恢复（保留同源续传且可换源）、floor+replacePath 跨平台失败还原', async () => {
  clearDownloadSourceHealth()
  const openSlowResponses = new Set()
  const rangeRequests = []
  let stallOnceKeys = new Set()
  let failKeys = new Set()
  let stallReachedCallback = null

  const cdnSrv = http.createServer((req, res) => {
    const reqUrl = String(req.url || '')
    const range = String(req.headers.range || '')
    const isProbe = range.startsWith('bytes=0-')
    const m = reqUrl.match(/^\/track\/([^/]+)\/([^/]+)\/([^/?]+)\.flac/)
    if (!m) {
      res.writeHead(404)
      res.end()
      return
    }
    const [, srcId, plat, songKey] = m
    const key = `${srcId}|${plat}|${songKey}`

    if (failKeys.has(key)) {
      res.writeHead(404)
      res.end()
      return
    }

    if (isProbe) {
      res.writeHead(206, {
        'Content-Type': 'audio/flac',
        'Content-Range': `bytes 0-65535/${validFlacPayload.length}`,
        'Content-Length': '65536',
      })
      res.end(validFlacPayload.subarray(0, 65536))
      return
    }

    rangeRequests.push({ srcId, plat, songKey, range: range || 'NO_RANGE' })

    if (!range && stallOnceKeys.has(key)) {
      stallOnceKeys.delete(key)
      res.writeHead(200, {
        'Content-Type': 'audio/flac',
        'Content-Length': String(validFlacPayload.length),
        'Accept-Ranges': 'bytes',
      })
      res.write(validFlacPayload.subarray(0, 64 * 1024))
      openSlowResponses.add(res)
      req.on('close', () => openSlowResponses.delete(res))
      if (stallReachedCallback) {
        const cb = stallReachedCallback
        stallReachedCallback = null
        setTimeout(cb, 30)
      }
      return
    }

    const rm = /^bytes=(\d+)-$/.exec(range)
    const start = rm ? Number(rm[1]) : 0
    const slice = validFlacPayload.subarray(start)
    res.writeHead(start > 0 ? 206 : 200, {
      'Content-Type': 'audio/flac',
      ...(start > 0 ? { 'Content-Range': `bytes ${start}-${validFlacPayload.length - 1}/${validFlacPayload.length}` } : {}),
      'Content-Length': String(slice.length),
      'Accept-Ranges': 'bytes',
    })
    res.end(slice)
  })
  const cdnBase = await listenServer(cdnSrv)
  setDownloadUrlValidatorForTest(allowLocalBase(cdnBase))

  bindOnlineMedia({
    AVAILABLE_SOURCES: {
      tx: { name: 'QQ音乐' },
      wy: { name: '网易云' },
    },
    searchMusic: async (keyword, source) => {
      if (source === 'wy') {
        if (keyword.includes('CrossPauseSame')) {
          return { list: [{ name: 'CrossPauseSame', singer: 'ArtistP', source: 'wy', songId: 'wy_cp_same', duration: 180 }] }
        }
        if (keyword.includes('CrossPauseFallback')) {
          return { list: [{ name: 'CrossPauseFallback', singer: 'ArtistQ', source: 'wy', songId: 'wy_cp_fb', duration: 180 }] }
        }
        if (keyword.includes('FloorReplaceFail')) {
          return { list: [{ name: 'FloorReplaceFail', singer: 'ArtistF', source: 'wy', songId: 'wy_floor_fail', duration: 180 }] }
        }
      }
      return { list: [] }
    },
    getLyric: async () => ({ lyric: '', tlyric: '', rlyric: '', ylyric: '' }),
    getPic: async () => '',
  })

  const makeSourceScript = (sid) => `
    const { EVENT_NAMES, on, send } = globalThis.lx
    on(EVENT_NAMES.request, ({ action, source, info }) => {
      if (action === 'musicUrl') {
        const id = String(info?.musicInfo?.songId || '')
        if (source === 'tx' && (id === 'tx_cp_same' || id === 'tx_cp_fb' || id === 'tx_floor_fail')) {
          return Promise.reject(new Error('所有后端均失败（共2个）'))
        }
        return Promise.resolve('${cdnBase}/track/${sid}/' + source + '/' + id + '.flac')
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
    await loadSource('src_p1', makeSourceScript('src_p1'))
    await loadSource('src_p2', makeSourceScript('src_p2'))
    setGlobalDefaultSourceIds(['src_p1', 'src_p2'])

    // 6a) 原平台暂停 → 恢复：绝不写入 meta.lockedSourceApiId，恢复后保留同源 Range 续传完成
    rangeRequests.length = 0
    stallOnceKeys = new Set(['src_p1|tx|orig_pause_same'])
    const stall6a = new Promise((resolve) => { stallReachedCallback = resolve })
    const { added: [id6a] } = enqueueDownloadTasks(testUser.id, [{
      name: 'OrigPauseSame',
      singer: 'ArtistA',
      source: 'tx',
      songId: 'orig_pause_same',
      quality: 'flac',
      duration: 180,
    }])
    await stall6a
    assert.equal(pauseTask(id6a), true)
    await waitFor(() => getDB().prepare('SELECT status FROM download_tasks WHERE id = ?').get(id6a)?.status === 'paused')
    const pausedMeta6a = JSON.parse(getDB().prepare('SELECT meta FROM download_tasks WHERE id = ?').get(id6a).meta || '{}')
    assert.equal(pausedMeta6a.lockedSourceApiId || '', '', 'scheduler must NEVER persist temporary candidate to meta.lockedSourceApiId')
    assert.equal(pausedMeta6a.activeAttemptSourceId, 'src_p1')

    assert.equal(resumeTask(id6a), true)
    const done6a = await waitFor(() => {
      const r = getDB().prepare('SELECT * FROM download_tasks WHERE id = ?').get(id6a)
      return r?.status === 'completed' || r?.status === 'error' ? r : null
    })
    assert.equal(done6a.status, 'completed', `6a failed: ${done6a.error}`)
    assert.ok(
      rangeRequests.some((r) => r.srcId === 'src_p1' && r.plat === 'tx' && r.songKey === 'orig_pause_same' && r.range.startsWith('bytes=65536-')),
      `expected same-source Range resume on src_p1, got ${JSON.stringify(rangeRequests)}`,
    )

    // 6b) 原平台优雅停机重启后原尝试源失效：不被锁死在 src_p1，自动切换至 src_p2 完成
    rangeRequests.length = 0
    stallOnceKeys = new Set(['src_p1|tx|orig_reboot_fb'])
    const stall6b = new Promise((resolve) => { stallReachedCallback = resolve })
    const { added: [id6b] } = enqueueDownloadTasks(testUser.id, [{
      name: 'OrigRebootFallback',
      singer: 'ArtistB',
      source: 'tx',
      songId: 'orig_reboot_fb',
      quality: 'flac',
      duration: 180,
    }])
    await stall6b
    await shutdownDownloadQueue({ timeoutMs: 1500 })
    const midMeta6b = JSON.parse(getDB().prepare('SELECT meta FROM download_tasks WHERE id = ?').get(id6b).meta || '{}')
    assert.equal(midMeta6b.lockedSourceApiId || '', '', 'shutdown must leave meta.lockedSourceApiId unset')
    assert.equal(midMeta6b.activeAttemptSourceId, 'src_p1')

    // 重启前让 src_p1 失效，模拟重启后原尝试源不可用
    failKeys = new Set(['src_p1|tx|orig_reboot_fb'])
    initDownloadQueue({ deferPump: true })
    markDownloadQueueBootReady()
    const done6b = await waitFor(() => {
      const r = getDB().prepare('SELECT * FROM download_tasks WHERE id = ?').get(id6b)
      return r?.status === 'completed' || r?.status === 'error' ? r : null
    })
    assert.equal(done6b.status, 'completed', `6b reboot fallback failed: ${done6b.error}`)
    assert.ok(
      rangeRequests.some((r) => r.srcId === 'src_p2' && r.plat === 'tx' && r.songKey === 'orig_reboot_fb'),
      `expected fallback to src_p2 after src_p1 failed post-reboot, got ${JSON.stringify(rangeRequests)}`,
    )

    // 6c) 跨平台中途暂停 → 恢复：保留原曲身份快照，恢复后优先在跨平台同源续传完成
    clearDownloadSourceHealth()
    failKeys = new Set()
    rangeRequests.length = 0
    stallOnceKeys = new Set(['src_p1|wy|wy_cp_same'])
    const stall6c = new Promise((resolve) => { stallReachedCallback = resolve })
    const { added: [id6c] } = enqueueDownloadTasks(testUser.id, [{
      name: 'CrossPauseSame',
      singer: 'ArtistP',
      source: 'tx',
      songId: 'tx_cp_same',
      quality: 'flac',
      duration: 180,
    }])
    await stall6c
    assert.equal(pauseTask(id6c), true)
    await waitFor(() => getDB().prepare('SELECT status FROM download_tasks WHERE id = ?').get(id6c)?.status === 'paused')
    const pausedRow6c = getDB().prepare('SELECT * FROM download_tasks WHERE id = ?').get(id6c)
    const pausedMeta6c = JSON.parse(pausedRow6c.meta || '{}')
    assert.equal(pausedRow6c.source, 'wy')
    assert.equal(pausedMeta6c.lockedSourceApiId || '', '')
    assert.equal(pausedMeta6c.activeAttemptSourceId, 'src_p1')
    assert.equal(pausedMeta6c.originalTrackIdentity?.source, 'tx')
    assert.equal(pausedMeta6c.originalTrackIdentity?.songId, 'tx_cp_same')

    assert.equal(resumeTask(id6c), true)
    const done6c = await waitFor(() => {
      const r = getDB().prepare('SELECT * FROM download_tasks WHERE id = ?').get(id6c)
      return r?.status === 'completed' || r?.status === 'error' ? r : null
    })
    assert.equal(done6c.status, 'completed', `6c failed: ${done6c.error}`)
    assert.ok(
      rangeRequests.some((r) => r.srcId === 'src_p1' && r.plat === 'wy' && r.songKey === 'wy_cp_same' && r.range.startsWith('bytes=65536-')),
      `expected cross-platform Range resume on src_p1|wy, got ${JSON.stringify(rangeRequests)}`,
    )

    // 6d) 跨平台优雅停机重启后原尝试源失效：仍能切换到跨平台其余激活源 src_p2 完成
    clearDownloadSourceHealth()
    failKeys = new Set()
    rangeRequests.length = 0
    stallOnceKeys = new Set(['src_p1|wy|wy_cp_fb'])
    const stall6d = new Promise((resolve) => { stallReachedCallback = resolve })
    const { added: [id6d] } = enqueueDownloadTasks(testUser.id, [{
      name: 'CrossPauseFallback',
      singer: 'ArtistQ',
      source: 'tx',
      songId: 'tx_cp_fb',
      quality: 'flac',
      duration: 180,
    }])
    await stall6d
    await shutdownDownloadQueue({ timeoutMs: 1500 })
    failKeys = new Set(['src_p1|wy|wy_cp_fb'])
    initDownloadQueue({ deferPump: true })
    markDownloadQueueBootReady()
    const done6d = await waitFor(() => {
      const r = getDB().prepare('SELECT * FROM download_tasks WHERE id = ?').get(id6d)
      return r?.status === 'completed' || r?.status === 'error' ? r : null
    })
    assert.equal(done6d.status, 'completed', `6d cross-platform reboot fallback failed: ${done6d.error}`)
    assert.ok(
      rangeRequests.some((r) => r.srcId === 'src_p2' && r.plat === 'wy' && r.songKey === 'wy_cp_fb'),
      `expected cross-platform fallback to src_p2|wy, got ${JSON.stringify(rangeRequests)}`,
    )

    // 6e) replacePath + qualityPolicy: 'floor' 跨平台全部失败：原曲库文件完好、任务身份干净还原回原始 tx 且无残留临时锁
    clearDownloadSourceHealth()
    const existingLossyFile = path.join(musicRoot, 'ArtistF - FloorReplaceFail.mp3')
    fs.writeFileSync(existingLossyFile, fakeMp3Payload.subarray(0, 4096))
    failKeys = new Set(['src_p1|wy|wy_floor_fail', 'src_p2|wy|wy_floor_fail'])
    const { added: [id6e] } = enqueueDownloadTasks(testUser.id, [{
      name: 'FloorReplaceFail',
      singer: 'ArtistF',
      source: 'tx',
      songId: 'tx_floor_fail',
      quality: 'flac',
      qualityPolicy: 'floor',
      qualityFloor: 'flac',
      replacePath: existingLossyFile,
      duration: 180,
    }])
    const done6e = await waitFor(() => {
      const r = getDB().prepare('SELECT * FROM download_tasks WHERE id = ?').get(id6e)
      return r?.status === 'completed' || r?.status === 'error' ? r : null
    })
    assert.equal(done6e.status, 'error', 'floor=flac with all sources failing must stop as error without downgrading')
    const meta6e = JSON.parse(done6e.meta || '{}')
    assert.equal(done6e.source, 'tx', 'DB source must be restored to original platform tx after cross-platform exhaustion')
    assert.equal(meta6e.source, 'tx')
    assert.equal(meta6e.songId, 'tx_floor_fail', 'original songId must be restored')
    assert.equal(meta6e.lockedSourceApiId || '', '')
    assert.equal(meta6e.activeAttemptSourceId || '', '')
    assert.equal(meta6e.originalTrackIdentity, undefined)
    assert.equal(fs.existsSync(existingLossyFile), true, 'replacePath original file must remain intact on failed upgrade')
  } finally {
    for (const res of openSlowResponses) {
      try { res.destroy() } catch {}
    }
    openSlowResponses.clear()
    setDownloadUrlValidatorForTest(null)
    try { unloadSource('src_p1') } catch {}
    try { unloadSource('src_p2') } catch {}
    await closeServer(cdnSrv)
  }
})
