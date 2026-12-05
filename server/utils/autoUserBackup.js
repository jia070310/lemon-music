/**
 * 自动把音源 / 歌单 / 收藏等用户数据备份到下载目录。
 *
 * 触发条件：歌单 / 收藏 / 音源 / 播客 / 相关设置等用户数据变更后，
 * 进入「安静窗口」——期间若持续有操作则不断延后；安静满设定分钟数
 * 且内容指纹相对上次备份有变化，才写入一份。
 *
 * 不再因 GitHub 检测到新版本而备份。
 * 备份文件最多保留 MAX_AUTO_BACKUP_FILES 份，超出时删除最早的。
 */
import fs from 'fs'
import path from 'path'
import crypto from 'crypto'
import { getDB } from '../db.js'
import { listUsers } from './auth.js'
import { getLibraryUserData } from './libraryUserData.js'
import { getUserSettings, setGlobalSettings, USER_SETTING_KEYS } from './userSettings.js'
import { getSharedDownloadSavePath } from './filePaths.js'
import { getAppVersion } from './version.js'
import { ensurePodcastTables, listFeeds } from './podcastStore.js'

/** @deprecated 已取消「检测新版本即备份」，保留键名仅兼容旧数据清理 */
const STAMP_KEY = 'backup.autoForLatestVersion'
const FINGERPRINT_KEY = 'backup.autoContentFingerprint'
const QUIET_MINUTES_KEY = 'backup.autoQuietMinutes'
const BACKUP_SUBDIR = 'lemon-backups'
/** 自动备份最多保留份数，超出后删除最早的文件 */
export const MAX_AUTO_BACKUP_FILES = 20
/** 可选的安静窗口（分钟） */
export const AUTO_BACKUP_QUIET_MINUTE_OPTIONS = [5, 10, 15, 30, 60]
/** 默认安静窗口（毫秒）；实际以设置 backup.autoQuietMinutes 为准 */
export const AUTO_BACKUP_QUIET_MS = 10 * 60 * 1000

/** 与设置页「导出备份」一致的用户设置键 */
export const EXPORTABLE_USER_KEYS = [
  'ui.theme',
  'ui.librarySongColumns',
  'ui.lyricColorPreset',
  'ui.lyricTextColor',
  'ui.lyricHighlightColor',
  'player.coverStyle',
  'player.visualizer',
  'player.visualizerStyle',
  'playlist.remoteSyncDays',
  'download.usePersonalSavePath',
  'source.active',
  'source.enabledPlatforms',
  'source.autoClosedPlatforms',
  'source.previewAutoCloseSkip',
].filter((k) => USER_SETTING_KEYS.has(k))

function readSetting(key) {
  const db = getDB()
  if (!db) return ''
  try {
    return String(db.prepare('SELECT value FROM settings WHERE key = ?').get(key)?.value || '')
  } catch {
    return ''
  }
}

function readSavedFingerprint() {
  return readSetting(FINGERPRINT_KEY)
}

/** 读取可配置的安静窗口（毫秒） */
export function getAutoBackupQuietMs() {
  const raw = Number.parseInt(String(readSetting(QUIET_MINUTES_KEY) || '10'), 10)
  const mins = AUTO_BACKUP_QUIET_MINUTE_OPTIONS.includes(raw) ? raw : 10
  return mins * 60 * 1000
}

export function getAutoBackupQuietMinutes() {
  return Math.round(getAutoBackupQuietMs() / 60000)
}

/** 仅更新内容指纹 */
function writeFingerprint(fingerprint) {
  setGlobalSettings({ [FINGERPRINT_KEY]: String(fingerprint || '') })
}

function pickUserSettings(userId) {
  const all = getUserSettings(userId)
  const settings = {}
  for (const key of EXPORTABLE_USER_KEYS) {
    if (all[key] != null) settings[key] = all[key]
  }
  return settings
}

function listSourceScripts() {
  const db = getDB()
  if (!db) return []
  try {
    const rows = db.prepare(`
      SELECT id, name, description, author, version, homepage, script, sources, updated_at
      FROM user_apis ORDER BY created_at ASC
    `).all()
    return rows.map((row) => {
      let sources = {}
      try {
        sources = JSON.parse(row.sources || '{}') || {}
      } catch {
        sources = {}
      }
      return {
        id: row.id,
        name: row.name,
        description: row.description || '',
        author: row.author || '',
        version: row.version || '',
        homepage: row.homepage || '',
        script: row.script || '',
        sources,
        updatedAt: row.updated_at || 0,
      }
    })
  } catch {
    return []
  }
}

function listUserPodcastFeeds(userId) {
  try {
    ensurePodcastTables()
    return listFeeds(userId).map((f) => ({
      id: f.id,
      url: f.url,
      title: f.title,
      author: f.author,
      imageUrl: f.imageUrl,
      siteUrl: f.siteUrl,
    }))
  } catch {
    return []
  }
}

/**
 * 用户数据内容指纹：音源增删改、歌单/收藏/播客/相关设置变化都会变。
 * 不包含播放历史（recentPlays/playStats）与 revision，避免听歌产生的同步频繁触发备份。
 * 不依赖完整 payload 序列化，避免 exportedAt 等噪声。
 */
export function computeUserDataFingerprint() {
  const sources = listSourceScripts().map((s) => ({
    id: s.id,
    name: s.name,
    version: s.version,
    updatedAt: s.updatedAt,
    scriptLen: (s.script || '').length,
    scriptHash: crypto.createHash('sha1').update(s.script || '').digest('hex').slice(0, 12),
  }))

  const users = listUsers().map((u) => {
    const userData = getLibraryUserData(u.id)
    const settings = pickUserSettings(u.id)
    const feeds = listUserPodcastFeeds(u.id)
    return {
      id: u.id,
      playlists: userData.playlists || [],
      favorites: userData.favorites || [],
      favoriteAlbums: userData.favoriteAlbums || [],
      favoriteArtists: userData.favoriteArtists || [],
      settings,
      podcastFeeds: feeds.map((f) => ({ id: f.id, url: f.url })),
    }
  })

  const raw = JSON.stringify({ sources, users })
  return crypto.createHash('sha1').update(raw).digest('hex')
}

/** 构建单用户导出（设置页手动备份） */
export function buildUserBackupPayload(user, { includeSources = false } = {}) {
  const userData = getLibraryUserData(user.id)
  const payload = {
    app: 'lemon-music',
    type: 'user-backup',
    version: 1,
    exportedAt: new Date().toISOString(),
    username: user.username,
    data: {
      playlists: userData.playlists || [],
      favorites: userData.favorites || [],
      favoriteAlbums: userData.favoriteAlbums || [],
      favoriteArtists: userData.favoriteArtists || [],
      recentPlays: userData.recentPlays || [],
      playStats: userData.playStats || [],
      settings: pickUserSettings(user.id),
      podcastFeeds: listUserPodcastFeeds(user.id),
    },
  }
  if (includeSources) {
    payload.data.sources = listSourceScripts().map(({ updatedAt, ...rest }) => rest)
  }
  return payload
}

/** 全站自动备份（含全部用户 + 音源脚本）；reason 多为 content-changed */
export function buildAutoBackupPayload({ currentVersion, latestVersion, reason = 'content-changed' } = {}) {
  const users = listUsers().map((u) => {
    const userData = getLibraryUserData(u.id)
    return {
      id: u.id,
      username: u.username,
      displayName: u.displayName || u.display_name || '',
      role: u.role,
      playlists: userData.playlists || [],
      favorites: userData.favorites || [],
      favoriteAlbums: userData.favoriteAlbums || [],
      favoriteArtists: userData.favoriteArtists || [],
      recentPlays: userData.recentPlays || [],
      playStats: userData.playStats || [],
      settings: pickUserSettings(u.id),
      podcastFeeds: listUserPodcastFeeds(u.id),
    }
  })

  return {
    app: 'lemon-music',
    type: 'auto-upgrade-backup',
    version: 2,
    exportedAt: new Date().toISOString(),
    currentVersion: String(currentVersion || getAppVersion()),
    latestVersion: String(latestVersion || ''),
    reason: reason === 'manual' || reason === 'content-changed' ? reason : 'version',
    data: {
      sources: listSourceScripts().map(({ updatedAt, ...rest }) => rest),
      users,
    },
  }
}

/**
 * 从备份恢复音源脚本（全局 user_apis）。
 * 保留备份中的原 id，使 source.active 等设置引用不失效；
 * merge 跳过已存在的同 id 行，replace 用备份内容覆盖。
 */
export function restoreSourceScripts(sources, { mode = 'replace' } = {}) {
  const result = { added: 0, updated: 0, skipped: 0 }
  if (!Array.isArray(sources) || !sources.length) return result
  const db = getDB()
  if (!db) return result
  const getById = db.prepare('SELECT id FROM user_apis WHERE id = ?')
  const insert = db.prepare(`
    INSERT INTO user_apis (id, name, description, script, author, version, homepage, sources, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, unixepoch())
  `)
  const update = db.prepare(`
    UPDATE user_apis
    SET name = ?, description = ?, script = ?, author = ?, version = ?, homepage = ?, sources = ?, updated_at = unixepoch()
    WHERE id = ?
  `)
  const tx = db.transaction((list) => {
    for (const s of list) {
      const script = String(s?.script || '')
      if (!script.trim()) {
        result.skipped += 1
        continue
      }
      const fields = [
        String(s?.name || ''),
        String(s?.description || ''),
        script,
        String(s?.author || ''),
        String(s?.version || ''),
        String(s?.homepage || ''),
        typeof s?.sources === 'string' ? s.sources : JSON.stringify(s?.sources || {}),
      ]
      const id = String(s?.id || '')
      const exists = id ? getById.get(id) : null
      if (exists) {
        if (mode === 'merge') {
          result.skipped += 1
          continue
        }
        update.run(...fields, id)
        result.updated += 1
      } else {
        const newId = id || `user_api_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
        insert.run(newId, ...fields)
        result.added += 1
      }
    }
  })
  tx(sources)
  return result
}

/** 从备份恢复播客订阅：按 user_id + url 去重，仅写入元数据，不联网拉取 */
export function restorePodcastFeeds(userId, feeds) {
  const result = { added: 0, skipped: 0 }
  if (!Array.isArray(feeds) || !feeds.length) return result
  const db = getDB()
  if (!db) return result
  ensurePodcastTables()
  const exists = db.prepare('SELECT 1 FROM podcast_feeds WHERE user_id = ? AND url = ?')
  const insert = db.prepare(`
    INSERT INTO podcast_feeds (id, user_id, url, title, author, description, image_url, site_url, last_error, last_fetched_at)
    VALUES (?, ?, ?, ?, ?, '', ?, ?, '', 0)
  `)
  const tx = db.transaction((list) => {
    for (const f of list) {
      const url = String(f?.url || '').trim()
      if (!/^https?:\/\//i.test(url) || exists.get(userId, url)) {
        result.skipped += 1
        continue
      }
      insert.run(
        crypto.randomUUID(),
        userId,
        url,
        String(f?.title || ''),
        String(f?.author || ''),
        String(f?.imageUrl || ''),
        String(f?.siteUrl || ''),
      )
      result.added += 1
    }
  })
  tx(feeds)
  return result
}

/**
 * @deprecated 已取消版本触发；保留空实现避免旧调用报错。
 * @returns {{ should: boolean, reason: string }}
 */
export function getAutoBackupDecision(_currentVersion, _latestVersion, _fingerprint = null) {
  return { should: false, reason: 'version-backup-disabled' }
}

/** @deprecated 已取消版本触发 */
export function shouldAutoBackup(_currentVersion, _latestVersion) {
  return false
}

function safeFilePart(v) {
  return String(v || 'unknown').replace(/[^\w.-]+/g, '_').slice(0, 32)
}

/** 仅保留最新的 max 份自动备份，删除最早的文件 */
export function pruneAutoBackupFiles(dir, max = MAX_AUTO_BACKUP_FILES) {
  try {
    const names = fs.readdirSync(dir)
      .filter((name) => /^lemon-music-backup-.*\.json$/i.test(name))
    if (names.length <= max) return 0
    const entries = names.map((name) => {
      const filePath = path.join(dir, name)
      let mtimeMs = 0
      try {
        mtimeMs = fs.statSync(filePath).mtimeMs
      } catch {}
      return { name, filePath, mtimeMs }
    })
    entries.sort((a, b) => a.mtimeMs - b.mtimeMs || a.name.localeCompare(b.name))
    const overflow = entries.length - max
    let removed = 0
    for (let i = 0; i < overflow; i += 1) {
      try {
        fs.unlinkSync(entries[i].filePath)
        removed += 1
      } catch {}
    }
    return removed
  } catch {
    return 0
  }
}

/**
 * 写入下载目录下 lemon-backups/
 * @returns {{ filePath: string, fileName: string, dir: string, pruned: number }}
 */
export function writeAutoBackupFile(payload, downloadRoot) {
  const root = String(downloadRoot || '').trim()
  if (!root) throw new Error('下载目录未配置')
  const dir = path.join(root, BACKUP_SUBDIR)
  fs.mkdirSync(dir, { recursive: true })
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 23)
  const reason = String(payload.reason || '')
  const tag = reason === 'content-changed' ? 'upd' : reason === 'manual' ? 'manual' : 'ver'
  const current = safeFilePart(payload.currentVersion)
  const latest = safeFilePart(payload.latestVersion)
  const versionPart = latest && latest !== current ? `${current}-to-${latest}` : current
  const fileName = `lemon-music-backup-${versionPart}-${tag}-${stamp}.json`
  const filePath = path.join(dir, fileName)
  fs.writeFileSync(filePath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8')
  const pruned = pruneAutoBackupFiles(dir)
  return { filePath, fileName, dir, pruned }
}

/**
 * @deprecated 已取消「检测 GitHub 新版本即备份」；请改用 maybeAutoBackupAfterUserDataChange。
 */
export function maybeAutoBackupOnUpdate(_opts = {}) {
  return { ok: false, skipped: true, reason: 'version-backup-disabled' }
}

/** @deprecated 已取消版本触发备份 */
export async function runAutoBackupVersionCheck() {
  return { ok: false, skipped: true, reason: 'version-backup-disabled' }
}

/**
 * 用户数据变更后调度备份：每次调用都会重置安静计时。
 * 连续改歌单 / 连下 / 播客操作期间不会写入；安静满 quietMs 后若指纹有变化才备一份。
 * @param {number} [delayMs] 显式传入时优先（测试用）；否则读设置 backup.autoQuietMinutes
 */
let _userDataBackupTimer = null
export function scheduleAutoBackupAfterUserDataChange(delayMs) {
  const n = Number(delayMs)
  const quietMs = Number.isFinite(n) && n > 0 ? n : getAutoBackupQuietMs()
  if (_userDataBackupTimer) clearTimeout(_userDataBackupTimer)
  _userDataBackupTimer = setTimeout(() => {
    _userDataBackupTimer = null
    try {
      maybeAutoBackupAfterUserDataChange()
    } catch (e) {
      console.warn('[backup] 用户数据变更后备份失败:', e?.message || e)
    }
  }, quietMs)
  _userDataBackupTimer.unref?.()
}

/** 取消待执行的安静备份（测试 / 关服） */
export function cancelScheduledAutoBackup() {
  if (_userDataBackupTimer) {
    clearTimeout(_userDataBackupTimer)
    _userDataBackupTimer = null
  }
}

function writeUserDataBackupFile({ downloadRoot, reason }) {
  const current = getAppVersion()
  const fingerprint = computeUserDataFingerprint()
  const root = downloadRoot || getSharedDownloadSavePath()
  if (!root) {
    return { ok: false, skipped: true, reason: 'no-download-path' }
  }
  const payload = buildAutoBackupPayload({
    currentVersion: current,
    latestVersion: current,
    reason,
  })
  const written = writeAutoBackupFile(payload, root)
  writeFingerprint(fingerprint)
  return {
    ok: true,
    skipped: false,
    reason,
    currentVersion: current,
    latestVersion: current,
    fingerprint,
    ...written,
    sourceCount: payload.data.sources?.length || 0,
    userCount: payload.data.users?.length || 0,
  }
}

export function maybeAutoBackupAfterUserDataChange({ downloadRoot } = {}) {
  const fingerprint = computeUserDataFingerprint()
  if (fingerprint === readSavedFingerprint()) {
    return { ok: false, skipped: true, reason: 'already-backed-up' }
  }
  const result = writeUserDataBackupFile({ downloadRoot, reason: 'content-changed' })
  if (result.ok) {
    console.log(`[backup] 用户操作已安静一段时间，数据有变更（当前版本 ${result.currentVersion}），已自动备份 → ${result.filePath}`)
  }
  return result
}

/**
 * 手动立即备份到下载目录 lemon-backups/（忽略指纹是否变化）。
 * 写入成功后更新指纹并取消待执行的安静备份。
 */
export function runManualUserDataBackup({ downloadRoot } = {}) {
  const result = writeUserDataBackupFile({ downloadRoot, reason: 'manual' })
  if (result.ok) {
    cancelScheduledAutoBackup()
    console.log(`[backup] 手动备份完成（当前版本 ${result.currentVersion}）→ ${result.filePath}`)
  }
  return result
}

/** 供测试重置 stamp + fingerprint */
export function _resetAutoBackupStampForTests() {
  const db = getDB()
  if (!db) return
  try {
    db.prepare('DELETE FROM settings WHERE key = ?').run(STAMP_KEY)
    db.prepare('DELETE FROM settings WHERE key = ?').run(FINGERPRINT_KEY)
  } catch {}
}

export { STAMP_KEY, FINGERPRINT_KEY, BACKUP_SUBDIR, QUIET_MINUTES_KEY }
