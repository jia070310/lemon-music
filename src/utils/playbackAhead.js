/**
 * 播放超前缓冲：后台全速拉流，目标始终远超播放头。
 * 例：播到 1s → 缓冲目标约 30s；播到 15s → 约 60s；能提前下完则下完。
 */

/** @param {number} currentTime @param {number} [duration] */
export function targetBufferedEndSec(currentTime, duration = 0) {
  const t = Math.max(0, Number(currentTime) || 0)
  const dur = Math.max(0, Number(duration) || 0)
  // t=0→30, t=1→32, t=15→60；并保证至少超前 30 秒
  let target = Math.max(t + 30, t * 2 + 30)
  if (dur > 0) target = Math.min(dur, target)
  return target
}

function guessBytesPerSec(quality = '', mime = '') {
  const q = String(quality || '').toLowerCase()
  const m = String(mime || '').toLowerCase()
  if (/flac|ape|wav|aiff|dsd|dsf|dff/.test(q) || /flac|wav|aiff/.test(m)) return 150000 // ~1.2Mbps，本地 FLAC 估时更稳
  if (/hires|24bit|atmos/.test(q)) return 120000
  if (/320/.test(q)) return 40000
  if (/192/.test(q)) return 24000
  if (/128|96|64/.test(q)) return 16000
  if (/m4a|aac|mp4/.test(m)) return 24000
  return 28000 // 默认约 224kbps
}

/**
 * @param {object} opts
 * @param {string} opts.url
 * @param {AbortSignal} [opts.signal]
 * @param {string} [opts.mime]
 * @param {string} [opts.quality]
 * @param {() => number} [opts.getCurrentTime]
 * @param {() => number} [opts.getDuration]
 * @param {(info: { received: number, total: number, estimatedSec: number, complete: boolean, blobUrl: string }) => void} [opts.onProgress]
 * @param {(blobUrl: string, meta: { mime: string, complete: boolean }) => void} [opts.onPromote]
 */
export function startPlaybackAheadPrefetch(opts = {}) {
  const url = String(opts.url || '').trim()
  if (!url || /^(blob:|data:)/i.test(url)) {
    return { stop() {}, getEstimatedSec: () => 0, isComplete: () => false, getBlobUrl: () => '' }
  }

  const ac = new AbortController()
  const onAbort = () => ac.abort()
  if (opts.signal) {
    if (opts.signal.aborted) ac.abort()
    else opts.signal.addEventListener('abort', onAbort, { once: true })
  }

  const chunks = []
  let received = 0
  let total = 0
  let mime = String(opts.mime || '').trim()
  let blobUrl = ''
  /** @type {string[]} */
  const blobUrls = []
  let complete = false
  let stopped = false
  let promoteTimer = null
  let lastPromoteBytes = 0
  let promoteCount = 0

  const bytesPerSec = guessBytesPerSec(opts.quality, mime)

  const estimatedSec = () => {
    if (total > 0) {
      const dur = Number(opts.getDuration?.()) || 0
      if (dur > 0) return dur * (received / total)
    }
    return received / bytesPerSec
  }

  const revokeAllBlobs = (keepUrl = '') => {
    const keep = String(keepUrl || '')
    for (const u of blobUrls) {
      if (keep && u === keep) continue
      try { URL.revokeObjectURL(u) } catch {}
    }
    blobUrls.length = 0
    if (keep) blobUrls.push(keep)
    blobUrl = keep || ''
  }

  const rebuildBlob = () => {
    if (!chunks.length) return ''
    // 不立刻 revoke 上一版：可能仍在 audio.src 上播；stop 时再统一清理
    blobUrl = URL.createObjectURL(new Blob(chunks, { type: mime || 'audio/mpeg' }))
    blobUrls.push(blobUrl)
    return blobUrl
  }

  const emitProgress = () => {
    opts.onProgress?.({
      received,
      total,
      estimatedSec: estimatedSec(),
      complete,
      blobUrl,
    })
  }

  const maybePromote = (force = false) => {
    if (stopped || !chunks.length) return
    const t = Number(opts.getCurrentTime?.()) || 0
    const dur = Number(opts.getDuration?.()) || 0
    const est = estimatedSec()
    const target = targetBufferedEndSec(t, dur)
    // 完整文件：立刻提升；或已攒够目标且比上次提升又多下了一截
    const grewEnough = received - lastPromoteBytes >= 256 * 1024
    const readyForTarget = est >= Math.min(target, dur > 0 ? dur : target)
    if (!force && !complete && !(readyForTarget && (promoteCount === 0 || grewEnough))) return
    if (!force && !complete && est < Math.max(24, t + 18)) return

    const urlNow = rebuildBlob()
    if (!urlNow) return
    lastPromoteBytes = received
    promoteCount += 1
    opts.onPromote?.(urlNow, { mime: mime || 'audio/mpeg', complete })
  }

  const schedulePromoteCheck = () => {
    if (promoteTimer || stopped) return
    promoteTimer = setTimeout(() => {
      promoteTimer = null
      maybePromote(false)
      if (!stopped && !complete) schedulePromoteCheck()
    }, 1200)
  }

  ;(async () => {
    try {
      const res = await fetch(url, {
        method: 'GET',
        credentials: 'include',
        signal: ac.signal,
        cache: 'no-store',
      })
      if (!res.ok) throw new Error(`prefetch ${res.status}`)
      const ct = res.headers.get('content-type')?.split(';')[0]?.trim() || ''
      if (ct && !/^text\/|application\/json/i.test(ct)) mime = ct
      total = Number(res.headers.get('content-length')) || 0

      if (!res.body || !res.body.getReader) {
        const buf = await res.arrayBuffer()
        if (stopped) return
        chunks.push(new Uint8Array(buf))
        received = buf.byteLength
        if (!total) total = received
        complete = true
        emitProgress()
        maybePromote(true)
        return
      }

      const reader = res.body.getReader()
      schedulePromoteCheck()
      while (!stopped) {
        const { done, value } = await reader.read()
        if (done) break
        if (!value?.byteLength) continue
        chunks.push(value)
        received += value.byteLength
        emitProgress()
        // 达到当前目标时尽早提升到 blob，避免贴着缓冲尾巴才拉下一段
        const t = Number(opts.getCurrentTime?.()) || 0
        const dur = Number(opts.getDuration?.()) || 0
        if (estimatedSec() >= targetBufferedEndSec(t, dur)) maybePromote(false)
      }
      if (stopped) return
      complete = true
      emitProgress()
      maybePromote(true)
    } catch (e) {
      if (ac.signal.aborted || e?.name === 'AbortError') return
      // 预取失败不影响当前原生流播放
    }
  })()

  return {
    stop(keepUrl = '') {
      stopped = true
      if (promoteTimer) {
        clearTimeout(promoteTimer)
        promoteTimer = null
      }
      try { ac.abort() } catch {}
      if (opts.signal) opts.signal.removeEventListener('abort', onAbort)
      revokeAllBlobs(keepUrl)
      chunks.length = 0
    },
    getEstimatedSec: () => estimatedSec(),
    isComplete: () => complete,
    getBlobUrl: () => blobUrl,
    /** 缓冲告急时强制用已下载数据提升一次 */
    forcePromote() {
      maybePromote(true)
    },
    /** 供 UI：预取进度与原生缓冲取较大值 */
    mergeBufferedEnd(nativeEnd, duration) {
      const est = estimatedSec()
      const dur = Math.max(0, Number(duration) || 0)
      const capped = dur > 0 ? Math.min(dur, est) : est
      return Math.max(Number(nativeEnd) || 0, capped)
    },
  }
}
