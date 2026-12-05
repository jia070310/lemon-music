/**
 * Subsonic 访客凭证：可按备注（朋友 A/B）分别发放 API Key 或连接密码，
 * 支持启用 / 停用 / 删除；主账号仍保留原有 apiKey / appPassword。
 */
import { randomBytes } from 'crypto'
import { getDB } from '../db.js'
import { getUserSettings, setUserSettings } from './userSettings.js'

export const SUBSONIC_CREDENTIALS_KEY = 'subsonic.credentials'
const MAX_CREDENTIALS = 40

function nowIso() {
  return new Date().toISOString()
}

function newId() {
  return `cred_${randomBytes(8).toString('hex')}`
}

function normalizeName(name) {
  return String(name || '').trim().slice(0, 40)
}

function normalizeType(type) {
  const t = String(type || '').trim().toLowerCase()
  if (t === 'apikey' || t === 'api_key' || t === 'api-key') return 'apiKey'
  if (t === 'password' || t === 'apppassword' || t === 'app_password') return 'password'
  return ''
}

function normalizeSecret(type, secret) {
  const s = String(secret || '').trim()
  if (type === 'apiKey') {
    if (s) return s.slice(0, 128)
    return randomBytes(24).toString('hex')
  }
  // 连接密码：留空则自动生成；多条可同时用于 u+p / Token 鉴权
  if (!s) return randomBytes(9).toString('base64url').slice(0, 12)
  if (s.length < 4) throw new Error('连接密码至少 4 位')
  if (s.length > 128) throw new Error('连接密码过长')
  return s
}

function readList(userId) {
  const raw = getUserSettings(userId)?.[SUBSONIC_CREDENTIALS_KEY]
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((x) => x && typeof x === 'object')
      .map((x) => ({
        id: String(x.id || ''),
        name: normalizeName(x.name) || '未命名',
        type: normalizeType(x.type) || 'apiKey',
        secret: String(x.secret || ''),
        enabled: x.enabled !== false && x.enabled !== 'false',
        createdAt: String(x.createdAt || ''),
        updatedAt: String(x.updatedAt || ''),
      }))
      .filter((x) => x.id && x.secret && (x.type === 'apiKey' || x.type === 'password'))
  } catch {
    return []
  }
}

function writeList(userId, list) {
  setUserSettings(userId, {
    [SUBSONIC_CREDENTIALS_KEY]: JSON.stringify(list.slice(0, MAX_CREDENTIALS)),
  })
  return list
}

/** 返回给设置页（含明文 secret，仅本人可见） */
export function listSubsonicCredentials(userId) {
  return readList(userId)
}

export function createSubsonicCredential(userId, { name, type, secret } = {}) {
  const t = normalizeType(type)
  if (!t) throw new Error('凭证类型无效，请选择 API Key 或连接密码')
  const label = normalizeName(name)
  if (!label) throw new Error('请填写备注（如朋友 A）')
  const list = readList(userId)
  if (list.length >= MAX_CREDENTIALS) throw new Error(`最多 ${MAX_CREDENTIALS} 条访客凭证`)
  const item = {
    id: newId(),
    name: label,
    type: t,
    secret: normalizeSecret(t, secret),
    enabled: true,
    createdAt: nowIso(),
    updatedAt: nowIso(),
  }
  list.push(item)
  writeList(userId, list)
  return item
}

export function updateSubsonicCredential(userId, id, patch = {}) {
  const cid = String(id || '').trim()
  if (!cid) throw new Error('缺少凭证 id')
  const list = readList(userId)
  const idx = list.findIndex((x) => x.id === cid)
  if (idx < 0) throw new Error('凭证不存在')
  const cur = { ...list[idx] }
  if (patch.name != null) {
    const label = normalizeName(patch.name)
    if (!label) throw new Error('备注不能为空')
    cur.name = label
  }
  if (patch.enabled != null) {
    cur.enabled = Boolean(patch.enabled)
  }
  if (patch.secret != null && String(patch.secret).trim()) {
    cur.secret = normalizeSecret(cur.type, patch.secret)
  }
  cur.updatedAt = nowIso()
  list[idx] = cur
  writeList(userId, list)
  return cur
}

export function deleteSubsonicCredential(userId, id) {
  const cid = String(id || '').trim()
  if (!cid) throw new Error('缺少凭证 id')
  const list = readList(userId)
  const next = list.filter((x) => x.id !== cid)
  if (next.length === list.length) throw new Error('凭证不存在')
  writeList(userId, next)
  return { ok: true, id: cid }
}

/** 鉴权：匹配任意启用中的访客 API Key → 所属用户 id */
export function findUserIdByGuestApiKey(apiKey) {
  const key = String(apiKey || '').trim()
  if (!key) return null
  const db = getDB()
  if (!db) return null
  const rows = db.prepare(`
    SELECT user_id, value FROM user_settings WHERE key = ?
  `).all(SUBSONIC_CREDENTIALS_KEY)
  for (const row of rows) {
    let list = []
    try {
      list = JSON.parse(row.value || '[]')
    } catch {
      continue
    }
    if (!Array.isArray(list)) continue
    for (const item of list) {
      if (!item || item.type !== 'apiKey') continue
      if (item.enabled === false || item.enabled === 'false') continue
      if (String(item.secret || '') === key) return row.user_id
    }
  }
  return null
}

/** 用户下所有启用中的访客连接密码 */
export function listEnabledGuestPasswords(userId) {
  return readList(userId)
    .filter((x) => x.type === 'password' && x.enabled && x.secret)
    .map((x) => x.secret)
}
