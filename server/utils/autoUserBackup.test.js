import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { initDB, getDB } from '../db.js'
import { createUser, listUsers } from './auth.js'
import { setLibraryUserData, getLibraryUserData } from './libraryUserData.js'
import { setUserSettings, setGlobalSettings } from './userSettings.js'
import {
  buildAutoBackupPayload,
  maybeAutoBackupOnUpdate,
  maybeAutoBackupAfterUserDataChange,
  shouldAutoBackup,
  getAutoBackupDecision,
  computeUserDataFingerprint,
  writeAutoBackupFile,
  pruneAutoBackupFiles,
  scheduleAutoBackupAfterUserDataChange,
  cancelScheduledAutoBackup,
  runManualUserDataBackup,
  getAutoBackupQuietMs,
  getAutoBackupQuietMinutes,
  _resetAutoBackupStampForTests,
  MAX_AUTO_BACKUP_FILES,
  AUTO_BACKUP_QUIET_MS,
  BACKUP_SUBDIR,
  QUIET_MINUTES_KEY,
} from './autoUserBackup.js'

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'lemon-backup-test-'))
const configDir = path.join(tmpRoot, 'config')
const downloadDir = path.join(tmpRoot, 'downloads')
let testerId = ''

function backupJsonCount() {
  const dir = path.join(downloadDir, BACKUP_SUBDIR)
  if (!fs.existsSync(dir)) return 0
  return fs.readdirSync(dir).filter((n) => /^lemon-music-backup-.*\.json$/i.test(n)).length
}

test.before(() => {
  fs.mkdirSync(downloadDir, { recursive: true })
  initDB(configDir)
  setGlobalSettings({ 'download.savePath': downloadDir })
  const user = createUser({
    username: 'backup_tester',
    password: 'testpass1',
    displayName: '备份测试',
    role: 'admin',
  })
  testerId = user.id
  setLibraryUserData(user.id, {
    playlists: [{ id: 'pl1', name: '我的歌单', tracks: [{ name: '测歌', singer: '测歌手' }] }],
    favorites: [{ name: '收藏曲', singer: 'A' }],
    favoriteAlbums: [],
    favoriteArtists: [],
    recentPlays: [],
    playStats: [],
    revision: 1,
  })
  setUserSettings(user.id, { 'source.active': JSON.stringify(['src_demo']) })
  getDB().prepare(`
    INSERT INTO user_apis (id, name, description, script, author, version, homepage, sources)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    'src_demo',
    '演示音源',
    'for backup test',
    '// demo script\nmodule.exports = { name: "demo" }',
    'tester',
    '0.0.1',
    '',
    JSON.stringify({ kw: { name: '酷我' } }),
  )
})

test.after(() => {
  cancelScheduledAutoBackup()
  try {
    getDB()?.close?.()
  } catch {}
  fs.rmSync(tmpRoot, { recursive: true, force: true })
})

test('version-triggered backup is disabled', () => {
  assert.equal(shouldAutoBackup('1.2.17.16', '1.2.18.0'), false)
  assert.equal(getAutoBackupDecision('1.2.17.16', '1.2.18.0').reason, 'version-backup-disabled')
  const r = maybeAutoBackupOnUpdate({
    currentVersion: '1.2.17.16',
    latestVersion: '9.9.9.9',
    downloadRoot: downloadDir,
  })
  assert.equal(r.ok, false)
  assert.equal(r.reason, 'version-backup-disabled')
})

test('quiet window default is 10 minutes and follows setting', () => {
  assert.equal(AUTO_BACKUP_QUIET_MS, 10 * 60 * 1000)
  setGlobalSettings({ [QUIET_MINUTES_KEY]: '10' })
  assert.equal(getAutoBackupQuietMinutes(), 10)
  assert.equal(getAutoBackupQuietMs(), 10 * 60 * 1000)
  setGlobalSettings({ [QUIET_MINUTES_KEY]: '30' })
  assert.equal(getAutoBackupQuietMinutes(), 30)
  assert.equal(getAutoBackupQuietMs(), 30 * 60 * 1000)
  setGlobalSettings({ [QUIET_MINUTES_KEY]: '999' })
  assert.equal(getAutoBackupQuietMinutes(), 10)
  setGlobalSettings({ [QUIET_MINUTES_KEY]: '10' })
})

test('runManualUserDataBackup always writes even if fingerprint unchanged', () => {
  cancelScheduledAutoBackup()
  _resetAutoBackupStampForTests()
  const first = runManualUserDataBackup({ downloadRoot: downloadDir })
  assert.equal(first.ok, true)
  assert.equal(first.reason, 'manual')
  assert.match(first.fileName, /-manual-/)
  const second = runManualUserDataBackup({ downloadRoot: downloadDir })
  assert.equal(second.ok, true)
  assert.equal(second.reason, 'manual')
  assert.notEqual(second.fileName, first.fileName)
  // 指纹已更新，自动备份应跳过
  const auto = maybeAutoBackupAfterUserDataChange({ downloadRoot: downloadDir })
  assert.equal(auto.reason, 'already-backed-up')
})

test('buildAutoBackupPayload includes sources and playlists', () => {
  const payload = buildAutoBackupPayload({
    currentVersion: '1.2.17.16',
    latestVersion: '1.2.18.0',
  })
  assert.equal(payload.app, 'lemon-music')
  assert.equal(payload.type, 'auto-upgrade-backup')
  assert.equal(payload.version, 2)
  assert.ok(payload.data.sources.some((s) => s.id === 'src_demo' && s.script.includes('demo script')))
  const u = payload.data.users.find((x) => x.username === 'backup_tester')
  assert.ok(u)
  assert.equal(u.playlists[0]?.name, '我的歌单')
  assert.equal(u.favorites.length, 1)
  assert.ok(u.settings['source.active'])
})

test('maybeAutoBackupAfterUserDataChange backs up on content change only', () => {
  cancelScheduledAutoBackup()
  _resetAutoBackupStampForTests()
  const first = maybeAutoBackupAfterUserDataChange({ downloadRoot: downloadDir })
  assert.equal(first.ok, true)
  assert.equal(first.reason, 'content-changed')
  assert.match(first.fileName, /-upd-/)
  assert.ok(fs.existsSync(first.filePath))
  assert.ok(first.filePath.includes(BACKUP_SUBDIR))

  const second = maybeAutoBackupAfterUserDataChange({ downloadRoot: downloadDir })
  assert.equal(second.ok, false)
  assert.equal(second.reason, 'already-backed-up')

  // 仅播放历史变化不触发备份
  const before = getLibraryUserData(testerId)
  setLibraryUserData(testerId, {
    ...before,
    recentPlays: [{ name: '随便听听' }],
    playStats: [...(before.playStats || []), { key: 'k1', count: 1 }],
    revision: (before.revision || 0) + 1,
  })
  const playbackOnly = maybeAutoBackupAfterUserDataChange({ downloadRoot: downloadDir })
  assert.equal(playbackOnly.ok, false)

  // 新增收藏 → 触发备份
  const mid = getLibraryUserData(testerId)
  setLibraryUserData(testerId, {
    ...mid,
    favorites: [...(mid.favorites || []), { name: '新收藏', singer: 'B' }],
    revision: (mid.revision || 0) + 1,
  })
  assert.notEqual(computeUserDataFingerprint(), first.fingerprint)
  const third = maybeAutoBackupAfterUserDataChange({ downloadRoot: downloadDir })
  assert.equal(third.ok, true)
  assert.equal(third.reason, 'content-changed')
  const parsed = JSON.parse(fs.readFileSync(third.filePath, 'utf8'))
  assert.ok(parsed.data.users.some((u) => u.username === 'backup_tester' && u.favorites.length === 2))
})

test('scheduleAutoBackupAfterUserDataChange resets quiet timer', async () => {
  cancelScheduledAutoBackup()
  _resetAutoBackupStampForTests()

  const seeded = maybeAutoBackupAfterUserDataChange({ downloadRoot: downloadDir })
  assert.equal(seeded.ok, true)

  const mid = getLibraryUserData(testerId)
  setLibraryUserData(testerId, {
    ...mid,
    playlists: [
      ...(mid.playlists || []),
      { id: `pl_quiet_${Date.now()}`, name: '安静窗口歌单', tracks: [] },
    ],
    revision: (mid.revision || 0) + 1,
  })

  const beforeCount = backupJsonCount()
  // t0 schedule 120ms；t40 再 schedule → 应在约 t160 才写出，t100 时仍未写
  scheduleAutoBackupAfterUserDataChange(120)
  await new Promise((r) => setTimeout(r, 40))
  scheduleAutoBackupAfterUserDataChange(120)
  await new Promise((r) => setTimeout(r, 60))
  assert.equal(backupJsonCount(), beforeCount, 'quiet window should still be open')

  await new Promise((r) => setTimeout(r, 90))
  assert.equal(backupJsonCount(), beforeCount + 1, 'backup after quiet window')

  const again = maybeAutoBackupAfterUserDataChange({ downloadRoot: downloadDir })
  assert.equal(again.reason, 'already-backed-up')
  cancelScheduledAutoBackup()
})

test('pruneAutoBackupFiles keeps newest MAX_AUTO_BACKUP_FILES', () => {
  const root = path.join(tmpRoot, 'retention')
  const dir = path.join(root, BACKUP_SUBDIR)
  fs.mkdirSync(dir, { recursive: true })
  const total = MAX_AUTO_BACKUP_FILES + 5
  const baseMs = Date.now() - total * 1000
  for (let i = 0; i < total; i += 1) {
    const name = `lemon-music-backup-1.0.0-old-${String(i).padStart(2, '0')}.json`
    const filePath = path.join(dir, name)
    fs.writeFileSync(filePath, '{}', 'utf8')
    const t = new Date(baseMs + i * 1000)
    fs.utimesSync(filePath, t, t)
  }
  fs.writeFileSync(path.join(dir, 'keep-me.txt'), 'x', 'utf8')
  const removed = pruneAutoBackupFiles(dir)
  assert.equal(removed, 5)
  const left = fs.readdirSync(dir).filter((n) => /^lemon-music-backup-.*\.json$/i.test(n))
  assert.equal(left.length, MAX_AUTO_BACKUP_FILES)
  assert.ok(!left.includes('lemon-music-backup-1.0.0-old-00.json'))
  assert.ok(fs.existsSync(path.join(dir, 'keep-me.txt')))
})

test('writeAutoBackupFile creates lemon-backups subdir', () => {
  const payload = buildAutoBackupPayload({
    currentVersion: '1.0.0',
    latestVersion: '1.0.1',
  })
  const written = writeAutoBackupFile(payload, downloadDir)
  assert.ok(fs.existsSync(written.dir))
  assert.match(written.fileName, /^lemon-music-backup-/)
})

test('listUsers available for fingerprint', () => {
  assert.ok(listUsers().some((u) => u.id === testerId))
})
