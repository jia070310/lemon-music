<template>
  <canvas
    ref="canvasRef"
    class="spectrum-canvas"
    :class="[`mode-${mode}`, `style-${vizStyle}`]"
    aria-hidden="true"
  />
</template>

<script setup>
import { onMounted, onUnmounted, ref, watch } from 'vue'
import { getAnalyser, getFrequencyData, isPaused, scheduleAudioAnalyserRefresh } from '../stores/player.js'

const props = defineProps({
  /** @type {'full' | 'bar'} */
  mode: { type: String, default: 'full' },
  /** @type {'classic' | 'ambient'} ambient = 分段彩虹彩条 */
  vizStyle: { type: String, default: 'classic' },
  active: { type: Boolean, default: true },
})

const canvasRef = ref(null)
let rafId = 0
let idlePhase = 0
let analyserRetryTick = 0
let silentAnalyserFrames = 0
/** @type {number[] | null} */
let prevHeights = null
/** @type {Uint8Array | null} */
let freqBuf = null
let resizeObserver = null

function isBlocks() {
  return props.vizStyle === 'ambient'
}

function resizeCanvas() {
  const canvas = canvasRef.value
  if (!canvas) return
  const parent = canvas.parentElement
  if (!parent) return
  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  const w = parent.clientWidth || 1
  const h = parent.clientHeight || 1
  canvas.width = Math.floor(w * dpr)
  canvas.height = Math.floor(h * dpr)
  canvas.style.width = `${w}px`
  canvas.style.height = `${h}px`
  const ctx = canvas.getContext('2d')
  if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
}

function barCountForMode(width = 0) {
  if (isBlocks()) {
    const isBar = props.mode === 'bar'
    // 参考图块较宽（约 2.5:1），条数不宜过密
    const targetBar = isBar ? 6 : 10
    const gap = isBar ? 2 : 4
    if (width > 0) {
      const n = Math.floor((width + gap) / (targetBar + gap))
      return Math.max(isBar ? 32 : 24, Math.min(isBar ? 96 : 64, n))
    }
    return isBar ? 48 : 40
  }
  return props.mode === 'bar' ? 96 : 64
}

function buildIdleHeights(count) {
  idlePhase += isBlocks() ? 0.038 : 0.045
  const heights = new Array(count)
  for (let i = 0; i < count; i++) {
    const t = i / count
    const wave =
      0.35 * Math.sin(idlePhase + t * Math.PI * 2.2) +
      0.22 * Math.sin(idlePhase * 1.4 + t * Math.PI * 4.1) +
      0.18 * Math.sin(idlePhase * 0.7 + t * Math.PI * 1.3)
    const base = isBlocks() ? 0.32 : 0.28
    heights[i] = Math.max(0.06, base + wave * (isBlocks() ? 0.4 : 0.35))
  }
  return heights
}

function smoothHeights(next, count) {
  if (!prevHeights || prevHeights.length !== count) {
    prevHeights = next.slice()
    return next
  }
  const keep = isBlocks() ? 0.18 : 0.22
  const take = 1 - keep
  for (let i = 0; i < count; i++) {
    prevHeights[i] = prevHeights[i] * keep + next[i] * take
  }
  return prevHeights
}

function decayHeights(count) {
  if (!prevHeights || prevHeights.length !== count) {
    return new Array(count).fill(0.05)
  }
  for (let i = 0; i < count; i++) {
    prevHeights[i] *= 0.88
    if (prevHeights[i] < 0.04) prevHeights[i] = 0.04
  }
  return prevHeights
}

function sampleHeights(count) {
  const analyser = getAnalyser()
  if (!analyser || isPaused.value) {
    if (!isPaused.value) {
      analyserRetryTick++
      if (analyserRetryTick % 24 === 0) scheduleAudioAnalyserRefresh()
      return decayHeights(count)
    }
    return buildIdleHeights(count)
  }
  analyserRetryTick = 0

  if (!freqBuf || freqBuf.length !== analyser.frequencyBinCount) {
    freqBuf = new Uint8Array(analyser.frequencyBinCount)
  }
  getFrequencyData(freqBuf)

  let peak = 0
  for (let i = 0; i < freqBuf.length; i++) {
    if (freqBuf[i] > peak) peak = freqBuf[i]
  }
  if (peak === 0) {
    silentAnalyserFrames++
    const silentLimit = /iPhone|iPad|iPod/i.test(navigator.userAgent || '') ? 90 : 45
    if (silentAnalyserFrames > silentLimit) {
      silentAnalyserFrames = 0
      scheduleAudioAnalyserRefresh()
    }
    return decayHeights(count)
  }
  silentAnalyserFrames = 0

  const usable = Math.floor(freqBuf.length * (isBlocks() ? 0.78 : 0.82))
  const heights = new Array(count)
  for (let i = 0; i < count; i++) {
    const start = Math.floor((i / count) * usable)
    const end = Math.floor(((i + 1) / count) * usable)
    let sum = 0
    let max = 0
    let n = 0
    for (let j = start; j < Math.max(end, start + 1); j++) {
      sum += freqBuf[j]
      if (freqBuf[j] > max) max = freqBuf[j]
      n++
    }
    const avg = (sum / Math.max(n, 1)) / 255
    const peakNorm = max / 255
    const mixed = avg * 0.55 + peakNorm * 0.45
    const boost = 0.72 + 0.28 * Math.sin((i / Math.max(count - 1, 1)) * Math.PI)
    const gain = isBlocks() ? 1.45 : 1.35
    heights[i] = Math.max(0.04, Math.min(1, mixed * gain * boost))
  }
  return smoothHeights(heights, count)
}

function drawFrame() {
  const canvas = canvasRef.value
  if (!canvas || !props.active) {
    rafId = requestAnimationFrame(drawFrame)
    return
  }
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    rafId = requestAnimationFrame(drawFrame)
    return
  }

  const w = canvas.clientWidth || 1
  const h = canvas.clientHeight || 1
  ctx.clearRect(0, 0, w, h)

  if (isBlocks()) {
    drawBlocks(ctx, w, h)
  } else {
    drawClassic(ctx, w, h)
  }

  rafId = requestAnimationFrame(drawFrame)
}

function drawClassic(ctx, w, h) {
  const count = barCountForMode()
  const heights = sampleHeights(count)
  const gap = props.mode === 'bar' ? 1 : 3
  const barW = props.mode === 'bar'
    ? Math.max(1, (w - gap * (count - 1)) / count)
    : Math.max(2, (w - gap * (count - 1)) / count)
  const mirror = props.mode === 'full'
  const baseline = mirror ? h * 0.58 : h * 0.92
  const maxUp = mirror ? h * 0.52 : h * 0.85
  const maxDown = mirror ? h * 0.28 : 0
  const radius = Math.min(barW / 2, props.mode === 'bar' ? 1 : 4)

  for (let i = 0; i < count; i++) {
    const x = i * (barW + gap)
    const amp = heights[i]
    const upH = Math.max(radius * 2, amp * maxUp)
    const t = i / Math.max(count - 1, 1)
    const color = classicBarColor(t, props.mode === 'bar' ? 0.55 : 0.95)

    ctx.fillStyle = color
    roundRect(ctx, x, baseline - upH, barW, upH, radius)
    ctx.fill()

    if (mirror && maxDown > 0) {
      const downH = Math.max(radius, upH * (maxDown / maxUp))
      ctx.fillStyle = classicBarColor(t, 0.28)
      roundRect(ctx, x, baseline + 2, barW, downH, radius)
      ctx.fill()
    }
  }
}

/**
 * 分段彩虹彩条（参照 LED 均衡器图）：
 * 紫→品红→粉→红→橙→黄→绿→青→蓝→靛蓝；每格圆角小块，底部更亮；下方镜像
 */
function drawBlocks(ctx, w, h) {
  const isBar = props.mode === 'bar'
  const gap = isBar ? 2 : 4
  const count = barCountForMode(w)
  const heights = sampleHeights(count)
  const barW = Math.max(2, (w - gap * (count - 1)) / count)
  const mirror = !isBar
  const baseline = mirror ? h * 0.58 : h * 0.94
  const maxUp = mirror ? h * 0.5 : h * 0.82
  const maxDown = mirror ? h * 0.26 : 0
  // 块宽高比约 2.5:1（横扁方块）
  const blockH = Math.max(2.2, Math.min(isBar ? 3.2 : 4.8, barW / 2.4))
  const blockGap = Math.max(1.2, blockH * 0.35)
  const radius = Math.min(barW * 0.22, blockH * 0.45, 2.2)

  for (let i = 0; i < count; i++) {
    const x = i * (barW + gap)
    const t = i / Math.max(count - 1, 1)
    const amp = heights[i]
    const upH = Math.max(blockH, amp * maxUp)
    const blocks = Math.max(1, Math.floor(upH / (blockH + blockGap)))
    const base = rainbowRgb(t)

    for (let b = 0; b < blocks; b++) {
      const y = baseline - (b + 1) * blockH - b * blockGap
      // 越靠近底部越亮、越饱和（参考图灯光感）
      const lit = 1 - (b / Math.max(blocks - 1, 1)) * 0.28
      drawLedBlock(ctx, x, y, barW, blockH, radius, base, lit, 1)
    }

    if (mirror && maxDown > 0) {
      const downBlocks = Math.max(1, Math.floor((upH * (maxDown / maxUp)) / (blockH + blockGap)))
      for (let b = 0; b < downBlocks; b++) {
        const fade = 0.28 * (1 - b / Math.max(downBlocks, 1))
        const y = baseline + 4 + b * (blockH + blockGap)
        const lit = 0.85 - b * 0.06
        drawLedBlock(ctx, x, y, barW, blockH, radius, base, lit, fade)
      }
    }
  }
}

function drawLedBlock(ctx, x, y, w, h, r, rgb, lit, alpha) {
  const c = shadeRgb(rgb, lit)
  const hi = shadeRgb(rgb, Math.min(1.35, lit * 1.18))
  const lo = shadeRgb(rgb, lit * 0.72)
  const grad = ctx.createLinearGradient(x, y, x, y + h)
  grad.addColorStop(0, `rgba(${hi.r}, ${hi.g}, ${hi.b}, ${alpha})`)
  grad.addColorStop(0.45, `rgba(${c.r}, ${c.g}, ${c.b}, ${alpha})`)
  grad.addColorStop(1, `rgba(${lo.r}, ${lo.g}, ${lo.b}, ${alpha})`)
  ctx.fillStyle = grad
  roundRect(ctx, x, y, w, h, r)
  ctx.fill()
}

function shadeRgb(rgb, factor) {
  if (factor >= 1) {
    const t = factor - 1
    return {
      r: Math.min(255, Math.round(rgb.r + (255 - rgb.r) * t)),
      g: Math.min(255, Math.round(rgb.g + (255 - rgb.g) * t)),
      b: Math.min(255, Math.round(rgb.b + (255 - rgb.b) * t)),
    }
  }
  return {
    r: Math.max(0, Math.round(rgb.r * factor)),
    g: Math.max(0, Math.round(rgb.g * factor)),
    b: Math.max(0, Math.round(rgb.b * factor)),
  }
}

/** 参考图配色：紫 → 品红 → 粉 → 红 → 橙 → 黄 → 绿 → 青 → 蓝 → 靛蓝 */
function rainbowRgb(t) {
  const stops = [
    { t: 0, r: 148, g: 58, b: 255 },
    { t: 0.08, r: 186, g: 48, b: 255 },
    { t: 0.16, r: 232, g: 40, b: 220 },
    { t: 0.24, r: 255, g: 40, b: 160 },
    { t: 0.32, r: 255, g: 36, b: 90 },
    { t: 0.4, r: 255, g: 64, b: 48 },
    { t: 0.48, r: 255, g: 120, b: 28 },
    { t: 0.55, r: 255, g: 186, b: 24 },
    { t: 0.62, r: 250, g: 230, b: 40 },
    { t: 0.7, r: 120, g: 230, b: 40 },
    { t: 0.78, r: 40, g: 220, b: 70 },
    { t: 0.86, r: 32, g: 210, b: 220 },
    { t: 0.93, r: 40, g: 130, b: 255 },
    { t: 1, r: 36, g: 48, b: 210 },
  ]
  let a = stops[0]
  let b = stops[stops.length - 1]
  for (let i = 0; i < stops.length - 1; i++) {
    if (t >= stops[i].t && t <= stops[i + 1].t) {
      a = stops[i]
      b = stops[i + 1]
      break
    }
  }
  const span = Math.max(b.t - a.t, 1e-6)
  const u = Math.max(0, Math.min(1, (t - a.t) / span))
  return {
    r: Math.round(lerp(a.r, b.r, u)),
    g: Math.round(lerp(a.g, b.g, u)),
    b: Math.round(lerp(a.b, b.b, u)),
  }
}

function classicBarColor(t, alpha) {
  let r, g, b
  if (t < 0.33) {
    const u = t / 0.33
    r = lerp(47, 34, u)
    g = lerp(128, 211, u)
    b = lerp(237, 238, u)
  } else if (t < 0.66) {
    const u = (t - 0.33) / 0.33
    r = lerp(34, 34, u)
    g = lerp(211, 197, u)
    b = lerp(238, 94, u)
  } else {
    const u = (t - 0.66) / 0.34
    r = lerp(34, 163, u)
    g = lerp(197, 230, u)
    b = lerp(94, 53, u)
  }
  return `rgba(${r | 0}, ${g | 0}, ${b | 0}, ${alpha})`
}

function lerp(a, b, t) {
  return a + (b - a) * t
}

function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + rr, y)
  ctx.arcTo(x + w, y, x + w, y + h, rr)
  ctx.arcTo(x + w, y + h, x, y + h, rr)
  ctx.arcTo(x, y + h, x, y, rr)
  ctx.arcTo(x, y, x + w, y, rr)
  ctx.closePath()
}

function startLoop() {
  cancelAnimationFrame(rafId)
  scheduleAudioAnalyserRefresh()
  rafId = requestAnimationFrame(drawFrame)
}

function stopLoop() {
  cancelAnimationFrame(rafId)
  rafId = 0
}

onMounted(() => {
  resizeCanvas()
  if (typeof ResizeObserver !== 'undefined' && canvasRef.value?.parentElement) {
    resizeObserver = new ResizeObserver(() => resizeCanvas())
    resizeObserver.observe(canvasRef.value.parentElement)
  }
  if (props.active) startLoop()
})

onUnmounted(() => {
  stopLoop()
  resizeObserver?.disconnect()
  resizeObserver = null
})

watch(() => props.active, (on) => {
  if (on) {
    resizeCanvas()
    startLoop()
  } else {
    stopLoop()
    const canvas = canvasRef.value
    const ctx = canvas?.getContext('2d')
    if (canvas && ctx) ctx.clearRect(0, 0, canvas.width, canvas.height)
  }
})

watch(() => [props.mode, props.vizStyle], () => {
  prevHeights = null
  if (props.active) resizeCanvas()
})
</script>

<style scoped>
.spectrum-canvas {
  display: block;
  width: 100%;
  height: 100%;
  pointer-events: none;
}
</style>
