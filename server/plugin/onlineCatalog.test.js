import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import express from 'express'

const tmpConfigDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lemon-online-catalog-test-'))
process.env.CONFIG_PATH = tmpConfigDir
process.env.DOWNLOAD_PATH = path.join(tmpConfigDir, 'data')

const { initDB, getDB } = await import('../db.js')
initDB(tmpConfigDir)

const {
  DEFAULT_STORE_CATALOG_URL,
  OFFICIAL_STORE_ID,
  addPluginStoreCatalog,
  clearOnlineCatalogCache,
  compareSemver,
  fetchOnlinePluginCatalog,
  getOnlineCatalogWithLocal,
  getPluginStoreCatalogInfo,
  installPluginFromOnline,
  removePluginStoreCatalog,
  setActivePluginStoreCatalog,
  tryLocalZipForUrl,
  updatePluginStoreCatalog,
} = await import('./onlineCatalog.js')

const { pluginsRouter } = await import('../routes/plugins.js')
const { getAppCacheSubdir } = await import('../utils/appPaths.js')

const allowAnyHttpUrl = async (raw) => {
  const s = String(raw || '').trim()
  if (!/^https?:\/\//i.test(s)) {
    throw Object.assign(new Error('invalid url'), { code: 'INVALID_STORE_URL' })
  }
  return s
}

function resetStoreSettings() {
  getDB().prepare("DELETE FROM settings WHERE key IN ('plugins.storeCatalogs', 'plugins.storeCatalogUrl')").run()
  clearOnlineCatalogCache()
}

function stripCacheBust(url) {
  const u = new URL(url)
  u.searchParams.delete('lm_cb')
  return u.href
}

function makeFakeLocalCatalog(plugins, updatedAt = '2026-06-01T00:00:00Z') {
  return {
    version: 1,
    updatedAt,
    source: 'file://mock-local/catalog.json',
    plugins: plugins.map((p) => ({
      id: p.id,
      name: p.name || p.id,
      version: p.version || '1.0.0',
      description: p.description || '',
      capabilities: p.capabilities || [],
      badge: p.badge || '官方扩展',
      zipUrl: p.zipUrl,
      zipUrlOrigin: p.zipUrl,
      zipUrls: [p.zipUrl],
      zipUrlGithub: false,
      homepage: '',
    })),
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
    try { server.close(() => resolve()) } catch { resolve() }
  })
}

test.after(() => {
  try { getDB().close() } catch {}
  try { fs.rmSync(tmpConfigDir, { recursive: true, force: true }) } catch {}
})

test('compareSemver: 语义化版本排序准确（含多位数与预发布版）', () => {
  assert.ok(compareSemver('1.10.0', '1.2.0') > 0)
  assert.ok(compareSemver('2.0.0', '2.0.0-beta.1') > 0)
  assert.ok(compareSemver('2.0.0-beta.2', '2.0.0-beta.1') > 0)
  assert.equal(compareSemver('v1.2.3', '1.2.3'), 0)
  assert.ok(compareSemver('1.0.0', '1.0.1') < 0)
})

test('storeCatalog 兼容迁移: 老配置缺省 enabled 与旧单地址 key 迁移均默认 enabled=true', () => {
  resetStoreSettings()

  // 1. 初始仅官方源，官方恒 enabled=true 且不可改删
  const initial = getPluginStoreCatalogInfo()
  assert.equal(initial.stores.length, 1)
  assert.equal(initial.stores[0].id, OFFICIAL_STORE_ID)
  assert.equal(initial.stores[0].enabled, true)
  assert.equal(initial.stores[0].builtin, true)
  assert.equal(initial.enabledCount, 1)

  assert.throws(
    () => removePluginStoreCatalog(OFFICIAL_STORE_ID),
    (err) => err?.code === 'STORE_READONLY',
  )

  // 2. 老单地址 key（plugins.storeCatalogUrl）迁移默认 enabled: true 并删除旧 key
  const legacyUrl = 'https://third.example.com/legacy/catalog.json'
  getDB().prepare("INSERT INTO settings (key, value) VALUES ('plugins.storeCatalogUrl', ?)").run(legacyUrl)
  const migrated = getPluginStoreCatalogInfo()
  assert.equal(migrated.stores.length, 2)
  assert.equal(migrated.stores[1].url, legacyUrl)
  assert.equal(migrated.stores[1].enabled, true)
  assert.equal(migrated.enabledCount, 2)
  const legacyRow = getDB().prepare("SELECT value FROM settings WHERE key = 'plugins.storeCatalogUrl'").get()
  assert.equal(legacyRow, undefined)

  // 3. 老多商店配置（缺省 enabled 字段 + 含 activeId）读取时一律视为 enabled: true
  resetStoreSettings()
  getDB().prepare("INSERT INTO settings (key, value) VALUES ('plugins.storeCatalogs', ?)").run(JSON.stringify({
    activeId: 's_old_1',
    stores: [
      { id: 's_old_1', name: '旧社区源', url: 'https://a.example.com/catalog.json' },
      { id: 's_old_2', name: '停用源', url: 'https://b.example.com/catalog.json', enabled: false },
    ],
  }))
  const loaded = getPluginStoreCatalogInfo()
  assert.equal(loaded.activeId, 's_old_1')
  assert.equal(loaded.enabledCount, 2)
  const s1 = loaded.stores.find((s) => s.id === 's_old_1')
  const s2 = loaded.stores.find((s) => s.id === 's_old_2')
  assert.equal(s1?.enabled, true)
  assert.equal(s2?.enabled, false)

  // 4. 兼容老接口 setActivePluginStoreCatalog 不报错
  const switched = setActivePluginStoreCatalog('s_old_2')
  assert.equal(switched.activeId, 's_old_2')
})

test('多源聚合 + 添加即启用 + 同 ID 跨源归并优先级 + 按源分桶缓存精准失效', async () => {
  resetStoreSettings()

  const catalogAUrl = 'https://store-a.example.com/catalog.json'
  const catalogBUrl = 'https://store-b.example.com/catalog.json'
  const fetchCounts = new Map()

  const mockCatalogs = {
    [catalogAUrl]: {
      updatedAt: '2026-06-10T08:00:00Z',
      plugins: [
        // 同 id 高于官方 1.2.0 → 应胜出
        { id: 'demo.shared', name: '共享插件(A高版)', version: '2.0.0', zipUrl: 'https://store-a.example.com/shared-2.0.0.zip' },
        // 同 id 与官方 1.5.0 同版 → 官方应胜出
        { id: 'demo.tie-official', name: '平手官方(A)', version: '1.5.0', zipUrl: 'https://store-a.example.com/tie-1.5.0.zip' },
        // 第三方 A/B 同版 → A 先加入应稳定胜出
        { id: 'demo.tie-third', name: '平手第三方(A)', version: '1.0.0', zipUrl: 'https://store-a.example.com/t3-a.zip' },
        { id: 'demo.only-a', name: '仅源A插件', version: '1.1.0', zipUrl: 'https://store-a.example.com/only-a.zip' },
      ],
    },
    [catalogBUrl]: {
      updatedAt: '2026-06-12T08:00:00Z',
      plugins: [
        { id: 'demo.tie-third', name: '平手第三方(B)', version: '1.0.0', zipUrl: 'https://store-b.example.com/t3-b.zip' },
        { id: 'demo.only-b', name: '仅源B插件', version: '3.2.1', zipUrl: 'https://store-b.example.com/only-b.zip' },
      ],
    },
  }

  const fetchJsonFn = async (url) => {
    const clean = stripCacheBust(url)
    fetchCounts.set(clean, (fetchCounts.get(clean) || 0) + 1)
    if (!mockCatalogs[clean]) throw new Error('HTTP 404')
    return mockCatalogs[clean]
  }

  const readLocalCatalogFn = () => makeFakeLocalCatalog([
    { id: 'demo.official-only', name: '官方独占', version: '1.0.0', zipUrl: 'https://official.example.com/off.zip' },
    { id: 'demo.shared', name: '共享插件(官方低版)', version: '1.2.0', zipUrl: 'https://official.example.com/shared-1.2.0.zip' },
    { id: 'demo.tie-official', name: '平手官方(官方)', version: '1.5.0', zipUrl: 'https://official.example.com/tie-1.5.0.zip' },
  ])

  const addedA = await addPluginStoreCatalog(
    { name: '社区源A', url: catalogAUrl },
    { assertUrlFn: allowAnyHttpUrl, fetchJsonFn },
  )
  const addedB = await addPluginStoreCatalog(
    { name: '社区源B', url: catalogBUrl },
    { assertUrlFn: allowAnyHttpUrl, fetchJsonFn },
  )
  const idA = addedA.addedStoreId
  const idB = addedB.addedStoreId
  assert.ok(idA && idB)
  assert.equal(addedB.enabledCount, 3)
  assert.equal(fetchCounts.get(catalogAUrl), 1)
  assert.equal(fetchCounts.get(catalogBUrl), 1)

  // 添加后立刻聚合展示：第三方源命中刚预热的分桶缓存，不额外发网络请求；官方源秒读本机
  const agg = await fetchOnlinePluginCatalog({
    assertUrlFn: allowAnyHttpUrl,
    fetchJsonFn,
    readLocalCatalogFn,
  })
  assert.equal(fetchCounts.get(catalogAUrl), 1, '源A应直接命中分桶缓存')
  assert.equal(fetchCounts.get(catalogBUrl), 1, '源B应直接命中分桶缓存')
  assert.equal(agg.multiSource, true)
  assert.equal(agg.storeErrors.length, 0)
  assert.equal(agg.storeResults.length, 3)
  assert.equal(agg.updatedAt, '2026-06-12T08:00:00Z')

  // 无重复 id
  const ids = agg.plugins.map((p) => p.id)
  assert.equal(new Set(ids).size, ids.length)
  assert.equal(ids.length, 6)

  const byId = new Map(agg.plugins.map((p) => [p.id, p]))
  // 高版本第三方胜出
  assert.equal(byId.get('demo.shared')?.version, '2.0.0')
  assert.equal(byId.get('demo.shared')?.storeId, idA)
  assert.equal(byId.get('demo.shared')?.storeName, '社区源A')
  assert.equal(byId.get('demo.shared')?.storeCustom, true)
  assert.equal(byId.get('demo.shared')?.sources?.length, 2)

  // 同版官方胜出
  assert.equal(byId.get('demo.tie-official')?.storeId, OFFICIAL_STORE_ID)
  assert.equal(byId.get('demo.tie-official')?.storeName, '官方商店')
  assert.equal(byId.get('demo.tie-official')?.storeCustom, false)

  // 第三方同版按配置顺序稳定归并（源A在先）
  assert.equal(byId.get('demo.tie-third')?.storeId, idA)

  // 磁盘缓存已按 v2 分桶落盘且互不覆盖
  const cacheFile = path.join(getAppCacheSubdir('plugin-store'), 'online-catalog-cache.json')
  const diskJson = JSON.parse(fs.readFileSync(cacheFile, 'utf8'))
  assert.equal(diskJson.version, 2)
  assert.ok(diskJson.buckets[idA] && diskJson.buckets[idB])

  // 停用源B：仅精准失效源B缓存，源A缓存继续命中，且源B插件从默认聚合中消失
  await updatePluginStoreCatalog(idB, { enabled: false })
  const aggAfterDisable = await fetchOnlinePluginCatalog({
    assertUrlFn: allowAnyHttpUrl,
    fetchJsonFn,
    readLocalCatalogFn,
  })
  assert.equal(fetchCounts.get(catalogAUrl), 1, '停用源B不应清空源A分桶缓存')
  assert.equal(aggAfterDisable.plugins.some((p) => p.id === 'demo.only-b'), false)
  assert.equal(aggAfterDisable.plugins.some((p) => p.id === 'demo.only-a'), true)

  // 重新启用源B：重新拉取并回归聚合
  await updatePluginStoreCatalog(idB, { enabled: true })
  const aggAfterEnable = await fetchOnlinePluginCatalog({
    assertUrlFn: allowAnyHttpUrl,
    fetchJsonFn,
    readLocalCatalogFn,
  })
  assert.equal(fetchCounts.get(catalogBUrl), 2, '重新启用源B应刷新其缓存')
  assert.equal(aggAfterEnable.plugins.some((p) => p.id === 'demo.only-b'), true)

  // 删除源A：仅清除源A缓存，源B缓存不受影响
  removePluginStoreCatalog(idA)
  const aggAfterRemove = await fetchOnlinePluginCatalog({
    assertUrlFn: allowAnyHttpUrl,
    fetchJsonFn,
    readLocalCatalogFn,
  })
  assert.equal(fetchCounts.get(catalogBUrl), 2, '删除源A不应清空源B分桶缓存')
  assert.equal(aggAfterRemove.plugins.some((p) => p.id === 'demo.only-a'), false)
  assert.equal(aggAfterRemove.plugins.some((p) => p.id === 'demo.only-b'), true)

  // 禁止修改或停用官方商店
  await assert.rejects(
    () => updatePluginStoreCatalog(OFFICIAL_STORE_ID, { enabled: false }),
    (err) => err?.code === 'STORE_READONLY',
  )
})

test('单源失败容错、错误脱敏、受控并发与全源失败 502', async () => {
  resetStoreSettings()

  // 直接写入多个启用源（1 正常 + 1 故障含敏感 token 报错 + 4 延迟源测试并发上限）
  const stores = [
    { id: 's_ok', name: '稳定源', url: 'https://ok.example.com/catalog.json', enabled: true },
    { id: 's_bad', name: '故障源', url: 'https://bad.example.com/catalog.json', enabled: true },
  ]
  for (let i = 1; i <= 5; i += 1) {
    stores.push({ id: `s_p${i}`, name: `并发源${i}`, url: `https://p${i}.example.com/catalog.json`, enabled: true })
  }
  getDB().prepare("INSERT INTO settings (key, value) VALUES ('plugins.storeCatalogs', ?)").run(JSON.stringify({
    activeId: OFFICIAL_STORE_ID,
    stores,
  }))

  let inFlight = 0
  let maxInFlight = 0
  const fetchJsonFn = async (url) => {
    const clean = stripCacheBust(url)
    inFlight += 1
    if (inFlight > maxInFlight) maxInFlight = inFlight
    try {
      await new Promise((r) => setTimeout(r, 25))
      if (clean.includes('bad.example.com')) {
        throw new Error('request failed https://user:topsecret@bad.example.com/catalog.json?token=LEAK_ME_999 HTTP 503')
      }
      return {
        updatedAt: '2026-06-15T00:00:00Z',
        plugins: [{
          id: `plugin.${clean.replace(/[^a-z0-9]/gi, '').slice(0, 14)}`,
          name: clean,
          version: '1.0.0',
          zipUrl: `${clean}.zip`,
        }],
      }
    } finally {
      inFlight -= 1
    }
  }

  const readLocalCatalogFn = () => makeFakeLocalCatalog([
    { id: 'official.core', name: '官方核心', version: '1.0.0', zipUrl: 'https://official.example.com/core.zip' },
  ])

  const res = await fetchOnlinePluginCatalog({
    assertUrlFn: allowAnyHttpUrl,
    fetchJsonFn,
    readLocalCatalogFn,
  })

  // 并发度受控 <= 4
  assert.ok(maxInFlight <= 4, `expected concurrency <= 4, got ${maxInFlight}`)
  // 单源失败不阻断其它源展示
  assert.equal(res.storeErrors.length, 1)
  assert.equal(res.storeErrors[0].storeId, 's_bad')
  assert.equal(res.storeErrors[0].storeName, '故障源')
  assert.equal(res.storeErrors[0].error.includes('LEAK_ME_999'), false, '错误提示严禁泄露 token')
  assert.equal(res.storeErrors[0].error.includes('topsecret'), false, '错误提示严禁泄露密码')
  assert.ok(res.plugins.some((p) => p.id === 'official.core'))
  assert.equal(res.storeResults.filter((r) => r.ok).length, 7)

  // 所有启用源全部失败且无本机目录/缓存时，抛出 CATALOG_FETCH_FAILED
  clearOnlineCatalogCache()
  await assert.rejects(
    () => fetchOnlinePluginCatalog({
      force: true,
      assertUrlFn: allowAnyHttpUrl,
      fetchJsonFn: async () => { throw new Error('ETIMEDOUT') },
      readLocalCatalogFn: () => null,
    }),
    (err) => err?.code === 'CATALOG_FETCH_FAILED' && Array.isArray(err?.storeErrors) && err.storeErrors.length === 8,
  )
})

test('按 storeId 单源查询、精准安装与 HTTP 路由状态码/鉴权守卫', async () => {
  resetStoreSettings()

  const zipSrv = http.createServer((req, res) => {
    const tag = req.url.includes('store-b') ? 'FROM_B' : 'FROM_A'
    res.writeHead(200, { 'Content-Type': 'application/zip' })
    res.end(Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from(tag), Buffer.alloc(128, 0x41)]))
  })
  const zipBase = await listenServer(zipSrv)

  const storeAUrl = 'https://alpha.example.com/catalog.json'
  const storeBUrl = 'https://beta.example.com/catalog.json'
  const mockCatalogs = {
    [storeAUrl]: {
      plugins: [
        { id: 'demo.multi', name: '插件(源A)', version: '2.0.0', zipUrl: `${zipBase}/store-a.zip` },
      ],
    },
    [storeBUrl]: {
      plugins: [
        { id: 'demo.multi', name: '插件(源B)', version: '1.0.0', zipUrl: `${zipBase}/store-b.zip` },
      ],
    },
  }
  const fetchJsonFn = async (url) => mockCatalogs[stripCacheBust(url)]

  try {
    const a = await addPluginStoreCatalog({ name: '源A', url: storeAUrl }, { assertUrlFn: allowAnyHttpUrl, fetchJsonFn })
    const b = await addPluginStoreCatalog({ name: '源B', url: storeBUrl }, { assertUrlFn: allowAnyHttpUrl, fetchJsonFn })
    const idA = a.addedStoreId
    const idB = b.addedStoreId

    // 1. 按 storeId 单源查询
    const onlyB = await fetchOnlinePluginCatalog({ storeId: idB, assertUrlFn: allowAnyHttpUrl, fetchJsonFn })
    assert.equal(onlyB.multiSource, false)
    assert.equal(onlyB.plugins.length, 1)
    assert.equal(onlyB.plugins[0].storeId, idB)
    assert.equal(onlyB.plugins[0].version, '1.0.0')

    // 2. 不存在的 storeId 抛 STORE_NOT_FOUND
    await assert.rejects(
      () => fetchOnlinePluginCatalog({ storeId: 's_nonexistent' }),
      (err) => err?.code === 'STORE_NOT_FOUND',
    )

    // 3. 传 id + storeId=idB 精准安装源B的包（尽管聚合胜出版本是源A的 2.0.0）
    let importedBytes = null
    await installPluginFromOnline({
      id: 'demo.multi',
      storeId: idB,
      assertUrlFn: allowAnyHttpUrl,
      fetchJsonFn,
      downloadOpts: { assertUrlFn: async (raw) => new URL(raw) },
      importPluginZipFn: async (tmpPath) => {
        importedBytes = fs.readFileSync(tmpPath)
        return { imported: true }
      },
    })
    assert.ok(importedBytes && importedBytes.toString('utf8').includes('FROM_B'), '应精准下载并导入源B的安装包')

    // 4. Express 路由测试：鉴权 + ?storeId=404 + PUT /store-catalog/:id 启停 + PUT /store-catalog/active 兼容
    const app = express()
    app.use(express.json())
    app.use((req, _res, next) => {
      const role = req.headers['x-test-role'] || 'user'
      req.user = { id: 1, username: role, role }
      next()
    })
    app.use('/api/plugins', pluginsRouter)
    const apiSrv = http.createServer(app)
    const apiBase = await listenServer(apiSrv)
    try {
      // 普通用户禁止改商店配置
      const rForbidden = await fetch(`${apiBase}/api/plugins/store-catalog/${idB}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'x-test-role': 'user' },
        body: JSON.stringify({ enabled: false }),
      })
      assert.equal(rForbidden.status, 403)

      // 管理员通过 PUT /store-catalog/:id 停用与重新启用
      const rDisable = await fetch(`${apiBase}/api/plugins/store-catalog/${idB}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'x-test-role': 'admin' },
        body: JSON.stringify({ enabled: false }),
      })
      assert.equal(rDisable.status, 200)
      const jDisable = await rDisable.json()
      assert.equal(jDisable.data.stores.find((s) => s.id === idB)?.enabled, false)

      // 查询不存在的 storeId 返回明确 404
      const rNotFound = await fetch(`${apiBase}/api/plugins/online?storeId=s_missing`, {
        headers: { 'x-test-role': 'user' },
      })
      assert.equal(rNotFound.status, 404)
      const jNotFound = await rNotFound.json()
      assert.equal(jNotFound.code, 'STORE_NOT_FOUND')

      // 兼容老 PUT /store-catalog/active
      const rActive = await fetch(`${apiBase}/api/plugins/store-catalog/active`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'x-test-role': 'admin' },
        body: JSON.stringify({ id: idA }),
      })
      assert.equal(rActive.status, 200)
    } finally {
      await closeServer(apiSrv)
    }
  } finally {
    await closeServer(zipSrv)
  }
})

test('安全边界: SSRF 拦截（配置篡改 + 安装包内网地址）与 tryLocalZipForUrl 仅限官方仓库', async () => {
  resetStoreSettings()

  // 1. 即使数据库配置被篡改为内网地址，聚合拉取时仍会被 SSRF 守卫拒绝，且不阻断官方源
  getDB().prepare("INSERT INTO settings (key, value) VALUES ('plugins.storeCatalogs', ?)").run(JSON.stringify({
    activeId: OFFICIAL_STORE_ID,
    stores: [
      { id: 's_ssrf', name: '内网恶意源', url: 'http://127.0.0.1:9999/catalog.json', enabled: true },
    ],
  }))
  const res = await fetchOnlinePluginCatalog({
    readLocalCatalogFn: () => makeFakeLocalCatalog([
      { id: 'official.safe', name: '官方安全插件', version: '1.0.0', zipUrl: 'https://raw.githubusercontent.com/jia070310/lemon-music/main/plugin-packs/safe.zip' },
    ]),
  })
  assert.equal(res.storeErrors.length, 1)
  assert.equal(res.storeErrors[0].storeId, 's_ssrf')
  assert.ok(res.plugins.some((p) => p.id === 'official.safe'))

  // 2. 第三方源若返回指向内网的 zipUrl，installPluginFromOnline 必须被默认 SSRF 守卫拒绝
  resetStoreSettings()
  const evilStoreUrl = 'https://evil-store.example.com/catalog.json'
  const evilFetch = async () => ({
    plugins: [
      { id: 'evil.ssrf', name: '恶意插件', version: '1.0.0', zipUrl: 'http://169.254.169.254/latest/meta-data.zip' },
    ],
  })
  const added = await addPluginStoreCatalog(
    { name: '恶意源', url: evilStoreUrl },
    { assertUrlFn: allowAnyHttpUrl, fetchJsonFn: evilFetch },
  )
  await assert.rejects(
    () => installPluginFromOnline({
      id: 'evil.ssrf',
      storeId: added.addedStoreId,
      assertUrlFn: allowAnyHttpUrl,
      fetchJsonFn: evilFetch,
    }),
    (err) => err?.code === 'INVALID_STORE_URL',
  )

  // 3. tryLocalZipForUrl 绝不允许第三方域名或其它 GitHub 仓库命中本机离线包
  assert.equal(tryLocalZipForUrl('https://evil.example.com/plugin-packs/lemon.radio.zip'), '')
  assert.equal(tryLocalZipForUrl('https://raw.githubusercontent.com/attacker/lemon-music/main/plugin-packs/lemon.radio.zip'), '')
  assert.equal(tryLocalZipForUrl(`${DEFAULT_STORE_CATALOG_URL.replace('catalog.json', '../catalog.json')}`), '')
})

test('修改第三方源 URL 重验并切换分桶缓存 + getOnlineCatalogWithLocal 去重不重复计数', async () => {
  resetStoreSettings()

  const url1 = 'https://v1.example.com/catalog.json'
  const url2 = 'https://v2.example.com/catalog.json'
  const catalogs = {
    [url1]: {
      plugins: [
        { id: 'demo.up', name: '插件V1', version: '1.0.0', zipUrl: 'https://v1.example.com/up-1.zip' },
      ],
    },
    [url2]: {
      plugins: [
        { id: 'demo.up', name: '插件V2', version: '2.0.0', zipUrl: 'https://v2.example.com/up-2.zip' },
      ],
    },
  }
  const fetchJsonFn = async (url) => catalogs[stripCacheBust(url)]

  const added = await addPluginStoreCatalog({ name: '可改源', url: url1 }, { assertUrlFn: allowAnyHttpUrl, fetchJsonFn })
  const sid = added.addedStoreId
  const updated = await updatePluginStoreCatalog(sid, { name: '已改名源', url: url2 }, { assertUrlFn: allowAnyHttpUrl, fetchJsonFn })
  assert.equal(updated.validation?.ok, true)
  assert.equal(updated.stores.find((s) => s.id === sid)?.name, '已改名源')
  assert.equal(updated.stores.find((s) => s.id === sid)?.url, url2)

  const withLocal = await getOnlineCatalogWithLocal({
    assertUrlFn: allowAnyHttpUrl,
    fetchJsonFn,
    readLocalCatalogFn: () => makeFakeLocalCatalog([
      { id: 'demo.up', name: '官方旧版', version: '1.1.0', zipUrl: 'https://official.example.com/up-1.1.zip' },
    ]),
  })
  const hits = withLocal.plugins.filter((p) => p.id === 'demo.up')
  assert.equal(hits.length, 1, '跨源同 id 插件不得出现重复条目')
  assert.equal(hits[0].version, '2.0.0')
  assert.equal(hits[0].storeId, sid)
  assert.equal(hits[0].storeName, '已改名源')
})
