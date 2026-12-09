import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { initDB, getDB } from '../db.js'
import { createUser } from './auth.js'
import { setGlobalDefaultSourceIds } from './activeSources.js'
import { loadSource, unloadSource } from '../sourceManager.js'
import { bindOnlineMedia, unbindOnlineMedia } from '../plugin/onlineMediaRegistry.js'
import {
  inspectUpgradeTagFilenameConflict,
  isArtistConsistentForUpgrade,
  matchQualityUpgradeTracks,
  buildUpgradeDownloadTasks,
} from './libraryQualityUpgrade.js'
import {
  trackNameArtistScore,
  findCrossPlatformMatch,
} from './crossPlatformMatch.js'
import {
  isPathInPlaceholderDir,
  resolveUpgradeReplaceTarget,
  cleanupEmptyPlaceholderDirs,
} from './downloadPath.js'
import { allocateCoexistFilePath } from './downloadExist.js'

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'lemon-lh09-test-'))
const configDir = path.join(tmpRoot, 'config')
const musicRoot = path.join(tmpRoot, 'music')
const outsideDir = path.join(tmpRoot, 'outside')

let testUser
let searchCalls = []
let mockSearchResults = {}

function buildMockSourceScript() {
  return `
    /*!
     * @name MockUpgradeSource
     * @version 1.0.0
     */
    const { EVENT_NAMES, on, send } = globalThis.lx
    on(EVENT_NAMES.request, () => Promise.resolve('https://cdn.example.com/mock.flac'))
    send(EVENT_NAMES.inited, {
      sources: {
        tx: { name: 'QQ音乐', type: 'music', actions: ['musicUrl'], qualitys: ['128k', '320k', 'flac'] },
      },
    })
  `
}

test.before(async () => {
  fs.mkdirSync(musicRoot, { recursive: true })
  fs.mkdirSync(outsideDir, { recursive: true })
  initDB(configDir)
  testUser = createUser({ username: 'lh09_tester', password: 'password123', role: 'admin' })

  const script = buildMockSourceScript()
  getDB().prepare(`
    INSERT OR REPLACE INTO user_apis (id, name, description, script, author, version, homepage, sources)
    VALUES ('src_lh09', 'MockUpgradeSource', '', ?, 'tester', '1.0.0', '', '{}')
  `).run(script)
  setGlobalDefaultSourceIds(['src_lh09'])
  await loadSource('src_lh09', script)

  bindOnlineMedia({
    AVAILABLE_SOURCES: {
      tx: { name: 'QQ音乐', key: 'tx' },
    },
    searchMusic: async (keyword, platform) => {
      searchCalls.push({ keyword, platform })
      for (const [needle, list] of Object.entries(mockSearchResults)) {
        if (keyword.includes(needle)) return { list, total: list.length }
      }
      return { list: [], total: 0 }
    },
  })
})

test.after(() => {
  unloadSource()
  unbindOnlineMedia()
  fs.rmSync(tmpRoot, { recursive: true, force: true })
})

test('LH-09 #1: inspectUpgradeTagFilenameConflict 拦截占位标题与显式「歌手 - 歌名」双冲突，放行合理差异', () => {
  // 1) 真实事故：标签 title="未知"、artist="容祖儿"，文件名 "杨千嬅 - 痛苦的诠释.m4a"
  const c1 = inspectUpgradeTagFilenameConflict({
    filePath: '/music/R/容祖儿/EP/杨千嬅 - 痛苦的诠释.m4a',
    title: '未知',
    artist: '容祖儿',
  })
  assert.equal(c1.blocked, true)
  assert.equal(c1.code, 'TAG_FILENAME_CONFLICT')
  assert.match(c1.reason, /占位词.*疑似错标/)

  // 2) 真实事故：多歌手下划线分隔 + 占位标题 "未知"
  const c2 = inspectUpgradeTagFilenameConflict({
    filePath: '/music/R/容祖儿/EP/刘凤瑶 _ 曾一鸣 _ 张玮 _ 李琦 _ 派克特 - 越界.m4a',
    title: '未知',
    artist: '容祖儿',
  })
  assert.equal(c2.blocked, true)
  assert.equal(c2.code, 'TAG_FILENAME_CONFLICT')

  // 3) 英文/音轨号占位标题：Unknown / Unknown Title / Track 03
  for (const placeholderTitle of ['Unknown', 'Unknown Title', 'Track 03', '未知曲目']) {
    const res = inspectUpgradeTagFilenameConflict({
      filePath: '/music/A/歌手/专辑/周杰伦 - 晴天.m4a',
      title: placeholderTitle,
      artist: '周杰伦',
    })
    assert.equal(res.blocked, true, `should block placeholder title: ${placeholderTitle}`)
  }

  // 4) 非占位标签与显式「歌手 - 歌名」同时严重冲突（歌手与歌名均不匹配）
  const c4 = inspectUpgradeTagFilenameConflict({
    filePath: '/music/R/容祖儿/EP/杨千嬅 - 痛苦的诠释.m4a',
    title: '心淡',
    artist: '容祖儿',
  })
  assert.equal(c4.blocked, true)
  assert.equal(c4.code, 'TAG_FILENAME_CONFLICT')
  assert.match(c4.reason, /冲突.*疑似错标/)

  // 5) 倒序「歌名 - 歌手」不误伤
  const okSwap = inspectUpgradeTagFilenameConflict({
    filePath: '/music/Z/周杰伦/叶惠美/晴天 - 周杰伦.mp3',
    title: '晴天',
    artist: '周杰伦',
  })
  assert.equal(okSwap.blocked, false)
  assert.equal(okSwap.effectiveTitle, '晴天')
  assert.equal(okSwap.effectiveArtist, '周杰伦')

  // 6) 简繁体、标点与常见括号后缀差异不误伤
  const okVariant = inspectUpgradeTagFilenameConflict({
    filePath: '/music/Z/周杰伦/魔杰座/周杰倫 - 稻香 (Live版).m4a',
    title: '稻香',
    artist: '周杰伦',
  })
  assert.equal(okVariant.blocked, false)

  // 7) 多歌手下划线与斜杠分隔不误伤
  const okMultiArtist = inspectUpgradeTagFilenameConflict({
    filePath: '/music/L/刘凤瑶/单曲/刘凤瑶 _ 曾一鸣 _ 张玮 _ 李琦 _ 派克特 - 越界.m4a',
    title: '越界',
    artist: '刘凤瑶 / 曾一鸣',
  })
  assert.equal(okMultiArtist.blocked, false)

  // 8) 序号前缀文件名（01 - 晴天.mp3）不误伤
  const okTrackIndex = inspectUpgradeTagFilenameConflict({
    filePath: '/music/Z/周杰伦/叶惠美/01 - 晴天.mp3',
    title: '晴天',
    artist: '周杰伦',
  })
  assert.equal(okTrackIndex.blocked, false)

  // 9) 标签标题正常且与文件名一致、但标签歌手为 Unknown Artist：放行并清洗/采用文件名真实歌手
  const okPlaceholderArtist = inspectUpgradeTagFilenameConflict({
    filePath: '/music/U/Unknown Artist/Unknown Album/陈珊妮 - 点绛唇.m4a',
    title: '点绛唇',
    artist: 'Unknown Artist',
  })
  assert.equal(okPlaceholderArtist.blocked, false)
  assert.equal(okPlaceholderArtist.effectiveTitle, '点绛唇')
  assert.equal(okPlaceholderArtist.effectiveArtist, '陈珊妮')
})

test('LH-09 #2: 候选歌手一致性护栏拦截同名翻唱/无关歌手（屁悦 vs 龙地瓜），并正确命中同歌手候选', async () => {
  // 单元测试：isArtistConsistentForUpgrade
  assert.equal(isArtistConsistentForUpgrade('屁悦', '龙地瓜'), false)
  assert.equal(isArtistConsistentForUpgrade('屁悦', '屁悦'), true)
  assert.equal(isArtistConsistentForUpgrade('周杰伦', '周杰倫'), true)
  assert.equal(isArtistConsistentForUpgrade('周杰伦', '周杰伦 (Jay Chou)'), true)
  assert.equal(isArtistConsistentForUpgrade('庄心妍;祁隆', '庄心妍 / 祁隆'), true)
  assert.equal(isArtistConsistentForUpgrade('周杰伦', '翻唱周杰伦的网络歌手合集'), false)

  // trackNameArtistScore(requireArtistMatch: true) 拒绝无关歌手
  assert.equal(
    trackNameArtistScore(
      { name: '孤独本是常态（伤感版）', singer: '龙地瓜' },
      '孤独本是常态',
      '屁悦',
      { requireArtistMatch: true },
    ),
    0,
  )
  assert.ok(
    trackNameArtistScore(
      { name: '孤独本是常态', singer: '屁悦' },
      '孤独本是常态',
      '屁悦',
      { requireArtistMatch: true },
    ) >= 140,
  )

  // 场景 A：在线搜索仅返回「龙地瓜 - 孤独本是常态（伤感版）」→ matchQualityUpgradeTracks 必须拦截归入 unmatched
  searchCalls = []
  mockSearchResults = {
    孤独本是常态: [
      {
        id: 'tx_wrong_1',
        songmid: 'tx_wrong_1',
        name: '孤独本是常态（伤感版）',
        singer: '龙地瓜',
        album: '伤感翻唱',
        source: 'tx',
        types: [{ type: 'flac' }],
      },
    ],
  }

  const resBlocked = await matchQualityUpgradeTracks({
    tracks: [
      {
        filePath: path.join(musicRoot, 'P/屁悦/我忘了你/屁悦 - 孤独本是常态.m4a'),
        title: '孤独本是常态',
        artist: '屁悦',
        localQuality: '320k',
      },
      {
        filePath: path.join(musicRoot, 'R/容祖儿/EP/杨千嬅 - 痛苦的诠释.m4a'),
        title: '未知',
        artist: '容祖儿',
        localQuality: '320k',
      },
    ],
    preferredQuality: 'flac',
    userId: testUser.id,
  })
  assert.equal(resBlocked.matched.length, 0)
  assert.equal(resBlocked.unmatched.length, 2)

  const pyRow = resBlocked.unmatched.find((u) => u.title === '孤独本是常态')
  assert.equal(pyRow?.code, 'ARTIST_MISMATCH')
  assert.match(pyRow?.reason || '', /歌手.*不一致.*防串歌/)

  const joeyRow = resBlocked.unmatched.find((u) => u.title === '未知')
  assert.equal(joeyRow?.code, 'TAG_FILENAME_CONFLICT')
  // 确认被前置拦截的错标文件根本没有发出在线搜索请求
  assert.equal(searchCalls.some((c) => c.keyword.includes('未知')), false)

  // 场景 B：搜索结果同时包含「龙地瓜」排在第 1 位与「屁悦」排在第 2 位 → 自动跳过龙地瓜，精准命中屁悦
  mockSearchResults = {
    孤独本是常态: [
      {
        id: 'tx_wrong_1',
        songmid: 'tx_wrong_1',
        name: '孤独本是常态（伤感版）',
        singer: '龙地瓜',
        album: '伤感翻唱',
        source: 'tx',
        types: [{ type: 'flac' }],
      },
      {
        id: 'tx_right_1',
        songmid: 'tx_right_1',
        name: '孤独本是常态',
        singer: '屁悦',
        album: '我忘了你',
        source: 'tx',
        types: [{ type: 'flac' }],
      },
    ],
  }
  const resMatched = await matchQualityUpgradeTracks({
    tracks: [
      {
        filePath: path.join(musicRoot, 'P/屁悦/我忘了你/屁悦 - 孤独本是常态.m4a'),
        title: '孤独本是常态',
        artist: '屁悦',
        localQuality: '320k',
      },
    ],
    preferredQuality: 'flac',
    userId: testUser.id,
  })
  assert.equal(resMatched.matched.length, 1)
  assert.equal(resMatched.matched[0].onlineItem.singer, '屁悦')
  assert.equal(resMatched.matched[0].onlineItem.songmid, 'tx_right_1')

  // buildUpgradeDownloadTasks 不透传占位歌手/专辑
  const tasks = buildUpgradeDownloadTasks([
    {
      filePath: path.join(musicRoot, 'U/Unknown Artist/Unknown Album/陈珊妮 - 点绛唇.m4a'),
      title: '点绛唇',
      artist: 'Unknown Artist',
      targetQuality: 'flac',
      source: 'tx',
      onlineItem: { name: '点绛唇', singer: '陈珊妮', album: 'Unknown Album', source: 'tx', songmid: 'm1' },
    },
  ])
  assert.equal(tasks[0].singer, '陈珊妮')
  assert.equal(tasks[0].album, '')

  // findCrossPlatformMatch 显式传 diagnostics 记录不匹配次数
  const diag = { artistMismatchCount: 0 }
  mockSearchResults = {
    孤独本是常态: [
      { id: 'x', name: '孤独本是常态', singer: '龙地瓜', source: 'tx', types: [{ type: 'flac' }] },
    ],
  }
  const noHit = await findCrossPlatformMatch({
    name: '孤独本是常态',
    artist: '屁悦',
    platform: 'tx',
    requireArtistMatch: true,
    diagnostics: diag,
  })
  assert.equal(noHit, null)
  assert.ok(diag.artistMismatchCount >= 1)
})

test('LH-09 #3: 占位目录升级自动归位（剥离音质升级目录、防覆盖、防符号链接越界、安全清理空占位目录）', () => {
  const placeholderFile = path.join(musicRoot, 'U', 'Unknown Artist', 'Unknown Album', '陈珊妮 - 点绛唇.m4a')
  fs.mkdirSync(path.dirname(placeholderFile), { recursive: true })
  fs.writeFileSync(placeholderFile, 'mock-m4a-data')

  const check = isPathInPlaceholderDir(placeholderFile, [musicRoot])
  assert.equal(check.inPlaceholder, true)
  assert.equal(check.mediaRoot, path.resolve(musicRoot))
  assert.deepEqual(check.matchedSegments, ['Unknown Artist', 'Unknown Album'])

  // 1) 开启 initial-artist-album 且已有真实歌手+专辑 → 归位至 C/陈珊妮/拜金小姐 2005/（绝不含「音质升级」）
  const relocated = resolveUpgradeReplaceTarget({
    replacePath: placeholderFile,
    task: {
      name: '点绛唇',
      singer: '陈珊妮',
      album: '拜金小姐 2005',
      listName: '音质升级',
    },
    meta: { replacePath: placeholderFile, listName: '音质升级' },
    settings: { 'download.savePathGroupBy': 'initial-artist-album' },
    ext: '.flac',
    savePath: musicRoot,
    musicPaths: [musicRoot],
  })
  assert.equal(relocated.relocated, true)
  assert.equal(
    relocated.filePath,
    path.join(musicRoot, 'C', '陈珊妮', '拜金小姐 2005', '陈珊妮 - 点绛唇.flac'),
  )
  assert.equal(relocated.filePath.includes('音质升级'), false)

  // 2) 未开启分组（none）→ 保持原地替换不移动
  const noGroup = resolveUpgradeReplaceTarget({
    replacePath: placeholderFile,
    task: { name: '点绛唇', singer: '陈珊妮', album: '拜金小姐 2005', listName: '音质升级' },
    settings: { 'download.savePathGroupBy': 'none' },
    ext: '.flac',
    savePath: musicRoot,
    musicPaths: [musicRoot],
  })
  assert.equal(noGroup.relocated, false)
  assert.equal(noGroup.filePath, path.join(path.dirname(placeholderFile), '陈珊妮 - 点绛唇.flac'))

  // 3) 非占位正常目录 → 保持原地替换不移动
  const normalFile = path.join(musicRoot, 'Z', '周杰伦', '叶惠美', '周杰伦 - 晴天.m4a')
  const stayNormal = resolveUpgradeReplaceTarget({
    replacePath: normalFile,
    task: { name: '晴天', singer: '周杰伦', album: '叶惠美', listName: '音质升级' },
    settings: { 'download.savePathGroupBy': 'initial-artist-album' },
    ext: '.flac',
    savePath: musicRoot,
    musicPaths: [musicRoot],
  })
  assert.equal(stayNormal.relocated, false)
  assert.equal(stayNormal.filePath, path.join(musicRoot, 'Z', '周杰伦', '叶惠美', '周杰伦 - 晴天.flac'))

  // 4) 中文占位目录（未知歌手 / 未知专辑）同样自动归位
  const zhPlaceholder = path.join(musicRoot, '未知歌手', '未知专辑', '林俊杰 - 江南.m4a')
  const zhRelocated = resolveUpgradeReplaceTarget({
    replacePath: zhPlaceholder,
    task: { name: '江南', singer: '林俊杰', album: '第二天堂', listName: '音质升级' },
    settings: { 'download.savePathGroupBy': 'initial-artist-album' },
    ext: '.flac',
    savePath: musicRoot,
    musicPaths: [musicRoot],
  })
  assert.equal(zhRelocated.relocated, true)
  assert.equal(zhRelocated.filePath, path.join(musicRoot, 'L', '林俊杰', '第二天堂', '林俊杰 - 江南.flac'))

  // 5) 防覆盖保护：若目标目录已存在同名文件，allocateCoexistFilePath 生成并存路径不覆盖原文件
  fs.mkdirSync(path.dirname(relocated.filePath), { recursive: true })
  fs.writeFileSync(relocated.filePath, 'existing-different-duration-track')
  const safePath = allocateCoexistFilePath(relocated.filePath, 'flac')
  assert.notEqual(safePath, relocated.filePath)
  assert.equal(fs.readFileSync(relocated.filePath, 'utf8'), 'existing-different-duration-track')

  // 6) 符号链接越界保护：若目标首字母目录指向曲库外目录，拒绝归位
  const evilInitial = path.join(musicRoot, 'X')
  fs.symlinkSync(outsideDir, evilInitial)
  const symlinkBlocked = resolveUpgradeReplaceTarget({
    replacePath: placeholderFile,
    task: { name: '星晴', singer: '徐佳莹', album: '测试专辑' },
    settings: { 'download.savePathGroupBy': 'initial-artist-album' },
    ext: '.flac',
    savePath: musicRoot,
    musicPaths: [musicRoot],
  })
  assert.equal(symlinkBlocked.relocated, false)
  fs.unlinkSync(evilInitial)

  // 7) 空占位目录清理：移除旧文件后，逐级清理空占位目录且不越界删除兄弟目录或 musicRoot
  const siblingDir = path.join(musicRoot, 'U', 'U2')
  fs.mkdirSync(siblingDir, { recursive: true })
  fs.writeFileSync(path.join(siblingDir, 'keep.flac'), 'keep')

  fs.unlinkSync(placeholderFile)
  const removedWithSibling = cleanupEmptyPlaceholderDirs(path.dirname(placeholderFile), musicRoot)
  assert.equal(removedWithSibling.length, 2) // Unknown Album + Unknown Artist
  assert.equal(fs.existsSync(path.join(musicRoot, 'U', 'Unknown Artist')), false)
  assert.equal(fs.existsSync(path.join(musicRoot, 'U')), true)
  assert.equal(fs.existsSync(path.join(siblingDir, 'keep.flac')), true)

  // 再清空 U2 后，U 也可被安全清理，但绝不删除 musicRoot 本身
  fs.unlinkSync(path.join(siblingDir, 'keep.flac'))
  const removedToRoot = cleanupEmptyPlaceholderDirs(siblingDir, musicRoot)
  assert.equal(removedToRoot.length, 2) // U2 + U
  assert.equal(fs.existsSync(path.join(musicRoot, 'U')), false)
  assert.equal(fs.existsSync(musicRoot), true)

  // 符号链接占位目录绝不误删
  const linkHolder = path.join(musicRoot, 'Unknown')
  fs.symlinkSync(outsideDir, linkHolder)
  const removedLink = cleanupEmptyPlaceholderDirs(linkHolder, musicRoot)
  assert.equal(removedLink.length, 0)
  assert.equal(fs.existsSync(outsideDir), true)
  fs.unlinkSync(linkHolder)
})
