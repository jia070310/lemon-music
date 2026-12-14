import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import express from 'express'
import { initDB, getDB } from '../db.js'
import { createUser, createSession, findUserById } from './auth.js'
import { getDisplaySources } from './displaySources.js'
import { getEnabledPlatforms, isPlatformEnabled } from './enabledPlatforms.js'
import {
  ACTIVE_SOURCE_KEY,
  SOURCE_POLICY_KEY,
  getGlobalActiveSourceIds,
  setGlobalDefaultSourceIds,
  getUserSourcePolicy,
  getStoredActiveSourceIds,
  getUserSourceAccessSummary,
  saveActiveSourceIds,
  addActiveSourceId,
  removeActiveSourceId,
  resetUserActiveSourcesToDefault,
  setUserSourcePolicy,
  removeActiveSourceIdFromAllUsers,
  getUnionActiveSourceIds,
  isSourceActiveForAnyUser,
  listUserIdsUsingSource,
  migrateGlobalActiveSourcesToUsers,
} from './activeSources.js'
import { getActiveSourceIds, unloadSource } from '../sourceManager.js'
import { registerCapabilities, unregisterPlugin } from '../plugin/capabilityRegistry.js'
import { bindOnlineMedia, unbindOnlineMedia } from '../plugin/onlineMediaRegistry.js'
import { requireAuth } from '../middleware/auth.js'
import { sourceRouter } from '../routes/source.js'
import { authRouter } from '../routes/auth.js'
import { settingsRouter } from '../routes/settings.js'
import { playRouter } from '../routes/play.js'
import { searchRouter } from '../routes/search.js'
import { discoverRouter } from '../routes/discover.js'
import { playlistRouter } from '../routes/playlist.js'
import { albumRouter } from '../routes/album.js'
import { downloadRouter } from '../routes/download.js'
import { albumSyncRouter } from '../routes/albumSync.js'
import { qualityUpgradeRouter } from '../routes/qualityUpgrade.js'
import { pluginsRouter } from '../routes/plugins.js'
import { backupRouter } from '../routes/backup.js'
import { subsonicRouter } from '../routes/subsonic.js'
import {
  searchOnlineCatalog,
  searchOnlinePlaylists,
  getOnlineAlbumDetail,
  getOnlinePlaylistDetail,
} from './subsonicOnline.js'

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'lemon-source-policy-b-test-'))
const configDir = path.join(tmpRoot, 'config')

let server
let baseUrl = ''
let adminUser
let adminToken = ''
let memberA
let memberAToken = ''
let memberB
let memberBToken = ''

function buildMockSourceScript(name, prefix) {
  return `
    /*!
     * @name ${name}
     * @version 1.0.0
     */
    const { EVENT_NAMES, on, send } = globalThis.lx
    on(EVENT_NAMES.request, ({ action, info }) => {
      if (action === 'musicUrl') {
        return Promise.resolve('https://cdn.example.com/${prefix}/' + info.musicInfo.songId + '.mp3')
      }
      return Promise.reject(new Error('unsupported'))
    })
    send(EVENT_NAMES.inited, {
      sources: {
        tx: { name: 'QQ音乐', type: 'music', actions: ['musicUrl'], qualitys: ['128k', '320k'] },
        wy: { name: '网易云', type: 'music', actions: ['musicUrl'], qualitys: ['128k', '320k'] },
      },
    })
  `
}

function seedUserApi(id, name, prefix) {
  getDB().prepare(`
    INSERT OR REPLACE INTO user_apis (id, name, description, script, author, version, homepage, sources)
    VALUES (?, ?, '', ?, 'tester', '1.0.0', '', '{}')
  `).run(id, name, buildMockSourceScript(name, prefix))
}

async function reqJson(method, reqPath, token, body = undefined) {
  const res = await fetch(`${baseUrl}${reqPath}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  })
  const json = await res.json().catch(() => null)
  return { status: res.status, headers: res.headers, json }
}

test.before(async () => {
  initDB(configDir)
  adminUser = createUser({ username: 'sp_admin', password: 'password123', role: 'admin' })
  adminToken = createSession(adminUser.id).token
  memberA = createUser({ username: 'sp_member_a', password: 'password123', role: 'user' })
  memberAToken = createSession(memberA.id).token
  memberB = createUser({ username: 'sp_member_b', password: 'password123', role: 'user' })
  memberBToken = createSession(memberB.id).token

  seedUserApi('src_one', 'SourceOne', 'one')
  seedUserApi('src_two', 'SourceTwo', 'two')
  seedUserApi('src_three', 'SourceThree', 'three')

  bindOnlineMedia({
    AVAILABLE_SOURCES: {
      tx: { name: 'QQ音乐', key: 'tx' },
      wy: { name: '网易云音乐', key: 'wy' },
    },
    searchMusic: async () => ({ list: [], total: 0 }),
    searchAlbums: async () => ({ list: [], total: 0 }),
    searchPlaylists: async () => ({ list: [], total: 0 }),
    fetchToplists: async () => [],
    fetchRecommendPlaylists: async () => ({ list: [], total: 0 }),
    fetchPlaylist: async () => ({ info: { name: 'P' }, list: [] }),
    fetchAlbum: async () => ({ info: { name: 'A' }, list: [] }),
  })
  registerCapabilities('test.sp.online', {
    apiVersion: 1,
    capabilities: {
      playUrlResolve: {},
      onlineSearch: {},
      discover: {},
      onlineDownload: {},
      sourceManage: {},
      onlineSubsonic: {},
      podcast: {},
    },
  })

  const app = express()
  app.use(express.json())
  app.use('/api/auth', authRouter)
  app.use('/api/source', requireAuth, sourceRouter)
  app.use('/api/settings', requireAuth, settingsRouter)
  app.use('/api/play', requireAuth, playRouter)
  app.use('/api/search', requireAuth, searchRouter)
  app.use('/api/discover', requireAuth, discoverRouter)
  app.use('/api/playlist', requireAuth, playlistRouter)
  app.use('/api/album', requireAuth, albumRouter)
  app.use('/api/download', requireAuth, downloadRouter)
  app.use('/api/library/album-sync', requireAuth, albumSyncRouter)
  app.use('/api/library/quality-upgrade', requireAuth, qualityUpgradeRouter)
  app.use('/api/plugins', requireAuth, pluginsRouter)
  app.use('/api/backup', requireAuth, backupRouter)
  app.use('/rest', subsonicRouter)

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
  unregisterPlugin('test.sp.online')
  unbindOnlineMedia()
  if (server) {
    await new Promise((resolve) => server.close(resolve))
  }
  fs.rmSync(tmpRoot, { recursive: true, force: true })
})

test('Plan B #1: default 策略严格只读不写死 []，管理员改全局默认全员立即生效', () => {
  const db = getDB()
  db.prepare('DELETE FROM user_settings WHERE user_id IN (?, ?) AND key IN (?, ?)')
    .run(memberA.id, memberB.id, ACTIVE_SOURCE_KEY, SOURCE_POLICY_KEY)
  setGlobalDefaultSourceIds([])

  assert.equal(getUserSourcePolicy(memberA.id), 'default')
  assert.deepEqual(getStoredActiveSourceIds(memberA.id), [])
  const rowAfterEmptyRead = db.prepare(
    'SELECT value FROM user_settings WHERE user_id = ? AND key = ?',
  ).get(memberA.id, ACTIVE_SOURCE_KEY)
  assert.equal(rowAfterEmptyRead, undefined)

  // 管理员设置全员默认激活源后，所有 default 用户立即动态生效
  setGlobalDefaultSourceIds(['src_one', 'src_two'])
  assert.deepEqual(getStoredActiveSourceIds(memberA.id), ['src_one', 'src_two'])
  assert.deepEqual(getStoredActiveSourceIds(memberB.id), ['src_one', 'src_two'])
  assert.equal(getUserSourcePolicy(memberA.id), 'default')
  assert.equal(getUserSourceAccessSummary(memberA.id).isFollowingDefault, true)

  // 管理员通过 add/remove/save 直接维护全员默认，全员立即同步
  addActiveSourceId('src_three')
  assert.deepEqual(getStoredActiveSourceIds(memberA.id), ['src_one', 'src_two', 'src_three'])
  removeActiveSourceId('src_one')
  assert.deepEqual(getStoredActiveSourceIds(memberA.id), ['src_two', 'src_three'])
  assert.equal(listUserIdsUsingSource('src_two').includes(memberA.id), true)
  assert.equal(listUserIdsUsingSource('src_one').length, 0)
})

test('Plan B #2: 历史 custom 存量数据平滑回落 default，disabled 严格 fail-closed 且排除并集', () => {
  const db = getDB()
  setGlobalDefaultSourceIds(['src_one'])

  // 模拟存量数据库残留：memberA 有历史 source.policy = 'custom' + 个人 source.active = ['src_three']
  const upsert = db.prepare(`
    INSERT INTO user_settings (user_id, key, value) VALUES (?, ?, ?)
    ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value
  `)
  upsert.run(memberA.id, SOURCE_POLICY_KEY, 'custom')
  upsert.run(memberA.id, ACTIVE_SOURCE_KEY, JSON.stringify(['src_three']))

  // 运行时与读取摘要一律平滑回落按 default 处理，跟随全员默认 ['src_one']，不报错、不丢失账号
  assert.equal(getUserSourcePolicy(memberA.id), 'default')
  assert.deepEqual(getStoredActiveSourceIds(memberA.id), ['src_one'])
  const summaryA = getUserSourceAccessSummary(memberA.id)
  assert.equal(summaryA.sourcePolicy, 'default')
  assert.equal(summaryA.isFollowingDefault, true)
  assert.deepEqual(summaryA.customSourceIds, [])
  assert.deepEqual(summaryA.effectiveSourceIds, ['src_one'])

  // 并集仅包含全局默认 ['src_one']，不再把历史 custom 的 src_three 纳入加载并集
  assert.deepEqual(getUnionActiveSourceIds(), ['src_one'])
  assert.equal(isSourceActiveForAnyUser('src_three'), false)

  // setUserSourcePolicy 仅接受 default / disabled，传 custom 直接拒绝
  assert.throws(
    () => setUserSourcePolicy(memberA.id, 'custom'),
    (err) => err?.code === 'INVALID_SOURCE_POLICY',
  )

  // memberB 设为 disabled → 严格返回 []，即使人为写入遗留 source.active 也绝不生效
  setUserSourcePolicy(memberB.id, 'disabled')
  upsert.run(memberB.id, ACTIVE_SOURCE_KEY, JSON.stringify(['src_one']))
  assert.equal(getUserSourcePolicy(memberB.id), 'disabled')
  assert.deepEqual(getStoredActiveSourceIds(memberB.id), [])
  assert.equal(listUserIdsUsingSource('src_one').includes(memberB.id), false)

  // removeActiveSourceIdFromAllUsers 同时移除全局默认与残留用户表中的指定源
  saveActiveSourceIds(['src_one', 'src_two'])
  removeActiveSourceIdFromAllUsers('src_two')
  assert.deepEqual(getGlobalActiveSourceIds(), ['src_one'])
  assert.deepEqual(getStoredActiveSourceIds(memberA.id), ['src_one'])
  assert.deepEqual(getStoredActiveSourceIds(memberB.id), [])
})

test('Plan B #3: 历史升级平滑迁移：管理员非空源升为全局默认、旧版写死 [] 恢复、历史自定义用户平滑回落 default 且不覆写清空', () => {
  const db = getDB()
  db.prepare('DELETE FROM settings WHERE key IN (?, ?)').run(ACTIVE_SOURCE_KEY, 'source.defaultInitialized')
  db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(ACTIVE_SOURCE_KEY, '[]')
  db.prepare('DELETE FROM user_settings WHERE key IN (?, ?)').run(ACTIVE_SOURCE_KEY, SOURCE_POLICY_KEY)

  const ins = db.prepare('INSERT INTO user_settings (user_id, key, value) VALUES (?, ?, ?)')
  ins.run(adminUser.id, ACTIVE_SOURCE_KEY, JSON.stringify(['src_one', 'src_two']))
  ins.run(memberA.id, ACTIVE_SOURCE_KEY, '[]')
  ins.run(memberB.id, ACTIVE_SOURCE_KEY, JSON.stringify(['src_three']))

  migrateGlobalActiveSourcesToUsers()

  // 1) 全局默认已从管理员非空激活源平滑初始化
  assert.deepEqual(getGlobalActiveSourceIds(), ['src_one', 'src_two'])
  // 2) 被旧版写死 [] 的 memberA 恢复跟随全局默认
  assert.equal(getUserSourcePolicy(memberA.id), 'default')
  assert.deepEqual(getStoredActiveSourceIds(memberA.id), ['src_one', 'src_two'])
  // 3) 历史有个人 source.active 的 memberB 也平滑回落为 default（不写 custom），跟随全员默认
  assert.equal(getUserSourcePolicy(memberB.id), 'default')
  assert.deepEqual(getStoredActiveSourceIds(memberB.id), ['src_one', 'src_two'])
  const rawPolicyB = db.prepare('SELECT value FROM user_settings WHERE user_id = ? AND key = ?')
    .get(memberB.id, SOURCE_POLICY_KEY)
  assert.notEqual(rawPolicyB?.value, 'custom')

  // 4) 若管理员后续显式清空全员默认，再次重启迁移绝不重新覆写回非空
  setGlobalDefaultSourceIds([])
  migrateGlobalActiveSourcesToUsers()
  assert.deepEqual(getGlobalActiveSourceIds(), [])
  assert.deepEqual(getStoredActiveSourceIds(memberA.id), [])
})

test('Plan B #4: HTTP 路由权限收口：普通用户禁止改音源与切 custom，管理员切换全局默认全员立即生效', async () => {
  unloadSource()
  setGlobalDefaultSourceIds([])
  resetUserActiveSourcesToDefault(adminUser.id)
  resetUserActiveSourcesToDefault(memberA.id)
  resetUserActiveSourcesToDefault(memberB.id)

  // 1) 普通用户调用所有音源写接口一律 403 fail-closed
  const nonAdminDefaultPut = await reqJson('PUT', '/api/source/default-active', memberAToken, { ids: ['src_one'] })
  assert.equal(nonAdminDefaultPut.status, 403)

  const nonAdminAct = await reqJson('POST', '/api/source/activate/src_one', memberAToken)
  assert.equal(nonAdminAct.status, 403)

  const nonAdminDeact = await reqJson('POST', '/api/source/deactivate/src_one', memberAToken)
  assert.equal(nonAdminDeact.status, 403)

  const nonAdminDeactAll = await reqJson('POST', '/api/source/deactivate', memberAToken)
  assert.equal(nonAdminDeactAll.status, 403)

  const nonAdminBatchAct = await reqJson('POST', '/api/source/batch/activate', memberAToken, { ids: ['src_one'] })
  assert.equal(nonAdminBatchAct.status, 403)

  const nonAdminBatchDeact = await reqJson('POST', '/api/source/batch/deactivate', memberAToken, { ids: ['src_one'] })
  assert.equal(nonAdminBatchDeact.status, 403)

  const nonAdminReset = await reqJson('POST', '/api/source/reset-default', memberAToken)
  assert.equal(nonAdminReset.status, 403)

  // 2) 管理员传不存在的音源 ID 返回 400 SOURCE_NOT_FOUND
  const missingDefault = await reqJson('PUT', '/api/source/default-active', adminToken, { ids: ['src_nonexistent'] })
  assert.equal(missingDefault.status, 400)
  assert.equal(missingDefault.json?.code, 'SOURCE_NOT_FOUND')

  // 3) 管理员激活 src_one → 直接写入全员默认并加载沙箱，普通用户立即可见
  const adminAct = await reqJson('POST', '/api/source/activate/src_one', adminToken)
  assert.equal(adminAct.status, 200)
  assert.equal(adminAct.json.sourcePolicy, 'default')
  assert.deepEqual(adminAct.json.activeIds, ['src_one'])
  assert.deepEqual(adminAct.json.globalDefaultIds, ['src_one'])
  assert.equal(getActiveSourceIds().includes('src_one'), true)

  const memberActive1 = await reqJson('GET', '/api/source/active', memberAToken)
  assert.equal(memberActive1.status, 200)
  assert.equal(memberActive1.json.sourcePolicy, 'default')
  assert.equal(memberActive1.json.isFollowingDefault, true)
  assert.deepEqual(memberActive1.json.ids, ['src_one'])

  // GET /api/source/list 保持返回数组兼容，且不含 script 源码
  const listArr = await reqJson('GET', '/api/source/list', memberAToken)
  assert.equal(listArr.status, 200)
  assert.equal(Array.isArray(listArr.json), true)
  assert.equal(listArr.headers.get('x-lemon-source-policy'), 'default')
  const oneInList = listArr.json.find((x) => x.id === 'src_one')
  assert.equal(oneInList?.active, true)
  assert.equal(oneInList?.isGlobalDefault, true)
  assert.equal('script' in oneInList, false)

  // 4) 管理员通过 PUT /api/source/default-active 切换全局默认 → 自动卸载旧源、加载新源，全员同步
  const setDef2 = await reqJson('PUT', '/api/source/default-active', adminToken, { ids: ['src_two', 'src_three'] })
  assert.equal(setDef2.status, 200)
  assert.deepEqual(setDef2.json.ids, ['src_two', 'src_three'])
  assert.equal(getActiveSourceIds().includes('src_one'), false)
  assert.equal(getActiveSourceIds().includes('src_two'), true)
  assert.equal(getActiveSourceIds().includes('src_three'), true)

  const memberActive2 = await reqJson('GET', '/api/source/active', memberAToken)
  assert.deepEqual(memberActive2.json.ids, ['src_two', 'src_three'])

  // 5) 账号策略接口彻底拒绝 custom 与仅传 sourceIds，并禁止将管理员设为 disabled
  const badCustomPut = await reqJson('PUT', `/api/auth/users/${memberB.id}/source-policy`, adminToken, {
    sourcePolicy: 'custom',
    sourceIds: ['src_two'],
  })
  assert.equal(badCustomPut.status, 400)
  assert.equal(badCustomPut.json?.code, 'INVALID_SOURCE_POLICY')

  const badIdsOnlyPut = await reqJson('PUT', `/api/auth/users/${memberB.id}/source-policy`, adminToken, {
    sourceIds: ['src_two'],
  })
  assert.equal(badIdsOnlyPut.status, 400)
  assert.equal(badIdsOnlyPut.json?.code, 'INVALID_SOURCE_POLICY')

  const badCreateCustom = await reqJson('POST', '/api/auth/users', adminToken, {
    username: 'sp_bad_custom_user',
    password: 'password123',
    role: 'user',
    sourcePolicy: 'custom',
    sourceIds: ['src_two'],
  })
  assert.equal(badCreateCustom.status, 400)
  assert.equal(badCreateCustom.json?.code, 'INVALID_SOURCE_POLICY')

  const badPatchCustom = await reqJson('PATCH', `/api/auth/users/${memberB.id}`, adminToken, {
    sourcePolicy: 'custom',
  })
  assert.equal(badPatchCustom.status, 400)
  assert.equal(badPatchCustom.json?.code, 'INVALID_SOURCE_POLICY')

  const disableAdmin = await reqJson('PUT', `/api/auth/users/${adminUser.id}/source-policy`, adminToken, {
    sourcePolicy: 'disabled',
  })
  assert.equal(disableAdmin.status, 400)
  assert.equal(disableAdmin.json?.code, 'ADMIN_SOURCE_DISABLE_FORBIDDEN')

  // 普通用户不能调用 /api/auth/users/:id/source-policy
  const memberSelfPolicy = await reqJson('PUT', `/api/auth/users/${memberA.id}/source-policy`, memberAToken, {
    sourcePolicy: 'disabled',
  })
  assert.equal(memberSelfPolicy.status, 403)

  // 6) 创建用户支持 default / disabled；用户列表正确归一化存量 custom 为 default
  const createdDisabled = await reqJson('POST', '/api/auth/users', adminToken, {
    username: 'sp_created_disabled',
    password: 'password123',
    role: 'user',
    sourcePolicy: 'disabled',
  })
  assert.equal(createdDisabled.status, 200)
  assert.equal(createdDisabled.json.user.sourcePolicy, 'disabled')
  assert.equal(createdDisabled.json.user.activeSourceCount, 0)

  // 人为给 memberA 写入存量 custom 脏记录，GET /api/auth/users 必须平滑展示为 default
  getDB().prepare(`
    INSERT INTO user_settings (user_id, key, value) VALUES (?, ?, ?)
    ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value
  `).run(memberA.id, SOURCE_POLICY_KEY, 'custom')
  const usersList = await reqJson('GET', '/api/auth/users', adminToken)
  assert.equal(usersList.status, 200)
  const listedA = usersList.json.users.find((u) => u.id === memberA.id)
  assert.equal(listedA.sourcePolicy, 'default')
  assert.equal(listedA.activeSourceCount, 2)
  assert.deepEqual(listedA.customSourceIds, [])
})

test('Plan B #5: disabled 账号全链路 fail-closed（展示/平台/搜索/发现/歌单/专辑/播放/下载/音源请求/Subsonic/插件能力查询）', async () => {
  const setDef = await reqJson('PUT', '/api/source/default-active', adminToken, { ids: ['src_one'] })
  assert.equal(setDef.status, 200)
  resetUserActiveSourcesToDefault(memberA.id)

  const patchDisable = await reqJson('PATCH', `/api/auth/users/${memberB.id}`, adminToken, {
    sourcePolicy: 'disabled',
  })
  assert.equal(patchDisable.status, 200)
  assert.equal(patchDisable.json.user.sourcePolicy, 'disabled')
  assert.equal(patchDisable.json.user.activeSourceCount, 0)

  // 1) 工具层：getDisplaySources / getEnabledPlatforms / isPlatformEnabled 一致阻断
  assert.ok(getDisplaySources(memberA.id).tx)
  assert.deepEqual(getDisplaySources(memberB.id), {})
  assert.deepEqual(getEnabledPlatforms(memberB.id), [])
  assert.equal(isPlatformEnabled(memberB.id, 'tx'), false)
  assert.equal(isPlatformEnabled(memberB.id, 'local'), true)

  // 2) source 列表/状态/写/请求接口
  const activeDisabled = await reqJson('GET', '/api/source/active', memberBToken)
  assert.equal(activeDisabled.status, 200)
  assert.equal(activeDisabled.json.sourcePolicy, 'disabled')
  assert.deepEqual(activeDisabled.json.ids, [])
  assert.deepEqual(activeDisabled.json.globalDefaultIds, [])

  const sourceReqBlocked = await reqJson('POST', '/api/source/request', memberBToken, {
    source: 'tx',
    action: 'musicUrl',
    info: { musicInfo: { songId: '1' } },
  })
  assert.equal(sourceReqBlocked.status, 403)
  assert.equal(sourceReqBlocked.json?.code, 'SOURCE_POLICY_DISABLED')

  const disAct = await reqJson('POST', '/api/source/activate/src_one', memberBToken)
  assert.equal(disAct.status, 403)
  assert.equal(disAct.json?.code, 'SOURCE_POLICY_DISABLED')

  // 3) 搜索/发现/歌单/专辑路由全部 fail-closed
  const searchSourcesDisabled = await reqJson('GET', '/api/search/sources', memberBToken)
  assert.equal(searchSourcesDisabled.status, 200)
  assert.deepEqual(searchSourcesDisabled.json?.sources, {})

  const playlistSourcesDisabled = await reqJson('GET', '/api/playlist/sources', memberBToken)
  assert.equal(playlistSourcesDisabled.status, 200)
  assert.deepEqual(playlistSourcesDisabled.json?.sources, {})

  const searchBlocked = await reqJson('GET', '/api/search?keyword=%E6%99%B4%E5%A4%A9&source=tx', memberBToken)
  assert.equal(searchBlocked.status, 403)
  assert.equal(searchBlocked.json?.code, 'SOURCE_POLICY_DISABLED')

  const discoverBlocked = await reqJson('GET', '/api/discover/toplists?source=tx', memberBToken)
  assert.equal(discoverBlocked.status, 403)
  assert.equal(discoverBlocked.json?.code, 'SOURCE_POLICY_DISABLED')

  const playlistBlocked = await reqJson('GET', '/api/playlist/recommend?source=tx', memberBToken)
  assert.equal(playlistBlocked.status, 403)
  assert.equal(playlistBlocked.json?.code, 'SOURCE_POLICY_DISABLED')

  const albumBlocked = await reqJson('GET', '/api/album/search?keyword=test&source=tx', memberBToken)
  assert.equal(albumBlocked.status, 403)
  assert.equal(albumBlocked.json?.code, 'SOURCE_POLICY_DISABLED')

  // 4) 播放/下载/专辑同步/音质升级全链路 403 SOURCE_POLICY_DISABLED
  const playBlocked = await reqJson('POST', '/api/play/url', memberBToken, {
    source: 'tx',
    songId: 'disabled_check_1',
    quality: '128k',
  })
  assert.equal(playBlocked.status, 403)
  assert.equal(playBlocked.json?.code, 'SOURCE_POLICY_DISABLED')

  const downloadAddBlocked = await reqJson('POST', '/api/download/add', memberBToken, {
    tasks: [{ name: '晴天', singer: '周杰伦', source: 'tx', songId: '1' }],
  })
  assert.equal(downloadAddBlocked.status, 403)
  assert.equal(downloadAddBlocked.json?.code, 'SOURCE_POLICY_DISABLED')

  const downloadJobBlocked = await reqJson('POST', '/api/download/playlist-job', memberBToken, {
    playlistId: 'p1',
    tasks: [{ name: '晴天', singer: '周杰伦', source: 'tx', songId: '1' }],
  })
  assert.equal(downloadJobBlocked.status, 403)
  assert.equal(downloadJobBlocked.json?.code, 'SOURCE_POLICY_DISABLED')

  const albumSyncBlocked = await reqJson('POST', '/api/library/album-sync/preview', memberBToken, {
    artist: '周杰伦',
    album: '叶惠美',
  })
  assert.equal(albumSyncBlocked.status, 403)
  assert.equal(albumSyncBlocked.json?.code, 'SOURCE_POLICY_DISABLED')

  const qualityMatchBlocked = await reqJson('POST', '/api/library/quality-upgrade/match', memberBToken, {
    tracks: [],
  })
  assert.equal(qualityMatchBlocked.status, 403)
  assert.equal(qualityMatchBlocked.json?.code, 'SOURCE_POLICY_DISABLED')

  // 5) 插件能力查询 GET /api/plugins/bootstrap 按角色与策略一致裁剪
  const bootAdmin = await reqJson('GET', '/api/plugins/bootstrap', adminToken)
  assert.equal(bootAdmin.status, 200)
  assert.equal(bootAdmin.json?.data?.flags?.hasSourceManage, true)
  assert.equal(bootAdmin.json?.data?.flags?.hasOnlineSearch, true)
  assert.equal(bootAdmin.json?.data?.flags?.onlineDisabled, false)

  const bootMemberDefault = await reqJson('GET', '/api/plugins/bootstrap', memberAToken)
  assert.equal(bootMemberDefault.status, 200)
  assert.equal(bootMemberDefault.json?.data?.flags?.hasSourceManage, false)
  assert.equal(bootMemberDefault.json?.data?.flags?.hasOnlineSearch, true)
  assert.equal(bootMemberDefault.json?.data?.flags?.hasDiscover, true)
  assert.equal(bootMemberDefault.json?.data?.flags?.hasPlayUrl, true)
  assert.equal(bootMemberDefault.json?.data?.flags?.hasAnyOnline, true)
  assert.equal(bootMemberDefault.json?.data?.flags?.onlineDisabled, false)

  const bootMemberDisabled = await reqJson('GET', '/api/plugins/bootstrap', memberBToken)
  assert.equal(bootMemberDisabled.status, 200)
  assert.equal(bootMemberDisabled.json?.data?.flags?.hasSourceManage, false)
  assert.equal(bootMemberDisabled.json?.data?.flags?.hasOnlineSearch, false)
  assert.equal(bootMemberDisabled.json?.data?.flags?.hasDiscover, false)
  assert.equal(bootMemberDisabled.json?.data?.flags?.hasPlayUrl, false)
  assert.equal(bootMemberDisabled.json?.data?.flags?.hasOnlineDownload, false)
  assert.equal(bootMemberDisabled.json?.data?.flags?.hasOnlineSubsonic, false)
  assert.equal(bootMemberDisabled.json?.data?.flags?.hasAnyOnline, false)
  assert.equal(bootMemberDisabled.json?.data?.flags?.onlineDisabled, true)
  assert.equal(bootMemberDisabled.json?.data?.flags?.sourcePolicy, 'disabled')
  // 非在线能力（如播客）不受误伤
  assert.equal(bootMemberDisabled.json?.data?.flags?.hasPodcast, true)
  assert.equal(bootMemberDisabled.json?.data?.registry?.capabilities?.includes('onlineSearch'), false)

  // 6) Subsonic 在线搜索/歌单/专辑对 disabled 用户严格返回空/null（即使显式指定 source=tx）
  const subPlaylists = await searchOnlinePlaylists(memberB.id, '周杰伦', { source: 'tx' })
  assert.deepEqual(subPlaylists, [])
  const subCatalog = await searchOnlineCatalog(memberB.id, '周杰伦', { songLimit: 5, albumLimit: 5, artistLimit: 5 })
  assert.deepEqual(subCatalog, { song: [], album: [], artist: [] })
  assert.equal(await getOnlinePlaylistDetail(memberB.id, 'op-tx-123'), null)
  assert.equal(await getOnlineAlbumDetail(memberB.id, 'oa-tx-123'), null)

  // 7) 管理员恢复 memberB 为 default 后，立即恢复跟随全员默认可用
  const restoreB = await reqJson('PUT', `/api/auth/users/${memberB.id}/source-policy`, adminToken, {
    sourcePolicy: 'default',
  })
  assert.equal(restoreB.status, 200)
  assert.equal(restoreB.json.user.sourcePolicy, 'default')
  assert.equal(restoreB.json.user.activeSourceCount, 1)
  assert.ok(getDisplaySources(memberB.id).tx)
})

test('Plan B #6: 堵住 PUT /api/settings、backup/import 与 Subsonic 提权旁路，并验证 refresh-meta 与空库迁移安全', async () => {
  const db = getDB()
  // 1) PUT /api/settings 对所有角色（含管理员）一律拒接直写 source.policy 与 source.active
  const adminTamperPolicy = await reqJson('PUT', '/api/settings', adminToken, { 'source.policy': 'disabled' })
  assert.equal(adminTamperPolicy.status, 403)
  assert.equal(adminTamperPolicy.json?.code, 'FORBIDDEN')
  assert.deepEqual(adminTamperPolicy.json?.keys, ['source.policy'])
  assert.notEqual(getUserSourcePolicy(adminUser.id), 'disabled')

  const memberTamperActive = await reqJson('PUT', '/api/settings', memberAToken, { 'source.active': '["src_three"]' })
  assert.equal(memberTamperActive.status, 403)
  assert.equal(memberTamperActive.json?.code, 'FORBIDDEN')

  // 2) POST /api/backup/import 跳过直接写入 source.active 与 source.policy
  const setDef = await reqJson('PUT', '/api/source/default-active', adminToken, { ids: ['src_one'] })
  assert.equal(setDef.status, 200)
  db.prepare('DELETE FROM user_settings WHERE user_id = ? AND key IN (?, ?)')
    .run(memberA.id, ACTIVE_SOURCE_KEY, SOURCE_POLICY_KEY)
  setUserSourcePolicy(memberB.id, 'disabled')

  const importDefault = await reqJson('POST', '/api/backup/import', memberAToken, {
    mode: 'merge',
    data: {
      settings: {
        'ui.theme': 'dark',
        'source.active': '["src_two"]',
        'source.policy': 'custom',
      },
    },
  })
  assert.equal(importDefault.status, 200)
  assert.equal(getUserSourcePolicy(memberA.id), 'default')
  assert.deepEqual(getStoredActiveSourceIds(memberA.id), ['src_one'])

  const importDisabled = await reqJson('POST', '/api/backup/import', memberBToken, {
    mode: 'merge',
    data: {
      settings: {
        'source.active': '["src_one"]',
        'source.policy': 'default',
      },
    },
  })
  assert.equal(importDisabled.status, 200)
  assert.equal(getUserSourcePolicy(memberB.id), 'disabled')
  assert.deepEqual(getStoredActiveSourceIds(memberB.id), [])

  // 3) GET /api/settings 权威回传策略与生效源
  const settingsB = await reqJson('GET', '/api/settings', memberBToken)
  assert.equal(settingsB.status, 200)
  assert.equal(settingsB.json['source.policy'], 'disabled')
  assert.equal(settingsB.json['source.active'], '[]')

  // 4) Subsonic updateUser 将 disabled 普通用户提权为 admin 时自动解除 disabled -> default
  const subPromoteUser = createUser({ username: 'sp_sub_promote', password: 'password123', role: 'user' })
  setUserSourcePolicy(subPromoteUser.id, 'disabled')
  assert.equal(getUserSourcePolicy(subPromoteUser.id), 'disabled')

  const subUpdateRes = await reqJson(
    'GET',
    `/rest/updateUser.view?f=json&v=1.16.1&c=sptest&u=sp_admin&p=password123&username=sp_sub_promote&adminRole=true`,
    null,
  )
  assert.equal(subUpdateRes.status, 200)
  assert.equal(subUpdateRes.json?.['subsonic-response']?.status, 'ok')
  assert.equal(findUserById(subPromoteUser.id)?.role, 'admin')
  assert.equal(getUserSourcePolicy(subPromoteUser.id), 'default')
  assert.deepEqual(getStoredActiveSourceIds(subPromoteUser.id), ['src_one'])

  // 5) refresh-meta 返回 isGlobalDefault 且空 user_apis 迁移不引入无效历史 ID
  await reqJson('PUT', '/api/source/default-active', adminToken, { ids: ['src_one', 'src_three'] })
  const refreshRes = await reqJson('POST', '/api/source/refresh-meta', adminToken)
  assert.equal(refreshRes.status, 200)
  assert.equal(refreshRes.json.find((x) => x.id === 'src_one')?.isGlobalDefault, true)
  assert.equal(refreshRes.json.find((x) => x.id === 'src_two')?.isGlobalDefault, false)
  assert.equal(refreshRes.json.find((x) => x.id === 'src_three')?.isGlobalDefault, true)

  const savedApis = db.prepare('SELECT * FROM user_apis').all()
  try {
    db.prepare('DELETE FROM user_apis').run()
    db.prepare('DELETE FROM settings WHERE key IN (?, ?)').run(ACTIVE_SOURCE_KEY, 'source.defaultInitialized')
    db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(ACTIVE_SOURCE_KEY, '[]')
    db.prepare('DELETE FROM user_settings WHERE user_id = ? AND key IN (?, ?)')
      .run(adminUser.id, ACTIVE_SOURCE_KEY, SOURCE_POLICY_KEY)
    db.prepare('INSERT INTO user_settings (user_id, key, value) VALUES (?, ?, ?)')
      .run(adminUser.id, ACTIVE_SOURCE_KEY, JSON.stringify(['legacy_ghost_source']))

    migrateGlobalActiveSourcesToUsers()
    assert.deepEqual(getGlobalActiveSourceIds(), [])
  } finally {
    const restore = db.prepare(`
      INSERT OR REPLACE INTO user_apis (id, name, description, script, author, version, homepage, sources)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `)
    for (const row of savedApis) {
      restore.run(row.id, row.name, row.description, row.script, row.author, row.version, row.homepage, row.sources)
    }
  }
})
