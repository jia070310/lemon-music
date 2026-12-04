import { Router } from 'express'
import {
  discoverDlnaDevices,
  listCachedDevices,
  dlnaStop,
  dlnaGetStatus,
  getAdvertisedBaseUrl,
} from '../utils/dlna.js'
import { playTrackOnDlnaDevice } from '../utils/dlnaCastPlay.js'
import {
  attachCastSession,
  getCastSession,
  markCastPlayed,
  playCastQueueIndex,
  stopCastSession,
  pauseCastSession,
  resumeCastSession,
  updateCastQueue,
} from '../utils/dlnaCastSession.js'

export const dlnaRouter = Router()

dlnaRouter.get('/devices', async (req, res) => {
  try {
    const refresh = String(req.query.refresh || '') === '1'
    const devices = refresh
      ? await discoverDlnaDevices({ timeoutMs: 4200 })
      : listCachedDevices()
    if (!devices.length && !refresh) {
      const found = await discoverDlnaDevices({ timeoutMs: 4200 })
      return res.json({ ok: true, data: found, advertisedBase: getAdvertisedBaseUrl(req) })
    }
    res.json({ ok: true, data: devices, advertisedBase: getAdvertisedBaseUrl(req) })
  } catch (e) {
    res.status(500).json({
      error: e.message || '搜索 DLNA 设备失败。请确认与电视同一局域网；Docker 需 host 网络；Windows 请暂时关闭 VPN 后再搜。',
    })
  }
})

dlnaRouter.get('/session', (req, res) => {
  const includeQueue = String(req.query.queue || '') === '1'
  const udn = String(req.query.udn || '').trim()
  res.json({ ok: true, ...getCastSession(req.user.id, { includeQueue, udn }) })
})

dlnaRouter.post('/session', (req, res) => {
  const updated = updateCastQueue(req, {
    udn: req.body?.udn,
    queue: req.body?.queue,
    playMode: req.body?.playMode,
    quality: req.body?.quality,
  })
  if (!updated?.active) return res.status(404).json({ error: '当前没有投屏会话' })
  res.json({ ok: true, ...updated })
})

/** 点选投屏队列中的某一首 */
dlnaRouter.post('/play-index', async (req, res) => {
  try {
    const udn = String(req.body?.udn || '').trim()
    const index = Number(req.body?.index)
    const session = await playCastQueueIndex(req.user.id, { udn, index })
    if (!session?.active) return res.status(404).json({ error: '当前没有投屏会话' })
    res.json({ ok: true, ...session })
  } catch (e) {
    const status = Number(e.status) || 400
    res.status(status >= 400 && status < 600 ? status : 400).json({
      error: e.message || '切换曲目失败',
    })
  }
})

dlnaRouter.post('/play', async (req, res) => {
  try {
    const udn = String(req.body?.udn || '').trim()
    if (!udn) return res.status(400).json({ error: '请选择设备' })
    const qLen = Array.isArray(req.body?.queue) ? req.body.queue.length : 0
    console.log(
      `[dlna-cast] /play 请求 udn=${udn} bodyQueue=${qLen} index=${req.body?.index} mode=${req.body?.playMode || ''} name=${req.body?.name || ''}`,
    )
    const result = await playTrackOnDlnaDevice(req, udn)
    const resumePreviousQueue = Boolean(req.body?.resumePreviousQueue)
    const session = attachCastSession(req, {
      udn,
      queue: req.body?.queue,
      index: req.body?.index,
      playMode: req.body?.playMode,
      quality: req.body?.quality,
      resumePreviousQueue,
    })
    markCastPlayed(req.user.id, result.duration, udn)
    console.log(
      `[dlna-cast] /play 成功 duration=${result.duration || 0} xiaomi=${!!result.xiaomi} sessionQueue=${session?.queueLength ?? session?.active} parallel=${session?.udns?.length || 0}`,
    )
    res.json({ ok: true, ...result, serverOwned: true, session })
  } catch (e) {
    const status = Number(e.status) || 400
    const raw = String(e.message || e || '')
    const error = raw && /[\u4e00-\u9fff]/.test(raw)
      ? raw
      : (raw ? `投屏失败：${raw.slice(0, 160)}` : '投屏失败，请稍后重试')
    res.status(status >= 400 && status < 600 ? status : 400).json({
      error,
      code: e.code,
    })
  }
})

dlnaRouter.get('/status', async (req, res) => {
  try {
    const udn = String(req.query.udn || '').trim()
    if (!udn) return res.status(400).json({ error: '缺少设备' })
    const result = await dlnaGetStatus(udn)
    const session = getCastSession(req.user.id, { udn })
    res.json({ ok: true, ...result, session })
  } catch (e) {
    res.status(400).json({ error: e.message || '查询投屏状态失败' })
  }
})

dlnaRouter.post('/pause', async (req, res) => {
  try {
    const udn = String(req.body?.udn || '').trim()
    const session = await pauseCastSession(req.user.id, udn)
    if (!session?.active) return res.status(404).json({ error: '当前没有投屏会话' })
    res.json({ ok: true, ...session })
  } catch (e) {
    res.status(400).json({ error: e.message || '暂停失败' })
  }
})

dlnaRouter.post('/resume', async (req, res) => {
  try {
    const udn = String(req.body?.udn || '').trim()
    const session = await resumeCastSession(req.user.id, udn)
    if (!session?.active) return res.status(404).json({ error: '当前没有投屏会话' })
    res.json({ ok: true, ...session })
  } catch (e) {
    res.status(400).json({ error: e.message || '继续播放失败' })
  }
})

dlnaRouter.post('/stop', async (req, res) => {
  try {
    const udn = String(req.body?.udn || '').trim()
    const existing = getCastSession(req.user.id)
    if (!existing.active && !udn) return res.status(400).json({ error: '请选择设备' })
    // udn 有值：只停该设备；无 udn：停掉该用户全部投屏
    const result = await stopCastSession(req.user.id, { stopDevice: true, udn })
    res.json({ ok: true, ...result })
  } catch (e) {
    res.status(400).json({ error: e.message || '停止失败' })
  }
})
