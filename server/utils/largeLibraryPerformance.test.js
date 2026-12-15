import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { performance } from 'node:perf_hooks'
import express from 'express'

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'lemon-large-lib-perf-'))
const cfgDir = path.join(tmpRoot, 'config')
const musicRoot = path.join(tmpRoot, 'music')
const siblingRoot = path.join(tmpRoot, 'music2')
const siblingDashRoot = path.join(tmpRoot, 'music-bak')
const subDirA = path.join(musicRoot, '华语流行')
const subDirB = path.join(musicRoot, '粤语经典')
const flacTestDir = path.join(musicRoot, 'flac-check')
const emptyDir = path.join(musicRoot, 'empty-unindexed')

fs.mkdirSync(cfgDir, { recursive: true })
fs.mkdirSync(subDirA, { recursive: true })
fs.mkdirSync(subDirB, { recursive: true })
fs.mkdirSync(flacTestDir, { recursive: true })
fs.mkdirSync(emptyDir, { recursive: true })
fs.mkdirSync(siblingRoot, { recursive: true })
fs.mkdirSync(siblingDashRoot, { recursive: true })

const prevConfigPath = process.env.CONFIG_PATH
const prevDataDir = process.env.LEMON_DATA_DIR
process.env.CONFIG_PATH = cfgDir
process.env.LEMON_DATA_DIR = cfgDir

const { initDB, getDB } = await import('../db.js')
initDB(cfgDir)

const {
  ensureLibraryCacheTable,
  buildDirSqlFilter,
  matchOnlineSongsInLibrary,
  findIndexedExistingForDownload,
  queryArtists,
  queryAlbums,
  queryGenres,
  queryArtistStatsByNames,
  queryTagFilesFromIndex,
  enrichFilesFromCache,
  upsertCacheEntry,
  removeCachePaths,
  clearAllCachedTracksMemo,
} = await import('./libraryCache.js')
const { addMusicPath } = await import('./filePaths.js')
const { downloadRouter } = await import('../routes/download.js')
const { tagRouter } = await import('../routes/tag.js')
const { libraryRouter } = await import('../routes/library.js')

ensureLibraryCacheTable()
addMusicPath(musicRoot)

// 创建若干真实音频文件（覆盖首段、5万行后、10.6万行末尾、仅文件名无标签、繁简体、兄弟目录隔离）
const realFiles = {
  early: path.join(subDirA, '周杰伦 - 晴天.flac'),
  after50k: path.join(subDirA, '林俊杰 - 江南.flac'),
  atTail: path.join(subDirB, '陈奕迅 - 富士山下.flac'),
  filenameOnly: path.join(subDirB, '06. 刘德华 - 在梦里.flac'),
  traditional: path.join(subDirA, '鄧紫棋 - 泡沫.mp3'),
  topLevel: path.join(musicRoot, '单层直属歌曲.mp3'),
  siblingLeak: path.join(siblingRoot, '陈奕迅 - 十年.flac'),
  siblingDashLeak: path.join(siblingDashRoot, '王菲 - 红豆.flac'),
}
for (const fp of Object.values(realFiles)) {
  fs.writeFileSync(fp, Buffer.from('fLaC' + '0'.repeat(64)))
}

// 伪 FLAC 扫描样本：真 FLAC (>256KB)、假 FLAC (MP3 头)、过小 FLAC (<256KB)
const flacSamples = {
  realFlac: path.join(flacTestDir, 'real-lossless.flac'),
  fakeMp3Flac: path.join(flacTestDir, 'fake-mp3.flac'),
  tinyFlac: path.join(flacTestDir, 'tiny-truncated.flac'),
}
const realFlacBuf = Buffer.alloc(300 * 1024, 0)
realFlacBuf.write('fLaC', 0, 'ascii')
fs.writeFileSync(flacSamples.realFlac, realFlacBuf)
const fakeMp3Buf = Buffer.alloc(400 * 1024, 0)
fakeMp3Buf.write('ID3', 0, 'ascii')
fakeMp3Buf[3] = 3
fakeMp3Buf[6] = 0
fakeMp3Buf[7] = 0
fakeMp3Buf[8] = 0
fakeMp3Buf[9] = 16
fakeMp3Buf[26] = 0xff
fakeMp3Buf[27] = 0xfb
fs.writeFileSync(flacSamples.fakeMp3Flac, fakeMp3Buf)
const tinyFlacBuf = Buffer.alloc(12 * 1024, 0)
tinyFlacBuf.write('fLaC', 0, 'ascii')
fs.writeFileSync(flacSamples.tinyFlac, tinyFlacBuf)

const TOTAL_TARGET_ROWS = 106_095
const db = getDB()

// 批量灌入 106,095 行 library_index（含兄弟目录隔离数据）
{
  const t0 = performance.now()
  const insert = db.prepare(`
    INSERT OR REPLACE INTO library_index (
      file_path, mtime, size, meta_json, scanned_at, track_id, file_base,
      title, artist, album_artist, album, year, genre, duration, format, track_no, has_picture, has_lyrics
    ) VALUES (?, ?, ?, ?, unixepoch(), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const genres = ['流行', '摇滚', '民谣', '爵士', '电子', '古典', '国风', 'R&B', '流行/民谣', '粤语流行']
  const insertAll = db.transaction(() => {
    const specialRows = new Map([
      [100, { fp: realFiles.early, title: '晴天', artist: '周杰伦', album: '叶惠美', genre: '流行', fb: '周杰伦 - 晴天' }],
      [60_000, { fp: realFiles.after50k, title: '江南', artist: '林俊杰', album: '第二天堂', genre: '流行', fb: '林俊杰 - 江南' }],
      [85_000, { fp: realFiles.filenameOnly, title: '', artist: '', album: '', genre: '粤语流行', fb: '刘德华 - 在梦里' }],
      [90_000, { fp: realFiles.traditional, title: '泡沫 (國語)', artist: '鄧紫棋', album: 'Xposed', genre: '流行', fb: '鄧紫棋 - 泡沫' }],
      [95_000, { fp: realFiles.topLevel, title: '单层直属歌曲', artist: '测试歌手', album: '测试单曲', genre: '民谣', fb: '单层直属歌曲' }],
      [TOTAL_TARGET_ROWS, { fp: realFiles.atTail, title: '富士山下', artist: '陈奕迅', album: 'What\'s Going On...?', genre: '粤语流行', fb: '陈奕迅 - 富士山下' }],
    ])
    for (let i = 1; i <= TOTAL_TARGET_ROWS; i += 1) {
      const sp = specialRows.get(i)
      if (sp) {
        const st = fs.statSync(sp.fp)
        const meta = JSON.stringify({
          fileName: path.basename(sp.fp),
          title: sp.title,
          artist: sp.artist,
          album: sp.album,
          genre: sp.genre,
          format: path.extname(sp.fp).slice(1),
          hasPicture: true,
          hasLyrics: true,
        })
        insert.run(
          sp.fp, st.mtimeMs, st.size, meta, `tid-sp-${i}`, sp.fb,
          sp.title, sp.artist, sp.artist, sp.album, '2020', sp.genre, 240,
          path.extname(sp.fp).slice(1), String(i % 20), 1, 1,
        )
        continue
      }
      const artistIdx = i % 1500
      const albumIdx = i % 6000
      const artist = `歌手_${artistIdx}`
      const album = `专辑_${albumIdx}`
      const title = `曲目_${i}`
      const genre = genres[i % genres.length]
      const dir = i % 2 === 0 ? subDirA : subDirB
      const fp = path.join(dir, `batch_${Math.floor(i / 500)}`, `${artist} - ${title}.flac`)
      const fb = `${artist.toLowerCase()} - ${title.toLowerCase()}`
      insert.run(
        fp, 1700000000000 + i, 25000000, '{}', `tid-${i}`, fb,
        title, artist, artist, album, String(2000 + (i % 25)), genre, 210, 'flac', String((i % 12) + 1), i % 3 === 0 ? 1 : 0, i % 4 === 0 ? 1 : 0,
      )
    }
    // 写入兄弟目录记录验证前缀边界绝不串目录
    for (const [idx, fp, title, artist] of [
      [1, realFiles.siblingLeak, '十年', '陈奕迅'],
      [2, realFiles.siblingDashLeak, '红豆', '王菲'],
    ]) {
      const st = fs.statSync(fp)
      insert.run(
        fp, st.mtimeMs, st.size, '{}', `tid-sib-${idx}`, `${artist} - ${title}`,
        title, artist, artist, '兄弟专辑', '2003', '流行', 200, 'flac', '1', 1, 0,
      )
    }
  })
  insertAll()
  clearAllCachedTracksMemo()
  const seedMs = Math.round(performance.now() - t0)
  console.log(`[perf-seed] seeded ${TOTAL_TARGET_ROWS} library_index rows (+2 sibling rows) in ${seedMs}ms`)
}

// 批量灌入 3,000 行 download_tasks（含大 meta.qualitys 与各类待处理状态）
const DOWNLOAD_TASK_TOTAL = 3000
{
  const bigQualitys = Array.from({ length: 40 }, (_, k) => ({
    type: `q${k}`,
    size: '42.8MB',
    hash: 'a'.repeat(64),
  }))
  const insertDl = db.prepare(`
    INSERT INTO download_tasks (
      id, name, singer, source, album, interval, quality, file_path, status,
      progress, total_size, downloaded_size, meta, error, created_at, updated_at, user_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const insertAllDl = db.transaction(() => {
    const baseTs = 1700000000
    for (let i = 1; i <= DOWNLOAD_TASK_TOTAL; i += 1) {
      let status = 'completed'
      let err = ''
      const metaObj = {
        songId: `s_${i}`,
        source: 'wy',
        album: `专辑${i % 50}`,
        picUrl: `https://example.com/c/${i}.jpg`,
        qualitys: bigQualitys,
        types: [{ type: 'flac' }, { type: '320k' }],
      }
      if (i <= 2) status = 'downloading'
      else if (i <= 7) status = 'waiting'
      else if (i <= 12) status = 'paused'
      else if (i <= 22) {
        status = 'error'
        err = i <= 16 ? '仅支持试听片段，时长不完整' : '网络超时'
      } else if (i === 23) {
        status = 'await_confirm'
        metaObj.downgradeOffer = { fromQuality: 'flac', toQuality: '320k', reason: '无损暂不可用' }
      } else if (i === 24) {
        status = 'await_source'
        metaObj.sourceFallbackOffer = { alternatives: [{ id: 'src-2', name: '备用源' }], reason: '主源限流' }
      } else if (i === 25) {
        status = 'await_exist'
        metaObj.existFileOffer = { filePath: realFiles.early, fileName: '周杰伦 - 晴天.flac', localLabel: 'FLAC', requestedLabel: 'FLAC' }
      }
      insertDl.run(
        `dl_${i}`, `歌曲_${i}`, `歌手_${i % 100}`, 'wy', `专辑${i % 50}`, '03:45', 'flac',
        status === 'completed' ? `/music/s_${i}.flac` : '',
        status, status === 'completed' ? 1 : 0, 1000, status === 'completed' ? 1000 : 0,
        JSON.stringify(metaObj), err, baseTs + i, baseTs + i, 'u-perf',
      )
    }
  })
  insertAllDl()
}

// 搭建轻量测试 HTTP server 挂载真实 router
function startTestServer() {
  const app = express()
  app.use(express.json({ limit: '2mb' }))
  app.use((req, _res, next) => {
    req.user = { id: 'u-perf', username: 'perf', role: 'admin' }
    next()
  })
  app.use('/api/download', downloadRouter)
  app.use('/api/tag', tagRouter)
  app.use('/api/library', libraryRouter)
  const server = http.createServer(app)
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      resolve({ server, baseUrl: `http://127.0.0.1:${port}` })
    })
  })
}

async function reqJson(baseUrl, urlPath, { method = 'GET', body = null } = {}) {
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  })
  const json = await res.json()
  return { status: res.status, json }
}

const { server: httpServer, baseUrl } = await startTestServer()

test.after(() => {
  httpServer.close()
  try { db.close() } catch {}
  if (prevConfigPath === undefined) delete process.env.CONFIG_PATH
  else process.env.CONFIG_PATH = prevConfigPath
  if (prevDataDir === undefined) delete process.env.LEMON_DATA_DIR
  else process.env.LEMON_DATA_DIR = prevDataDir
  fs.rmSync(tmpRoot, { recursive: true, force: true })
})

test('1. buildDirSqlFilter 命中主键 B-Tree 范围索引（EXPLAIN QUERY PLAN 非 SCAN）且严格隔离兄弟目录', () => {
  const filter = buildDirSqlFilter([musicRoot])
  assert.ok(filter)
  assert.ok(!filter.where.includes('LIKE'), `不应退化为 LIKE: ${filter.where}`)

  const plan = db.prepare(`
    EXPLAIN QUERY PLAN
    SELECT COUNT(*) FROM library_index WHERE ${filter.where}
  `).all(...filter.params)
  const details = plan.map((r) => r.detail).join(' | ')
  console.log('[perf-eqp] buildDirSqlFilter:', details)

  assert.match(details, /SEARCH library_index USING/i)
  assert.doesNotMatch(details, /\bSCAN library_index\b/i)

  const count = db.prepare(`SELECT COUNT(*) AS n FROM library_index WHERE ${filter.where}`).get(...filter.params)?.n
  assert.equal(count, TOTAL_TARGET_ROWS, '应精确统计 musicRoot 下 106,095 首，绝不包含 music2 与 music-bak')
})

test('2. matchOnlineSongsInLibrary (120 首) 覆盖 10.6 万行全库不漏歌，且冷/热性能达标', () => {
  clearAllCachedTracksMemo()
  const songs = [
    { key: 'k-early', name: '晴天', singer: '周杰伦' },
    { key: 'k-after50k', name: '江南', singer: '林俊杰' },
    { key: 'k-tail', name: '富士山下', singer: '陈奕迅' },
    { key: 'k-filename-only', name: '在梦里', singer: '刘德华' },
    { key: 'k-trad', name: '泡沫', singer: '邓紫棋' },
    { key: 'k-sibling-blocked', name: '十年', singer: '陈奕迅' },
    { key: 'k-sibling-dash-blocked', name: '红豆', singer: '王菲' },
  ]
  while (songs.length < 120) {
    const n = songs.length + 1
    songs.push({ key: `k-miss-${n}`, name: `未入库歌曲_${n}`, singer: `未知歌手_${n}` })
  }

  const tCold0 = performance.now()
  const cold = matchOnlineSongsInLibrary(songs, { roots: [musicRoot] })
  const coldMs = performance.now() - tCold0

  const tHot0 = performance.now()
  const hot = matchOnlineSongsInLibrary(songs, { roots: [musicRoot] })
  const hotMs = performance.now() - tHot0

  console.log(`[perf-match-online] 106,095 rows x 120 songs -> cold=${coldMs.toFixed(1)}ms, hot=${hotMs.toFixed(2)}ms`)

  assert.equal(cold.checked, 120)
  assert.equal(cold.matches['k-early']?.path, realFiles.early)
  assert.equal(cold.matches['k-after50k']?.path, realFiles.after50k, '50,000 行之后必须命中，零漏歌')
  assert.equal(cold.matches['k-tail']?.path, realFiles.atTail, '第 106,095 行末尾必须命中')
  assert.equal(cold.matches['k-filename-only']?.path, realFiles.filenameOnly, '无内嵌标签仅靠 06. 歌手 - 歌名 必须命中')
  assert.equal(cold.matches['k-trad']?.path, realFiles.traditional, '繁简体与语言括号后缀必须命中')
  assert.equal(cold.matches['k-sibling-blocked'], undefined, '兄弟目录 music2 不得越权命中')
  assert.equal(cold.matches['k-sibling-dash-blocked'], undefined, '兄弟目录 music-bak 不得越权命中')
  assert.deepEqual(hot.matches, cold.matches)
  assert.ok(hotMs < 100, `热查询 120 首应 < 100ms，实测 ${hotMs.toFixed(2)}ms`)

  // 单曲下载查重接口同样走 revision-cached 索引并命中 50,000 名后曲目
  const dlPaths = findIndexedExistingForDownload({ name: '富士山下', singer: '陈奕迅' }, { roots: [musicRoot] })
  assert.deepEqual(dlPaths, [realFiles.atTail])
})

test('3. queryArtists / queryAlbums / queryGenres 聚合缓存冷/热加速与写入自动失效', () => {
  clearAllCachedTracksMemo()

  const tA0 = performance.now()
  const artistsCold = queryArtists({ dirs: [musicRoot], page: 1, limit: 48, sort: 'count' })
  const aColdMs = performance.now() - tA0
  const tA1 = performance.now()
  const artistsHot = queryArtists({ dirs: [musicRoot], page: 2, limit: 48, sort: 'count' })
  const aHotMs = performance.now() - tA1

  const tAl0 = performance.now()
  const albumsCold = queryAlbums({ dirs: [musicRoot], page: 1, limit: 48, sort: 'recent' })
  const alColdMs = performance.now() - tAl0
  const tAl1 = performance.now()
  const albumsHot = queryAlbums({ dirs: [musicRoot], page: 2, limit: 48, sort: 'recent' })
  const alHotMs = performance.now() - tAl1

  const tG0 = performance.now()
  const genresCold = queryGenres({ dirs: [musicRoot], page: 1, limit: 48, sort: 'count' })
  const gColdMs = performance.now() - tG0
  const tG1 = performance.now()
  const genresHot = queryGenres({ dirs: [musicRoot], page: 1, limit: 48, sort: 'name' })
  const gHotMs = performance.now() - tG1

  console.log(
    `[perf-agg] 106,095 rows -> artists cold=${aColdMs.toFixed(1)}ms hot=${aHotMs.toFixed(2)}ms`
    + ` | albums cold=${alColdMs.toFixed(1)}ms hot=${alHotMs.toFixed(2)}ms`
    + ` | genres cold=${gColdMs.toFixed(1)}ms hot=${gHotMs.toFixed(2)}ms`,
  )

  assert.ok(artistsCold.total >= 1500)
  assert.equal(artistsHot.items.length, 48)
  assert.ok(aHotMs < 20, `artists 热翻页应 < 20ms，实测 ${aHotMs.toFixed(2)}ms`)
  assert.ok(albumsCold.total >= 6000)
  assert.equal(albumsHot.items.length, 48)
  assert.ok(alHotMs < 20, `albums 热翻页应 < 20ms，实测 ${alHotMs.toFixed(2)}ms`)
  assert.ok(genresCold.total >= 8)
  assert.equal(genresHot.total, genresCold.total)
  assert.ok(gHotMs < 20, `genres 热查询应 < 20ms，实测 ${gHotMs.toFixed(2)}ms`)

  // 验证复用聚合缓存的 queryArtistStatsByNames
  const stats = queryArtistStatsByNames(['周杰伦', '陈奕迅'], { dirs: [musicRoot] })
  assert.equal(stats['周杰伦']?.trackCount, 1)
  assert.equal(stats['陈奕迅']?.trackCount, 1)

  // 写库后缓存自动失效
  const extraPath = path.join(subDirA, '缓存失效测试曲.flac')
  upsertCacheEntry(extraPath, Date.now(), 1000, {
    fileName: '缓存失效测试曲.flac',
    title: '缓存失效测试曲',
    artist: '新增唯一测试歌手XYZ',
    album: '新增唯一专辑XYZ',
    genre: '新增唯一风格XYZ',
  })
  const afterAdd = queryArtists({ dirs: [musicRoot], q: '新增唯一测试歌手XYZ' })
  assert.equal(afterAdd.total, 1)
  removeCachePaths([extraPath])
  const afterDel = queryArtists({ dirs: [musicRoot], q: '新增唯一测试歌手XYZ' })
  assert.equal(afterDel.total, 0)
})

test('4. download_tasks 索引、GET /api/download/summary 与分页 GET /api/download/list（含向后兼容）', async () => {
  const eqp = db.prepare(`
    EXPLAIN QUERY PLAN
    SELECT * FROM download_tasks WHERE user_id = ? ORDER BY created_at DESC LIMIT 50
  `).all('u-perf').map((r) => r.detail).join(' | ')
  console.log('[perf-eqp] download_tasks:', eqp)
  assert.match(eqp, /idx_download_tasks_user_created/i)

  const tSum0 = performance.now()
  const sumResp = await reqJson(baseUrl, '/api/download/summary')
  const sumMs = performance.now() - tSum0
  assert.equal(sumResp.status, 200)
  assert.equal(sumResp.json.ok, true)
  assert.equal(sumResp.json.counts.all, DOWNLOAD_TASK_TOTAL)
  // 首次 summary 触发 reconcileStaleDownloads，将 2 条无活跃句柄的孤儿 downloading 修正为 waiting
  assert.equal(sumResp.json.counts.downloading, 0)
  assert.equal(sumResp.json.counts.waiting, 7)
  assert.equal(sumResp.json.counts.paused, 5)
  assert.equal(sumResp.json.counts.error, 10)
  assert.equal(sumResp.json.counts.preview, 4)
  assert.equal(sumResp.json.counts.await, 3)
  assert.equal(sumResp.json.activeCount, 7)
  assert.equal(sumResp.json.pending.downgrade.length, 1)
  assert.equal(sumResp.json.pending.source.length, 1)
  assert.equal(sumResp.json.pending.exist.length, 1)

  // 验证 30s 节流生效：30s 内新增一条 downloading 状态不会被再次全表 reconcile
  db.prepare("UPDATE download_tasks SET status = 'downloading' WHERE id = 'dl_1'").run()
  const sumThrottled = await reqJson(baseUrl, '/api/download/summary')
  assert.equal(sumThrottled.json.counts.downloading, 1, '30s 节流期内不应重复全表 reconcileStaleDownloads')
  db.prepare("UPDATE download_tasks SET status = 'waiting' WHERE id = 'dl_1'").run()

  const tPage0 = performance.now()
  const pageResp = await reqJson(baseUrl, '/api/download/list?page=1&limit=50&slim=1')
  const pageMs = performance.now() - tPage0
  console.log(`[perf-download] 3,000 tasks -> summary=${sumMs.toFixed(2)}ms, paged+slim=${pageMs.toFixed(2)}ms`)
  assert.equal(pageResp.status, 200)
  assert.equal(pageResp.json.items.length, 50)
  assert.equal(pageResp.json.total, DOWNLOAD_TASK_TOTAL)
  assert.equal(pageResp.json.hasMore, true)
  assert.equal(pageResp.json.counts.all, DOWNLOAD_TASK_TOTAL)
  assert.equal(pageResp.json.items[0].meta.qualitys, undefined, 'slim=1 应剔除超大 qualitys 数组')

  const previewResp = await reqJson(baseUrl, '/api/download/list?status=preview&page=1&limit=20&slim=1')
  assert.equal(previewResp.status, 200)
  assert.equal(previewResp.json.total, 4)
  assert.equal(previewResp.json.items.length, 4)

  const awaitResp = await reqJson(baseUrl, '/api/download/list?status=await&page=1&limit=20&slim=1')
  assert.equal(awaitResp.status, 200)
  assert.equal(awaitResp.json.total, 3)
  assert.equal(awaitResp.json.items.length, 3)

  // 无参调用保持 100% 向后兼容返回全量数组
  const legacyResp = await reqJson(baseUrl, '/api/download/list')
  assert.equal(legacyResp.status, 200)
  assert.ok(Array.isArray(legacyResp.json))
  assert.equal(legacyResp.json.length, DOWNLOAD_TASK_TOTAL)
})

test('5. 文件管理 POST /api/tag/scan 索引分页、list-dir 批量查库与异步 scan-fake-flac 不阻塞事件循环', async () => {
  // 5.1 10.6 万行库下 POST /api/tag/scan 走 library_index 范围索引分页
  const tScan0 = performance.now()
  const scan1 = await reqJson(baseUrl, '/api/tag/scan', {
    method: 'POST',
    body: { dirPath: musicRoot, recursive: true, page: 1, limit: 50 },
  })
  const scan1Ms = performance.now() - tScan0
  const tScan2 = performance.now()
  const scan2 = await reqJson(baseUrl, '/api/tag/scan', {
    method: 'POST',
    body: { dirPath: musicRoot, recursive: true, page: 2, limit: 50 },
  })
  const scan2Ms = performance.now() - tScan2
  console.log(`[perf-tag-scan] 106,095 rows paged(50) fromIndex -> page1=${scan1Ms.toFixed(2)}ms, page2=${scan2Ms.toFixed(2)}ms`)
  assert.equal(scan1.status, 200)
  assert.equal(scan1.json.ok, true)
  assert.equal(scan1.json.fromIndex, true)
  assert.equal(scan1.json.total, TOTAL_TARGET_ROWS)
  assert.equal(scan1.json.data.length, 50)
  assert.equal(scan1.json.hasMore, true)
  assert.equal(scan2.status, 200)
  assert.equal(scan2.json.data.length, 50)
  assert.notEqual(scan2.json.data[0].filePath, scan1.json.data[0].filePath)

  // 5.2 非递归索引扫描仅返回根目录直属文件
  const nonRec = queryTagFilesFromIndex(musicRoot, { recursive: false, page: 1, limit: 50 })
  assert.equal(nonRec.total, 1)
  assert.equal(nonRec.items[0].filePath, realFiles.topLevel)

  // 5.3 POST /api/tag/list-dir 支持 dirsOnly 与批量 enrichFilesFromCache
  const dirsOnlyResp = await reqJson(baseUrl, '/api/tag/list-dir', {
    method: 'POST',
    body: { dirPath: musicRoot, dirsOnly: true },
  })
  assert.equal(dirsOnlyResp.status, 200)
  assert.ok(dirsOnlyResp.json.data.dirs.length >= 3)
  assert.equal(dirsOnlyResp.json.data.files.length, 0)

  const fullListResp = await reqJson(baseUrl, '/api/tag/list-dir', {
    method: 'POST',
    body: { dirPath: subDirA },
  })
  assert.equal(fullListResp.status, 200)
  const jay = fullListResp.json.data.files.find((f) => f.filePath === realFiles.early)
  assert.ok(jay)
  assert.equal(jay.album, '叶惠美')

  // 直接验证 enrichFilesFromCache 分块批量查询
  const enriched = enrichFilesFromCache([
    { filePath: realFiles.early, fileName: path.basename(realFiles.early) },
    { filePath: realFiles.after50k, fileName: path.basename(realFiles.after50k) },
  ])
  assert.equal(enriched[0].album, '叶惠美')
  assert.equal(enriched[1].album, '第二天堂')

  // 5.4 POST /api/library/scan-fake-flac 异步分片扫描准确检出假 FLAC 与过小 FLAC
  let timerTicks = 0
  const tickTimer = setInterval(() => { timerTicks += 1 }, 5)
  const fakeResp = await reqJson(baseUrl, '/api/library/scan-fake-flac', {
    method: 'POST',
    body: { dirPath: flacTestDir },
  })
  clearInterval(tickTimer)
  assert.equal(fakeResp.status, 200)
  assert.equal(fakeResp.json.ok, true)
  assert.equal(fakeResp.json.data.scanned, 3)
  assert.equal(fakeResp.json.data.fakeCount, 2)
  const fakePaths = fakeResp.json.data.files.map((f) => f.filePath).sort()
  assert.deepEqual(fakePaths, [flacSamples.fakeMp3Flac, flacSamples.tinyFlac].sort())
})
