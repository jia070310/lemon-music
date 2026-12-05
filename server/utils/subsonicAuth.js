import { createHash, randomBytes, timingSafeEqual } from 'crypto'
import { getDB } from '../db.js'
import { findUserById, findUserByUsername, verifyPassword, toPublicUser } from './auth.js'
import { getUserSettings, setUserSettings } from './userSettings.js'
import {
  findUserIdByGuestApiKey,
  listEnabledGuestPasswords,
} from './subsonicCredentials.js'

export const SUBSONIC_APP_PASSWORD_KEY = 'subsonic.appPassword'
export const SUBSONIC_API_KEY_KEY = 'subsonic.apiKey'

function md5Hex(text) {
  return createHash('md5').update(String(text || ''), 'utf8').digest('hex')
}

function safeEqualStr(a, b) {
  const aa = Buffer.from(String(a || ''), 'utf8')
  const bb = Buffer.from(String(b || ''), 'utf8')
  if (aa.length !== bb.length) return false
  try {
    return timingSafeEqual(aa, bb)
  } catch {
    return false
  }
}

export function decodeSubsonicPassword(p) {
  const raw = String(p ?? '')
  if (!raw) return ''
  if (raw.startsWith('enc:')) {
    try {
      return Buffer.from(raw.slice(4), 'hex').toString('utf8')
    } catch {
      return ''
    }
  }
  return raw
}

export function getSubsonicAppPassword(userId) {
  return String(getUserSettings(userId)[SUBSONIC_APP_PASSWORD_KEY] || '')
}

export function setSubsonicAppPassword(userId, password) {
  const next = String(password || '')
  if (!next) {
    setUserSettings(userId, { [SUBSONIC_APP_PASSWORD_KEY]: '' })
    return ''
  }
  if (next.length < 4) throw new Error('Subsonic 连接密码至少 4 位')
  setUserSettings(userId, { [SUBSONIC_APP_PASSWORD_KEY]: next })
  return next
}

export function getSubsonicApiKey(userId) {
  return String(getUserSettings(userId)[SUBSONIC_API_KEY_KEY] || '')
}

export function ensureSubsonicApiKey(userId) {
  let key = getSubsonicApiKey(userId)
  if (key) return key
  key = randomBytes(24).toString('hex')
  setUserSettings(userId, { [SUBSONIC_API_KEY_KEY]: key })
  return key
}

export function rotateSubsonicApiKey(userId) {
  const key = randomBytes(24).toString('hex')
  setUserSettings(userId, { [SUBSONIC_API_KEY_KEY]: key })
  return key
}

/**
 * @returns {{ ok: true, user: object, authUser: object } | { ok: false, code: number, message: string }}
 */
function matchAnyPasswordToken(passwords, token, salt) {
  const want = String(token || '').toLowerCase()
  for (const pwd of passwords) {
    if (!pwd) continue
    if (safeEqualStr(md5Hex(pwd + salt), want)) return true
  }
  return false
}

export function authenticateSubsonic(params = {}) {
  const apiKey = String(params.apiKey || '').trim()
  if (apiKey) {
    if (params.u || params.p || params.t || params.s) {
      // OpenSubsonic apiKeyAuthentication：冲突鉴权 → 43
      return { ok: false, code: 43, message: 'Multiple conflicting authentication mechanisms provided' }
    }
    const db = getDB()
    if (!db) return { ok: false, code: 0, message: 'Database unavailable' }
    // 1) 主 API Key
    const row = db.prepare(`
      SELECT user_id FROM user_settings WHERE key = ? AND value = ? LIMIT 1
    `).get(SUBSONIC_API_KEY_KEY, apiKey)
    let userId = row?.user_id || null
    // 2) 访客 API Key（可单独停用）
    if (!userId) userId = findUserIdByGuestApiKey(apiKey)
    if (!userId) return { ok: false, code: 44, message: 'Invalid API key' }
    const user = findUserById(userId)
    if (!user) return { ok: false, code: 44, message: 'Invalid API key' }
    return { ok: true, user: toPublicUser(user), authUser: user }
  }

  const username = String(params.u || '').trim()
  if (!username) return { ok: false, code: 10, message: 'Required parameter is missing: u' }
  const user = findUserByUsername(username)
  if (!user) return { ok: false, code: 40, message: 'Wrong username or password' }

  const appPassword = getSubsonicAppPassword(user.id)
  const guestPasswords = listEnabledGuestPasswords(user.id)
  const passwordCandidates = [appPassword, ...guestPasswords].filter(Boolean)

  const token = String(params.t || '').trim()
  const salt = String(params.s || '')
  if (token || salt) {
    if (!token || !salt) return { ok: false, code: 10, message: 'Required parameter is missing: t/s' }
    if (!passwordCandidates.length) {
      return {
        ok: false,
        code: 41,
        message: 'Token authentication requires a Subsonic app password. Set one in Lemon settings, or use password auth.',
      }
    }
    if (!matchAnyPasswordToken(passwordCandidates, token, salt)) {
      return { ok: false, code: 40, message: 'Wrong username or password' }
    }
    return { ok: true, user: toPublicUser(user), authUser: user }
  }

  if (params.p == null || params.p === '') {
    return { ok: false, code: 10, message: 'Required parameter is missing: p or t/s' }
  }
  const password = decodeSubsonicPassword(params.p)
  if (!password) return { ok: false, code: 40, message: 'Wrong username or password' }

  for (const pwd of passwordCandidates) {
    if (password === pwd) {
      return { ok: true, user: toPublicUser(user), authUser: user }
    }
  }
  if (verifyPassword(password, user.password_hash)) {
    return { ok: true, user: toPublicUser(user), authUser: user }
  }
  return { ok: false, code: 40, message: 'Wrong username or password' }
}
