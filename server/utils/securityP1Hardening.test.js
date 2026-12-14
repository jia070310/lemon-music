import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import express from 'express'
import { initDB, getDB } from '../db.js'
import { createUser } from './auth.js'
import {
  addMusicPath,
  addPersonalMusicPath,
  setDownloadSavePath,
  setPathsAccessPolicy,
  setPersonalDownloadSavePath,
} from './filePaths.js'
import { libraryRouter, isDeletableMediaFilename } from '../routes/library.js'
import { sourceRouter } from '../routes/source.js'
import { loadSource, unloadSource, requestSource } from '../sourceManager.js'
import { recordSourceFault, getSourceFault, clearSourceFault } from '../sourceFault.js'
import { recordSourceHealthOutcome, getAllSourceHealth, clearSourceHealth } from './sourceHealth.js'
import { createSandboxRequire } from './lxSourceRuntime.js'
import { createCerumusicApi } from './ceruSourceRuntime.js'
import { createMusicFreeModules } from './musicFreeRuntime.js'

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'lemon-p1-sec-test-'))
const configDir = path.join(tmpRoot, 'config')
const sharedMusicDir = path.join(tmpRoot, 'shared-music')
const sharedDownloadDir = path.join(tmpRoot, 'shared-downloads')
const alicePersonalMusicDir = path.join(tmpRoot, 'alice-personal-music')
const alicePersonalDownloadDir = path.join(sharedDownloadDir, 'alice')
const bobPersonalDownloadDir = path.join(sharedDownloadDir, 'bob')
const outsideDir = path.join(tmpRoot, 'outside-secret')

for (const d of [
  configDir,
  sharedMusicDir,
  sharedDownloadDir,
  alicePersonalMusicDir,
  alicePersonalDownloadDir,
  bobPersonalDownloadDir,
  outsideDir,
]) {
  fs.mkdirSync(d, { recursive: true })
}

const prevEnv = {
  CONFIG_PATH: process.env.CONFIG_PATH,
  DOWNLOAD_PATH: process.env.DOWNLOAD_PATH,
  MUSIC_PATH: process.env.MUSIC_PATH,
  LEMON_NATIVE: process.env.LEMON_NATIVE,
}

process.env.CONFIG_PATH = configDir
process.env.DOWNLOAD_PATH = sharedDownloadDir
process.env.MUSIC_PATH = sharedMusicDir
process.env.LEMON_NATIVE = '1'

let adminUser
let normalUser
let sharedOnlyUser
let apiServer
let apiBaseUrl = ''

async function callApi(routePath, { method = 'POST', user, body, headers = {} } = {}) {
  const resp = await fetch(`${apiBaseUrl}${routePath}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      'x-test-user-id': String(user?.id || ''),
      'x-test-user-role': String(user?.role || ''),
      ...headers,
    },
    ...(method !== 'GET' && method !== 'HEAD' ? { body: JSON.stringify(body ?? {}) } : {}),
  })
  const text = await resp.text()
  let json = null
  try { json = JSON.parse(text) } catch {}
  return { status: resp.status, json, text }
}

test.before(async () => {
  initDB(configDir)
  adminUser = createUser({ username: 'sec_admin', password: 'Pass123456!', role: 'admin' })
  normalUser = createUser({ username: 'alice', password: 'Pass123456!', role: 'user' })
  sharedOnlyUser = createUser({ username: 'charlie', password: 'Pass123456!', role: 'user' })

  addMusicPath(sharedMusicDir)
  setDownloadSavePath(sharedDownloadDir)

  // alice 拥有个人策略 + 独立个人音乐库 + 个人下载子目录
  setPathsAccessPolicy(normalUser.id, 'personal')
  setPersonalDownloadSavePath(normalUser.id, alicePersonalDownloadDir, { enable: true })
  addPersonalMusicPath(normalUser.id, alicePersonalMusicDir)

  // charlie 被锁定为共享目录策略
  setPathsAccessPolicy(sharedOnlyUser.id, 'shared')

  const app = express()
  app.use(express.json())
  app.use((req, _res, next) => {
    const uid = req.headers['x-test-user-id']
    const role = req.headers['x-test-user-role']
    if (uid) req.user = { id: String(uid), role: String(role || 'user'), username: 'test' }
    next()
  })
  app.use('/api/library', libraryRouter)
  app.use('/api/source', sourceRouter)

  apiServer = http.createServer(app)
  await new Promise((resolve) => apiServer.listen(0, '127.0.0.1', resolve))
  const { port } = apiServer.address()
  apiBaseUrl = `http://127.0.0.1:${port}`
})

test.after(async () => {
  unloadSource()
  try { clearSourceFault() } catch {}
  if (apiServer) {
    await new Promise((resolve) => apiServer.close(resolve))
  }
  for (const [k, v] of Object.entries(prevEnv)) {
    if (v === undefined) delete process.env[k]
    else process.env[k] = v
  }
  try { fs.rmSync(tmpRoot, { recursive: true, force: true }) } catch {}
})

// ==================== BUG-003 残余测试 ====================

test('BUG-003: isDeletableMediaFilename allows audio/lyrics and rejects non-media files', () => {
  assert.equal(isDeletableMediaFilename('/music/song.mp3'), true)
  assert.equal(isDeletableMediaFilename('/music/song.FLAC'), true)
  assert.equal(isDeletableMediaFilename('/music/song.opus'), true)
  assert.equal(isDeletableMediaFilename('/music/song.lrc'), true)
  assert.equal(isDeletableMediaFilename('/music/lx-music.db'), false)
  assert.equal(isDeletableMediaFilename('/music/data.sqlite'), false)
  assert.equal(isDeletableMediaFilename('/music/config.json'), false)
  assert.equal(isDeletableMediaFilename('/music/source.js'), false)
  assert.equal(isDeletableMediaFilename('/music/.env'), false)
  assert.equal(isDeletableMediaFilename('/music/.mp3'), false)
  assert.equal(isDeletableMediaFilename('/music/README'), false)
})

test('BUG-003: delete-files rejects non-media extensions and protected directories even for admin', async () => {
  const dbFile = path.join(sharedMusicDir, 'fake.db')
  const jsonFile = path.join(sharedMusicDir, 'backup.json')
  const jsFile = path.join(sharedMusicDir, 'script.js')
  const envFile = path.join(sharedMusicDir, '.env')
  const backupDir = path.join(sharedDownloadDir, 'lemon-backups')
  fs.mkdirSync(backupDir, { recursive: true })
  const backupMp3 = path.join(backupDir, 'sneaky.mp3')
  const cfgMp3 = path.join(configDir, 'in-config.mp3')

  for (const f of [dbFile, jsonFile, jsFile, envFile, backupMp3, cfgMp3]) {
    fs.writeFileSync(f, 'keep-me')
  }

  const res = await callApi('/api/library/delete-files', {
    user: adminUser,
    body: { filePaths: [dbFile, jsonFile, jsFile, envFile, backupMp3, cfgMp3] },
  })
  assert.equal(res.status, 200)
  assert.equal(res.json.deleted, 0)
  assert.equal(res.json.failed, 6)
  for (const f of [dbFile, jsonFile, jsFile, envFile, backupMp3, cfgMp3]) {
    assert.equal(fs.existsSync(f), true, `Protected/non-media file must survive: ${f}`)
  }
})

test('BUG-003: normal user cannot delete shared library/download or other user files, only own personal media', async () => {
  const sharedTrack = path.join(sharedMusicDir, 'shared-song.mp3')
  const sharedSubDir = path.join(sharedMusicDir, 'pop')
  fs.mkdirSync(sharedSubDir, { recursive: true })
  const sharedSubTrack = path.join(sharedSubDir, 'sub-song.mp3')
  const sharedDlTrack = path.join(sharedDownloadDir, 'root-dl.mp3')
  const bobTrack = path.join(bobPersonalDownloadDir, 'bob-only.mp3')
  const aliceMusicTrack = path.join(alicePersonalMusicDir, 'alice-own.flac')
  const aliceMusicLrc = path.join(alicePersonalMusicDir, 'alice-own.lrc')
  const aliceDlTrack = path.join(alicePersonalDownloadDir, 'alice-dl.mp3')

  for (const f of [sharedTrack, sharedSubTrack, sharedDlTrack, bobTrack, aliceMusicTrack, aliceMusicLrc, aliceDlTrack]) {
    fs.writeFileSync(f, 'audio-bytes')
  }

  // 即便普通用户手动把共享音乐库子目录加入其个人路径列表，也绝不能借此删除共享库文件
  addPersonalMusicPath(normalUser.id, sharedSubDir)

  // 1) 普通用户尝试删共享库、共享库子目录、共享下载根目录、其他用户目录 -> 全部拒绝
  const deniedRes = await callApi('/api/library/delete-files', {
    user: normalUser,
    body: { filePaths: [sharedTrack, sharedSubTrack, sharedDlTrack, bobTrack] },
  })
  assert.equal(deniedRes.status, 200)
  assert.equal(deniedRes.json.deleted, 0)
  assert.equal(deniedRes.json.failed, 4)
  for (const f of [sharedTrack, sharedSubTrack, sharedDlTrack, bobTrack]) {
    assert.equal(fs.existsSync(f), true, `Normal user must not delete: ${f}`)
  }

  // 2) shared 策略用户不能删除共享库文件
  const sharedPolicyRes = await callApi('/api/library/delete-files', {
    user: sharedOnlyUser,
    body: { filePaths: [sharedTrack] },
  })
  assert.equal(sharedPolicyRes.json.deleted, 0)
  assert.equal(fs.existsSync(sharedTrack), true)

  // 3) 普通用户可删除自己个人音乐库与个人下载目录内的合法音频与歌词
  const allowedRes = await callApi('/api/library/delete-files', {
    user: normalUser,
    body: { filePaths: [aliceMusicTrack, aliceMusicLrc, aliceDlTrack] },
  })
  assert.equal(allowedRes.status, 200)
  assert.equal(allowedRes.json.deleted, 3)
  assert.equal(allowedRes.json.failed, 0)
  assert.equal(fs.existsSync(aliceMusicTrack), false)
  assert.equal(fs.existsSync(aliceMusicLrc), false)
  assert.equal(fs.existsSync(aliceDlTrack), false)

  // 4) 管理员可以删除共享库与共享下载目录内的合法音频
  const adminRes = await callApi('/api/library/delete-files', {
    user: adminUser,
    body: { filePaths: [sharedTrack, sharedDlTrack] },
  })
  assert.equal(adminRes.status, 200)
  assert.equal(adminRes.json.deleted, 2)
  assert.equal(fs.existsSync(sharedTrack), false)
  assert.equal(fs.existsSync(sharedDlTrack), false)
})

test('BUG-003: symlink escape and allowMissing boundaries are strictly enforced', async () => {
  const outsideTarget = path.join(outsideDir, 'precious.mp3')
  fs.writeFileSync(outsideTarget, 'do-not-delete')

  // 文件符号链接指向允许根目录外
  const fileSymlink = path.join(alicePersonalMusicDir, 'symlink-escape.mp3')
  fs.symlinkSync(outsideTarget, fileSymlink)

  // 目录符号链接指向允许根目录外
  const dirSymlink = path.join(alicePersonalMusicDir, 'dir-escape')
  fs.symlinkSync(outsideDir, dirSymlink)
  const viaDirSymlink = path.join(dirSymlink, 'precious.mp3')
  const ghostViaDirSymlink = path.join(dirSymlink, 'ghost-outside.mp3')

  // 合法缺失媒体文件（幽灵记录）与非法缺失文件
  const validGhost = path.join(alicePersonalMusicDir, 'ghost-valid.mp3')
  const sharedGhost = path.join(sharedMusicDir, 'ghost-shared.mp3')
  const nonMediaGhost = path.join(alicePersonalMusicDir, 'ghost.json')

  const res = await callApi('/api/library/delete-files', {
    user: normalUser,
    body: {
      filePaths: [
        fileSymlink,
        viaDirSymlink,
        ghostViaDirSymlink,
        sharedGhost,
        nonMediaGhost,
        validGhost,
      ],
    },
  })
  assert.equal(res.status, 200)
  assert.equal(res.json.deleted, 1)
  assert.equal(res.json.failed, 5)
  assert.equal(res.json.data.deleted[0], path.resolve(validGhost))
  assert.equal(fs.existsSync(outsideTarget), true)
  assert.equal(fs.lstatSync(fileSymlink).isSymbolicLink(), true)
})

// ==================== BUG-006 残余测试 ====================

test('BUG-006: all source write/management endpoints enforce requireAdmin and import trust confirmation', async () => {
  const adminOnlyCalls = [
    ['POST', '/api/source/import', { script: '/* @name t */', confirmTrusted: true }],
    ['POST', '/api/source/import-url', { url: 'https://example.com/a.js', confirmTrusted: true }],
    ['POST', '/api/source/check-updates', {}],
    ['POST', '/api/source/update/nonexistent', {}],
    ['DELETE', '/api/source/nonexistent', {}],
    ['POST', '/api/source/batch/delete', { ids: ['nonexistent'] }],
    ['GET', '/api/source/export-all', null],
    ['GET', '/api/source/nonexistent/export', null],
    ['PUT', '/api/source/default-active', { ids: [] }],
    ['POST', '/api/source/health/clear', { sourceId: 'x' }],
    ['POST', '/api/source/probe/config', { enabled: false }],
    ['POST', '/api/source/probe/run', {}],
    ['POST', '/api/source/fault/delete', {}],
    ['POST', '/api/source/fault/reimport', {}],
    ['POST', '/api/source/refresh-meta', {}],
  ]

  for (const [method, routePath, body] of adminOnlyCalls) {
    const res = await callApi(routePath, { method, user: normalUser, body })
    assert.equal(res.status, 403, `Normal user must receive 403 for ${method} ${routePath}, got ${res.status}`)
  }

  // 管理员未勾选信任确认时导入必须被拒绝
  const noTrustImport = await callApi('/api/source/import', {
    method: 'POST',
    user: adminUser,
    body: { script: '/* @name no-trust */' },
  })
  assert.equal(noTrustImport.status, 400)
  assert.equal(noTrustImport.json.code, 'SOURCE_TRUST_REQUIRED')

  const noTrustUrl = await callApi('/api/source/import-url', {
    method: 'POST',
    user: adminUser,
    body: { url: 'https://example.com/source.js' },
  })
  assert.equal(noTrustUrl.status, 400)
  assert.equal(noTrustUrl.json.code, 'SOURCE_TRUST_REQUIRED')
})

test('BUG-006: normal user dismiss fault/health cannot wipe global admin state', async () => {
  // 写入一条故障与健康记录
  const srcId = 'sec_test_src_state'
  getDB().prepare(`
    INSERT OR REPLACE INTO user_apis (id, name, description, script, author, version, homepage, sources)
    VALUES (?, 'TestSrc', '', '', '', '1.0.0', '', '{}')
  `).run(srcId)
  recordSourceFault(srcId, new Error('simulated init error'))
  recordSourceHealthOutcome(srcId, true, 'kw', adminUser.id)
  recordSourceHealthOutcome(srcId, true, 'kw', adminUser.id)
  recordSourceHealthOutcome(srcId, true, 'kw', adminUser.id)

  assert.equal(getSourceFault()?.id, srcId)
  const beforeHealth = getAllSourceHealth()[srcId]
  assert.ok(beforeHealth)

  // 普通用户 dismiss 故障与健康：不报错，但不清全站状态
  const d1 = await callApi('/api/source/fault/dismiss', { method: 'POST', user: normalUser })
  assert.equal(d1.status, 200)
  assert.equal(getSourceFault()?.id, srcId)

  const d2 = await callApi('/api/source/health/dismiss', {
    method: 'POST',
    user: normalUser,
    body: { sourceId: srcId },
  })
  assert.equal(d2.status, 200)
  assert.equal(Boolean(getAllSourceHealth()[srcId]?.dismissedAt), false)

  // 管理员可清除
  const d3 = await callApi('/api/source/fault/dismiss', { method: 'POST', user: adminUser })
  assert.equal(d3.status, 200)
  assert.equal(getSourceFault(), null)
  clearSourceHealth(srcId)
  getDB().prepare('DELETE FROM user_apis WHERE id = ?').run(srcId)
})

test('BUG-006: sandbox isolates host prototypes, restricts require/process, and blocks SSRF across LX/Ceru/MusicFree', async () => {
  // 1) createSandboxRequire 拒绝危险模块与原型链键
  const req = createSandboxRequire()
  assert.throws(() => req('fs'), /Cannot find module/)
  assert.throws(() => req('child_process'), /Cannot find module/)
  assert.throws(() => req('node:net'), /Cannot find module/)
  assert.throws(() => req('constructor'), /Cannot find module/)
  assert.throws(() => req('toString'), /Cannot find module/)

  // 2) LX 脚本保持兼容且无 process/require/Buffer 全局，且 lx.request & fetch 阻断内网/IPv4-mapped IPv6
  const lxId = 'sec_test_lx_compat'
  const lxScript = `
    /*!
     * @name SecTestLX
     * @version 1.0.0
     */
    const { EVENT_NAMES, on, send, request } = globalThis.lx
    on(EVENT_NAMES.request, ({ action, info }) => {
      if (action === 'musicUrl') {
        if (info?.probe === 'globals') {
          const qs = 'hasProcess=' + (typeof process !== 'undefined')
            + '&hasRequire=' + (typeof require !== 'undefined')
            + '&hasBuffer=' + (typeof Buffer !== 'undefined')
          return Promise.resolve('https://cdn.example.com/probe.mp3?' + qs)
        }
        if (info?.probe === 'ssrf-request') {
          return new Promise((resolve, reject) => {
            request('http://[::ffff:7f00:1]/secret', {}, (err) => {
              if (err) reject(err)
              else resolve('unexpected-ok')
            })
          })
        }
        if (info?.probe === 'ssrf-fetch') {
          return fetch('http://169.254.169.254/latest/meta-data/')
        }
        return Promise.resolve('https://cdn.example.com/demo.mp3')
      }
      return Promise.reject(new Error('unsupported'))
    })
    send(EVENT_NAMES.inited, {
      sources: { kw: { name: '酷我', type: 'music', actions: ['musicUrl'], qualitys: ['128k'] } }
    })
  `
  await loadSource(lxId, lxScript)
  try {
    const globalsUrl = await requestSource('kw', 'musicUrl', { probe: 'globals' }, { allowedSourceIds: [lxId] })
    const sp = new URL(globalsUrl).searchParams
    assert.equal(sp.get('hasProcess'), 'false')
    assert.equal(sp.get('hasRequire'), 'false')
    assert.equal(sp.get('hasBuffer'), 'false')

    await assert.rejects(
      () => requestSource('kw', 'musicUrl', { probe: 'ssrf-request' }, { allowedSourceIds: [lxId] }),
      /禁止访问/,
    )
    await assert.rejects(
      () => requestSource('kw', 'musicUrl', { probe: 'ssrf-fetch' }, { allowedSourceIds: [lxId] }),
      /禁止访问/,
    )
  } finally {
    unloadSource(lxId)
  }

  // 3) MusicFree 脚本使用独立 vm realm（修改 Object.prototype 不污染宿主），process 只读冻结且空 env
  const mfId = 'sec_test_mf_isolation'
  const mfScript = `
    Object.prototype.__lemonHostLeakTest = 'polluted'
    let envFrozen = false
    try {
      process.env.INJECTED = '1'
    } catch {}
    envFrozen = process.env.INJECTED === undefined && Object.keys(process.env).length === 0
    let fsBlocked = false
    try { require('fs') } catch { fsBlocked = true }
    const CryptoJS = require('crypto-js')
    const md5Ok = CryptoJS.MD5('abc').toString().length === 32
    module.exports = {
      platform: 'SecTestMF',
      version: '1.0.0',
      async getMediaSource() {
        return { url: 'https://cdn.example.com/' + envFrozen + '-' + fsBlocked + '-' + md5Ok + '.mp3' }
      },
    }
  `
  const mfSources = await loadSource(mfId, mfScript)
  try {
    assert.equal(Object.prototype.__lemonHostLeakTest, undefined, 'Host Object.prototype must not be polluted')
    const platKey = Object.keys(mfSources)[0]
    const out = await requestSource(platKey, 'musicUrl', { id: '1' }, { allowedSourceIds: [mfId] })
    assert.equal(out?.url, 'https://cdn.example.com/true-true-true.mp3')
  } finally {
    unloadSource(mfId)
    delete Object.prototype.__lemonHostLeakTest
  }

  // 4) CeruMusic 与 MusicFree 网络出口均阻断内网/云元数据/十六进制 IPv4-mapped IPv6
  const ceru = createCerumusicApi()
  await assert.rejects(() => ceru.request('http://127.0.0.1/secret'), /禁止访问/)
  await assert.rejects(() => ceru.request('http://[::ffff:a9fe:a9fe]/latest/meta-data/'), /禁止访问/)

  const mfMods = createMusicFreeModules({ pluginId: 'sec-test' })
  await assert.rejects(() => mfMods.axios.get('http://127.0.0.1/secret'), /禁止访问/)
  await assert.rejects(() => mfMods.axios.get('http://[::ffff:7f00:1]/admin'), /禁止访问/)
})
