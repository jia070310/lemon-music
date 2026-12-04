import { spawn } from 'child_process'
import { detectImageMime } from './fetchPic.js'
import { resolveFfmpegBin } from './apePlay.js'

/**
 * Subsonic 客户端（尤其音流）对 webp 封面兼容差；统一尽量转成 JPEG。
 * @param {{ buffer: Buffer, mime?: string } | null} cover
 * @returns {Promise<{ buffer: Buffer, mime: string } | null>}
 */
export async function ensureSubsonicCoverJpeg(cover) {
  if (!cover?.buffer?.length) return null
  const mime = String(cover.mime || detectImageMime(cover.buffer) || 'image/jpeg').toLowerCase()
  if (mime === 'image/jpeg' || mime === 'image/jpg') {
    return { buffer: cover.buffer, mime: 'image/jpeg' }
  }
  // png/gif 多数客户端能显示；webp/avif 优先转 jpeg
  if (mime === 'image/png' || mime === 'image/gif') {
    return { buffer: cover.buffer, mime }
  }

  try {
    const bin = await resolveFfmpegBin()
    if (!bin) return { buffer: cover.buffer, mime }
    const out = await ffmpegBufferToJpeg(bin, cover.buffer)
    if (out?.length) return { buffer: out, mime: 'image/jpeg' }
  } catch {
    /* keep original */
  }
  return { buffer: cover.buffer, mime }
}

function ffmpegBufferToJpeg(bin, input) {
  return new Promise((resolve) => {
    const chunks = []
    const child = spawn(bin, [
      '-hide_banner',
      '-loglevel', 'error',
      '-i', 'pipe:0',
      '-frames:v', '1',
      '-f', 'image2',
      '-c:v', 'mjpeg',
      '-q:v', '3',
      'pipe:1',
    ], { windowsHide: true })
    let settled = false
    const done = (buf) => {
      if (settled) return
      settled = true
      resolve(buf)
    }
    child.stdout.on('data', (c) => chunks.push(c))
    child.on('error', () => done(null))
    child.on('close', (code) => {
      if (code === 0 && chunks.length) done(Buffer.concat(chunks))
      else done(null)
    })
    try {
      child.stdin.end(input)
    } catch {
      done(null)
    }
    setTimeout(() => {
      try { child.kill('SIGKILL') } catch { /* ignore */ }
      done(null)
    }, 8000)
  })
}
