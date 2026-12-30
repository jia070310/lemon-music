import { api } from '../api.js'

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * 启动后台探针后轮询 /source/probe，直到 running=false 或超时。
 * @param {{ onTick?: (status: any) => void, timeoutMs?: number, intervalMs?: number }} [opts]
 */
export async function waitForSourceProbeIdle(opts = {}) {
  const timeoutMs = Math.max(10_000, Number(opts.timeoutMs) || 150_000)
  const intervalMs = Math.max(400, Number(opts.intervalMs) || 1200)
  const onTick = typeof opts.onTick === 'function' ? opts.onTick : null
  const startedAt = Date.now()
  let last = null

  while (Date.now() - startedAt < timeoutMs) {
    last = await api.source.probeStatus()
    onTick?.(last)
    if (!last?.running) return last
    const progress = last?.progress
    // 有进度时略加快刷新；无进度保持默认间隔
    const wait = progress && progress.total > 0 ? Math.min(intervalMs, 900) : intervalMs
    await sleep(wait)
  }

  const err = new Error('检测仍在进行或已超时，请稍后刷新查看结果')
  err.code = 'PROBE_WAIT_TIMEOUT'
  err.lastStatus = last
  throw err
}
