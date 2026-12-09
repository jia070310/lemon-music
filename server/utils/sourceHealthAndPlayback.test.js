import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import express from 'express'
import { initDB, getDB } from '../db.js'
import { createUser, createSession } from './auth.js'
import { saveActiveSourceIds } from './activeSources.js'
import {
  buildPlayUrlCacheKey,
  setCachedPlayUrl,
  getCachedPlayUrl,
  getCachedPlayUrlEntry,
  trimPlayUrlCache,
} from './playUrlCache.js'
import {
  SHORT_COOLDOWN_TTL_MS,
  recordSourceHealthOutcome,
  getSourceShortCooldown,
  clearSourceShortCooldown,
  clearSourceHealth,
  sourceHealthPublicView,
} from './sourceHealth.js'
import {
  loadSource,
  unloadSource,
  scoreCandidate,
  requestSourceWithMeta,
} from '../sourceManager.js'
import { registerCapabilities, unregisterPlugin } from '../plugin/capabilityRegistry.js'
import { requireAuth } from '../middleware/auth.js'
import { sourceRouter, resolveReportCacheKey } from '../routes/source.js'
import { playRouter } from '../routes/play.js'

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'lemon-lh07-test-'))
const configDir = path.join(tmpRoot, 'config')

let server
let baseUrl = ''
let testUser
let authToken = ''

function buildLxMockScript(name, urlExpr) {
  return `
    /*!
     * @name ${name}
     * @version 1.0.0
     */
    const { EVENT_NAMES, on, send } = globalThis.lx
    on(EVENT_NAMES.request, ({ source, action, info }) => {
      if (action === 'musicUrl') {
        return Promise.resolve(${urlExpr})
      }
      return Promise.reject(new Error('unsupported'))
    })
    send(EVENT_NAMES.inited, {
      sources: {
        tx: { name: 'QQ音乐', type: 'music', actions: ['musicUrl'], qualitys: ['128k', '320k', 'flac'] },
        wy: { name: '网易云', type: 'music', actions: ['musicUrl'], qualitys: ['128k', '320k', 'flac'] },
      },
    })
  `
}

async function apiPost(reqPath, body) {
  const res = await fetch(`${baseUrl}${reqPath}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${authToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  })
  const json = await res.json().catch(() => null)
  return { status: res.status, json }
}

test.before(async () => {
  initDB(configDir)
  testUser = createUser({
    username: 'lh07_tester',
    password: 'password123',
    role: 'admin',
  })
  const sess = createSession(testUser.id)
  authToken = sess.token

  // 注册 playUrlResolve 能力，让 POST /api/play/url 走真实在线取链链路
  registerCapabilities('test.lh07.online', {
    apiVersion: 1,
    capabilities: { playUrlResolve: {} },
  })

  const app = express()
  app.use(express.json())
  app.use('/api/source', requireAuth, sourceRouter)
  app.use('/api/play', requireAuth, playRouter)

  await new Promise((resolve) => {
    server = http.createServer(app)
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      baseUrl = `http://127.0.0.1:${addr.port}`
      resolve()
    })
  })
})

test.after(async () => {
  unloadSource()
  unregisterPlugin('test.lh07.online')
  trimPlayUrlCache(0)
  if (server) {
    await new Promise((resolve) => server.close(resolve))
  }
  fs.rmSync(tmpRoot, { recursive: true, force: true })
})

function seedUserApiRow(id, name, script) {
  getDB().prepare(`
    INSERT OR REPLACE INTO user_apis (id, name, description, script, author, version, homepage, sources)
    VALUES (?, ?, '', ?, 'tester', '1.0.0', '', '{}')
  `).run(id, name, script)
}

test('LH-07 #1: POST /api/play/url 缓存命中回传 sourceInfo，skipSourceIds 绕过脏缓存切源并更新缓存', async () => {
  unloadSource()
  trimPlayUrlCache(0)

  const scriptA = buildLxMockScript('MockSourceA', '`https://cdn.example.com/a/${info.musicInfo.songId}.mp3`')
  const scriptB = buildLxMockScript('MockSourceB', '`https://cdn.example.com/b/${info.musicInfo.songId}.mp3`')
  seedUserApiRow('src_a', 'MockSourceA', scriptA)
  seedUserApiRow('src_b', 'MockSourceB', scriptB)
  // 后加载的优先（最近激活优先）→ 先 load src_b，再 load src_a，使 src_a 排第一
  await loadSource('src_b', scriptB)
  await loadSource('src_a', scriptA)
  saveActiveSourceIds(['src_b', 'src_a'], testUser.id)

  // 1) 首次取链：命中 src_a 并写入缓存
  const first = await apiPost('/api/play/url', {
    source: 'tx',
    songId: 'song_cache_01',
    quality: '320k',
    name: 'Test Track',
  })
  assert.equal(first.status, 200)
  assert.equal(first.json.ok, true)
  assert.equal(first.json.cached, undefined)
  assert.equal(first.json.sourceInfo?.id, 'src_a')
  assert.equal(first.json.sourceInfo?.name, 'MockSourceA')

  // 2) 二次取链：命中缓存且必须回传 sourceInfo（无密钥/原始流凭据）
  const second = await apiPost('/api/play/url', {
    source: 'tx',
    songId: 'song_cache_01',
    quality: '320k',
    name: 'Test Track',
  })
  assert.equal(second.status, 200)
  assert.equal(second.json.cached, true)
  assert.equal(second.json.sourceInfo?.id, 'src_a')
  assert.equal(second.json.sourceInfo?.name, 'MockSourceA')
  assert.equal('token' in second.json.sourceInfo, false)
  assert.equal('url' in second.json.sourceInfo, false)

  // 3) 传入 skipSourceIds: ['src_a']（即便未传 refresh）必须绕过旧缓存，切到 src_b 并刷新缓存归属
  const skipped = await apiPost('/api/play/url', {
    source: 'tx',
    songId: 'song_cache_01',
    quality: '320k',
    skipSourceIds: ['src_a'],
  })
  assert.equal(skipped.status, 200)
  assert.equal(skipped.json.sourceInfo?.id, 'src_b')
  const cachedEntry = getCachedPlayUrlEntry(buildPlayUrlCacheKey('tx', 'song_cache_01', '320k'))
  assert.equal(cachedEntry?.sourceId, 'src_b')
})

test('LH-07 #2: 连续 2 次 actualSec < 5 触发 10 分钟短冷却、清该源该平台脏缓存、重度降权排序，完整播放后解除', async () => {
  unloadSource()
  trimPlayUrlCache(0)
  clearSourceHealth('src_short_bad')
  clearSourceHealth('src_healthy')
  clearSourceShortCooldown('src_short_bad')
  clearSourceShortCooldown('src_healthy')

  const scriptBad = buildLxMockScript('ShortBad', '`https://cdn.example.com/bad/${info.musicInfo.songId}.mp3`')
  const scriptGood = buildLxMockScript('HealthyGood', '`https://cdn.example.com/good/${info.musicInfo.songId}.mp3`')
  seedUserApiRow('src_short_bad', 'ShortBad', scriptBad)
  seedUserApiRow('src_healthy', 'HealthyGood', scriptGood)
  // 后加载的 src_short_bad 默认排在前面
  await loadSource('src_healthy', scriptGood)
  await loadSource('src_short_bad', scriptBad)

  const txBadKey = buildPlayUrlCacheKey('tx', 't1', '320k')
  const wyBadKey = buildPlayUrlCacheKey('wy', 't2', '320k')
  const txGoodKey = buildPlayUrlCacheKey('tx', 't3', '320k')
  setCachedPlayUrl(txBadKey, '/api/play/proxy?url=bad-tx', { sourceId: 'src_short_bad', platform: 'tx' })
  setCachedPlayUrl(wyBadKey, '/api/play/proxy?url=bad-wy', { sourceId: 'src_short_bad', platform: 'wy' })
  setCachedPlayUrl(txGoodKey, '/api/play/proxy?url=good-tx', { sourceId: 'src_healthy', platform: 'tx' })

  const baseNow = Date.now()

  // 第 1 次 <5s：仅累计计数，不触发冷却、不清全平台缓存
  recordSourceHealthOutcome('src_short_bad', true, 'tx', null, { actualSec: 2.4, expectedSec: 240, now: baseNow })
  let cd = getSourceShortCooldown('src_short_bad', 'tx', { now: baseNow })
  assert.equal(cd.active, false)
  assert.equal(cd.consecutiveShortCount, 1)
  assert.equal(getCachedPlayUrl(txBadKey), '/api/play/proxy?url=bad-tx')

  // 第 2 次连续 <5s：触发 10 分钟短冷却并清理 (src_short_bad, tx) 全部缓存，不影响 wy 及 src_healthy
  const entryAfter2 = recordSourceHealthOutcome('src_short_bad', true, 'tx', null, {
    actualSec: 1.9,
    expectedSec: 240,
    now: baseNow + 1000,
  })
  cd = getSourceShortCooldown('src_short_bad', 'tx', { now: baseNow + 1000 })
  assert.equal(cd.active, true)
  assert.equal(cd.remainingSec, Math.ceil(SHORT_COOLDOWN_TTL_MS / 1000))
  assert.equal(getCachedPlayUrl(txBadKey), '')
  assert.equal(getCachedPlayUrl(wyBadKey), '/api/play/proxy?url=bad-wy')
  assert.equal(getCachedPlayUrl(txGoodKey), '/api/play/proxy?url=good-tx')

  // sourceHealthPublicView 透出只读冷却剩余秒数与平台列表
  const pub = sourceHealthPublicView(entryAfter2, 'src_short_bad', { now: baseNow + 1000 })
  assert.ok(pub.shortCooldownRemainingSec >= 599)
  assert.equal(pub.shortCooldownPlatforms.length, 1)
  assert.equal(pub.shortCooldownPlatforms[0].id, 'tx')

  // scoreCandidate：冷却源重度降权（-1000），排在健康源之后
  const badScore = scoreCandidate('src_short_bad', 'tx')
  const goodScore = scoreCandidate('src_healthy', 'tx')
  assert.ok(badScore <= goodScore - 900, `expected cooled score (${badScore}) << healthy score (${goodScore})`)

  // requestSourceWithMeta 有健康源时自动优先切走，直接选中 src_healthy
  const picked = await requestSourceWithMeta('tx', 'musicUrl', {
    type: '320k',
    musicInfo: { songId: 'pick1' },
  }, { allowedSourceIds: ['src_healthy', 'src_short_bad'] })
  assert.equal(picked.sourceId, 'src_healthy')

  // 仅剩冷却源时仍可兜底，不至于无源可用
  const fallbackOnly = await requestSourceWithMeta('tx', 'musicUrl', {
    type: '320k',
    musicInfo: { songId: 'pick2' },
  }, { allowedSourceIds: ['src_short_bad'] })
  assert.equal(fallbackOnly.sourceId, 'src_short_bad')

  // 超过 10 分钟 TTL 后自动过期解除（使用注入时钟验证）
  const expiredCd = getSourceShortCooldown('src_short_bad', 'tx', {
    now: baseNow + 1000 + SHORT_COOLDOWN_TTL_MS + 1,
  })
  assert.equal(expiredCd.active, false)
  assert.equal(expiredCd.remainingSec, 0)

  // 重新触发冷却，再验证完整播放（isPreview=false）立即清零并解除短冷却
  recordSourceHealthOutcome('src_short_bad', true, 'tx', null, { actualSec: 2.0, now: baseNow + 2000 })
  recordSourceHealthOutcome('src_short_bad', true, 'tx', null, { actualSec: 3.1, now: baseNow + 3000 })
  assert.equal(getSourceShortCooldown('src_short_bad', 'tx', { now: baseNow + 3000 }).active, true)

  const recovered = recordSourceHealthOutcome('src_short_bad', false, 'tx', null, {
    actualSec: 241,
    expectedSec: 240,
    now: baseNow + 4000,
  })
  assert.equal(getSourceShortCooldown('src_short_bad', 'tx', { now: baseNow + 4000 }).active, false)
  assert.equal(sourceHealthPublicView(recovered, 'src_short_bad', { now: baseNow + 4000 }).shortCooldownRemainingSec, 0)
})

test('LH-07 #3: actualSec >= 5 或 actualSec === 0 / 未知时长不误触发极短冷却，且 >= 5s 会打断连续计数', () => {
  clearSourceHealth('src_preview_normal')
  clearSourceShortCooldown('src_preview_normal')

  const now = Date.now()
  // 连续多次 30s 普通试听，不触发极短冷却
  recordSourceHealthOutcome('src_preview_normal', true, 'tx', null, { actualSec: 30, expectedSec: 240, now })
  recordSourceHealthOutcome('src_preview_normal', true, 'tx', null, { actualSec: 5, expectedSec: 240, now: now + 100 })
  assert.equal(getSourceShortCooldown('src_preview_normal', 'tx', { now: now + 100 }).active, false)

  // actualSec === 0 或省略（未知时长）不触发极短冷却
  recordSourceHealthOutcome('src_preview_normal', true, 'tx', null, { actualSec: 0, expectedSec: 240, now: now + 200 })
  recordSourceHealthOutcome('src_preview_normal', true, 'tx', null, { now: now + 300 })
  assert.equal(getSourceShortCooldown('src_preview_normal', 'tx', { now: now + 300 }).active, false)

  // 1 次 <5s 后接 1 次 30s，再接 1 次 <5s（非连续），不应误触发冷却
  recordSourceHealthOutcome('src_preview_normal', true, 'tx', null, { actualSec: 2.5, now: now + 400 })
  assert.equal(getSourceShortCooldown('src_preview_normal', 'tx', { now: now + 400 }).consecutiveShortCount, 1)
  recordSourceHealthOutcome('src_preview_normal', true, 'tx', null, { actualSec: 30, now: now + 500 })
  assert.equal(getSourceShortCooldown('src_preview_normal', 'tx', { now: now + 500 }).consecutiveShortCount, 0)
  recordSourceHealthOutcome('src_preview_normal', true, 'tx', null, { actualSec: 2.1, now: now + 600 })
  assert.equal(getSourceShortCooldown('src_preview_normal', 'tx', { now: now + 600 }).active, false)
  assert.equal(getSourceShortCooldown('src_preview_normal', 'tx', { now: now + 600 }).consecutiveShortCount, 1)
})

test('LH-07 #4: POST /api/source/health/report 仅清命中该源的脏缓存，不误伤其他健康源的新缓存且拒绝畸形输入', async () => {
  trimPlayUrlCache(0)
  clearSourceHealth('src_bad_rep')
  clearSourceShortCooldown('src_bad_rep')

  const keyOwned = buildPlayUrlCacheKey('tx', 'song_owned', '320k')
  const keyOther = buildPlayUrlCacheKey('tx', 'song_other', '320k')
  const keyLegacy = buildPlayUrlCacheKey('tx', 'song_legacy', '128k')

  setCachedPlayUrl(keyOwned, '/api/play/proxy?url=bad-owned', { sourceId: 'src_bad_rep', platform: 'tx' })
  setCachedPlayUrl(keyOther, '/api/play/proxy?url=healthy-fresh', { sourceId: 'src_healthy_rep', platform: 'tx' })
  setCachedPlayUrl(keyLegacy, '/api/play/proxy?url=legacy-no-sid')

  // 1) 命中本源脏缓存 → 立即清除
  const r1 = await apiPost('/api/source/health/report', {
    sourceId: 'src_bad_rep',
    isPreview: true,
    platform: 'tx',
    songId: 'song_owned',
    quality: '320k',
    actualSec: 3.2,
    expectedSec: 220,
  })
  assert.equal(r1.status, 200)
  assert.equal(r1.json.ok, true)
  assert.equal(getCachedPlayUrl(keyOwned), '')

  // 2) 缓存已由其他健康源写入 → 绝不误伤（即便本次也是第 2 次 <5s 触发短冷却！）
  const r2 = await apiPost('/api/source/health/report', {
    sourceId: 'src_bad_rep',
    isPreview: true,
    platform: 'tx',
    songId: 'song_other',
    quality: '320k',
    actualSec: 2.0,
    expectedSec: 220,
  })
  assert.equal(r2.status, 200)
  assert.equal(getCachedPlayUrl(keyOther), '/api/play/proxy?url=healthy-fresh')
  assert.ok(r2.json.health.shortCooldownRemainingSec > 0)
  assert.equal(r2.json.health.shortCooldownPlatforms[0]?.id, 'tx')

  // 3) 未记录 sourceId 的旧缓存，经 cacheKey 上报可清理
  const r3 = await apiPost('/api/source/health/report', {
    sourceId: 'src_bad_rep',
    isPreview: true,
    platform: 'tx',
    cacheKey: keyLegacy,
    actualSec: 30,
  })
  assert.equal(r3.status, 200)
  assert.equal(getCachedPlayUrl(keyLegacy), '')

  // 4) 畸形输入校验：缺少或含空白/控制字符的 sourceId 返回 400；畸形 cacheKey 返回空串不崩溃
  const bad1 = await apiPost('/api/source/health/report', { sourceId: 'bad id\n', isPreview: true })
  assert.equal(bad1.status, 400)
  assert.equal(resolveReportCacheKey({ cacheKey: 'malformed-no-colons' }), '')
  assert.equal(resolveReportCacheKey({ cacheKey: 'tx:bad space:320k' }), '')
  assert.equal(resolveReportCacheKey({ platform: '../etc', songId: 'abc', quality: '320k' }), '')
})

test('LH-07 #5: requestSourceWithMeta 拦截加密容器链接（.mgg/.mflac/百分号编码）并自动换源到明文源', async () => {
  unloadSource()
  clearSourceHealth('src_encrypted')
  clearSourceHealth('src_plaintext')
  clearSourceShortCooldown('src_encrypted')
  clearSourceShortCooldown('src_plaintext')

  const scriptEnc = buildLxMockScript(
    'EncryptedSource',
    '`https://ws.stream.qqmusic.qq.com/O60000${info.musicInfo.songId}%2Emgg?vkey=abc123`',
  )
  const scriptPlain = buildLxMockScript(
    'PlaintextSource',
    '`https://cdn.example.com/plain/${info.musicInfo.songId}.flac?sig=ok`',
  )
  seedUserApiRow('src_encrypted', 'EncryptedSource', scriptEnc)
  seedUserApiRow('src_plaintext', 'PlaintextSource', scriptPlain)

  // 后加载的 src_encrypted 排在候选第一位
  await loadSource('src_plaintext', scriptPlain)
  await loadSource('src_encrypted', scriptEnc)

  // 自动跳过 src_encrypted，切换至 src_plaintext
  const res = await requestSourceWithMeta('tx', 'musicUrl', {
    type: 'flac',
    musicInfo: { songId: 'enc_song_01' },
  }, { allowedSourceIds: ['src_plaintext', 'src_encrypted'] })

  assert.equal(res.sourceId, 'src_plaintext')
  assert.equal(res.switched, true)
  assert.equal(res.fromSourceId, 'src_encrypted')
  assert.equal(res.data, 'https://cdn.example.com/plain/enc_song_01.flac?sig=ok')

  // 仅剩加密源时 fail-closed 抛出 ENCRYPTED_AUDIO_URL
  await assert.rejects(
    () => requestSourceWithMeta('tx', 'musicUrl', {
      type: 'flac',
      musicInfo: { songId: 'enc_song_02' },
    }, { allowedSourceIds: ['src_encrypted'] }),
    (err) => err instanceof Error && err.code === 'ENCRYPTED_AUDIO_URL',
  )
})
