import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { readMetaLite, readEmbeddedCover } from '../meta.js'

/** 构造 FLAC 元数据块（STREAMINFO + VORBIS_COMMENT + PICTURE），不含真实音频帧 */
function buildFlacBuffer({ title = '测试曲', withPicture = true } = {}) {
  const blocks = []
  const streamInfo = Buffer.alloc(34)
  blocks.push({ type: 0, data: streamInfo })

  const vendor = Buffer.from('test-vendor')
  const comments = [`TITLE=${title}`, 'ARTIST=测试歌手']
  const parts = [Buffer.alloc(4), vendor, Buffer.alloc(4)]
  parts[0].writeUInt32LE(vendor.length)
  parts[2].writeUInt32LE(comments.length)
  for (const c of comments) {
    const b = Buffer.from(c, 'utf8')
    const len = Buffer.alloc(4)
    len.writeUInt32LE(b.length)
    parts.push(len, b)
  }
  blocks.push({ type: 4, data: Buffer.concat(parts) })

  if (withPicture) {
    // JPEG 头（SOI + APP0），仅用于封面字节探测
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00])
    const mime = Buffer.from('image/jpeg')
    const head = Buffer.alloc(32 + mime.length)
    let off = 0
    head.writeUInt32BE(3, off); off += 4
    head.writeUInt32BE(mime.length, off); off += 4
    mime.copy(head, off); off += mime.length
    head.writeUInt32BE(0, off); off += 4
    head.writeUInt32BE(16, off); off += 4
    head.writeUInt32BE(16, off); off += 4
    head.writeUInt32BE(24, off); off += 4
    head.writeUInt32BE(0, off); off += 4
    head.writeUInt32BE(jpeg.length, off)
    blocks.push({ type: 6, data: Buffer.concat([head, jpeg]) })
  }

  const out = [Buffer.from('fLaC')]
  blocks.forEach((b, i) => {
    const last = i === blocks.length - 1
    const h = Buffer.alloc(4)
    h[0] = (last ? 0x80 : 0) | b.type
    h[1] = (b.data.length >> 16) & 0xff
    h[2] = (b.data.length >> 8) & 0xff
    h[3] = b.data.length & 0xff
    out.push(h, b.data)
  })
  out.push(Buffer.alloc(64, 0)) // 占位音频字节
  return Buffer.concat(out)
}

/** 在 FLAC 前塞一个只含 APIC 封面的 ID3v2.3 标签（部分音源/工具会这样产生文件） */
function prependId3v23Apic(flacBuf) {
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46])
  const frameBody = Buffer.concat([
    Buffer.from([0x00]), // encoding latin1
    Buffer.from('image/jpeg'), Buffer.from([0x00]),
    Buffer.from([0x03]), // front cover
    Buffer.from([0x00]), // description 终止
    jpeg,
  ])
  const frameHeader = Buffer.alloc(10)
  frameHeader.write('APIC', 0, 'ascii')
  frameHeader.writeUInt32BE(frameBody.length, 4)
  const frame = Buffer.concat([frameHeader, frameBody])
  const tagSize = frame.length
  const header = Buffer.from([
    0x49, 0x44, 0x33, 0x03, 0x00, 0x00,
    (tagSize >> 21) & 0x7f, (tagSize >> 14) & 0x7f, (tagSize >> 7) & 0x7f, tagSize & 0x7f,
  ])
  return Buffer.concat([header, frame, flacBuf])
}

function withTempFile(buf, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lemon-flac-id3-'))
  const file = path.join(dir, 'sample.flac')
  fs.writeFileSync(file, buf)
  return Promise.resolve()
    .then(() => fn(file))
    .finally(() => {
      try { fs.rmSync(dir, { recursive: true, force: true }) } catch {}
    })
}

test('FLAC 前置 ID3v2（仅 APIC）时轻量读取仍识别内嵌封面并读到 Vorbis 标签', async () => {
  const buf = prependId3v23Apic(buildFlacBuffer({ title: '不知所措' }))
  await withTempFile(buf, async (file) => {
    const meta = await readMetaLite(file)
    assert.equal(meta.hasPicture, true)
    assert.equal(meta.title, '不知所措')
    assert.equal(meta.artist, '测试歌手')
  })
})

test('标准 FLAC 读取不受影响', async () => {
  await withTempFile(buildFlacBuffer({ title: '普通曲目' }), async (file) => {
    const meta = await readMetaLite(file)
    assert.equal(meta.hasPicture, true)
    assert.equal(meta.title, '普通曲目')
    const cover = await readEmbeddedCover(file)
    assert.ok(cover?.buffer?.length)
  })
})

test('FLAC 前置 ID3v2 且自身无 PICTURE 块时，能从前置 ID3 提取封面', async () => {
  const buf = prependId3v23Apic(buildFlacBuffer({ title: '仅ID3有封面', withPicture: false }))
  await withTempFile(buf, async (file) => {
    const lite = await readMetaLite(file)
    assert.equal(lite.hasPicture, true)
    const cover = await readEmbeddedCover(file)
    assert.ok(cover?.buffer?.length)
    assert.equal(cover.mime, 'image/jpeg')
  })
})
