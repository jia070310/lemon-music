import fs from 'fs'
import path from 'path'
import { spawn } from 'child_process'
import {
  getBundledPresetsRoot,
  getInstalledPluginsRoot,
  getPluginInstallDir,
  getPluginStatePath,
} from './pluginPaths.js'
import {
  activatePluginDir,
  deactivatePluginModule,
  readPluginManifest,
} from './loader.js'
import {
  hasCapability,
  listCapabilities,
  PLUGIN_API_VERSION,
  snapshotRegistry,
  unregisterPlugin,
} from './capabilityRegistry.js'

/** 首次启动默认启用：仅官方预置播客 / 电台（在线音源包不内置） */
const DEFAULT_ENABLED = ['lemon.podcast', 'lemon.radio']
const BUNDLED_ONLINE_SOURCES_ID = 'community.online-sources'

let bootPromise = null

function readState() {
  const p = getPluginStatePath()
  try {
    if (!fs.existsSync(p)) return null
    return JSON.parse(fs.readFileSync(p, 'utf8'))
  } catch {
    return null
  }
}

function writeState(state) {
  const p = getPluginStatePath()
  fs.mkdirSync(path.dirname(p), { recursive: true })
  const tmp = `${p}.${process.pid}.tmp`
  fs.writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`, 'utf8')
  fs.renameSync(tmp, p)
}

function ensureState() {
  let state = readState()
  if (!state || typeof state !== 'object') {
    state = {
      version: 1,
      enabled: [...DEFAULT_ENABLED],
      imported: [],
    }
    writeState(state)
    return state
  }
  if (!Array.isArray(state.enabled)) state.enabled = [...DEFAULT_ENABLED]
  if (!Array.isArray(state.imported)) state.imported = []
  // 旧 id 迁移：音源包不再使用 lemon. 前缀
  let dirty = false
  const remap = (id) => (id === 'lemon.online-sources' ? BUNDLED_ONLINE_SOURCES_ID : id)
  let nextEnabled = [...new Set(state.enabled.map(remap).filter(Boolean))]
  const nextImported = [...new Set(state.imported.map(remap).filter(Boolean))]
  // 在线音源不再随应用预置：未导入则从启用列表剔除
  const importedSet = new Set(nextImported)
  const filteredEnabled = nextEnabled.filter((id) => (
    id !== BUNDLED_ONLINE_SOURCES_ID || importedSet.has(id)
  ))
  if (filteredEnabled.length !== nextEnabled.length) {
    nextEnabled = filteredEnabled
    dirty = true
  }
  if (nextEnabled.join('\0') !== state.enabled.join('\0') || nextImported.join('\0') !== state.imported.join('\0')) {
    state.enabled = nextEnabled
    state.imported = nextImported
    dirty = true
  }
  if (dirty) writeState(state)
  return state
}

function listPresetDirs() {
  const root = getBundledPresetsRoot()
  if (!fs.existsSync(root)) return []
  return fs.readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => path.join(root, d.name))
}

function listInstalledDirs() {
  const root = getInstalledPluginsRoot()
  return fs.readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith('.'))
    .map((d) => path.join(root, d.name))
}

function resolvePluginDir(pluginId, state = ensureState()) {
  const id = String(pluginId || '').trim()
  const installed = path.join(getInstalledPluginsRoot(), id)
  if (fs.existsSync(path.join(installed, 'lemon-plugin.json'))) return { dir: installed, kind: 'installed' }
  for (const dir of listPresetDirs()) {
    try {
      const m = readPluginManifest(dir)
      if (m.id === id) return { dir, kind: 'preset' }
    } catch {}
  }
  return null
}

function catalogEntry(manifest, { kind, enabled, dir }) {
  const isSources = (manifest.contributes?.capabilities || []).some((c) => String(c).startsWith('online'))
  return {
    id: manifest.id,
    name: manifest.name,
    version: manifest.version,
    description: manifest.description,
    permissions: manifest.permissions,
    capabilities: manifest.contributes.capabilities,
    kind, // preset | installed
    enabled: Boolean(enabled),
    bundled: kind === 'preset',
    // 音源包：功能保留，但不以柠檬官方名义宣发
    lemonBranded: kind === 'preset' && !isSources && String(manifest.id).startsWith('lemon.'),
    sourcesPack: isSources,
    storeBadge: isSources ? '第三方功能包' : (kind === 'preset' ? '官方预置' : '已导入'),
    dir,
  }
}

export function listPluginCatalog() {
  const state = ensureState()
  const enabled = new Set(state.enabled)
  const byId = new Map()

  for (const dir of listPresetDirs()) {
    try {
      const m = readPluginManifest(dir)
      byId.set(m.id, catalogEntry(m, { kind: 'preset', enabled: enabled.has(m.id), dir }))
    } catch (e) {
      console.warn('[plugins] preset skip', dir, e?.message || e)
    }
  }
  for (const dir of listInstalledDirs()) {
    try {
      const m = readPluginManifest(dir)
      byId.set(m.id, catalogEntry(m, { kind: 'installed', enabled: enabled.has(m.id), dir }))
    } catch (e) {
      console.warn('[plugins] installed skip', dir, e?.message || e)
    }
  }

  return {
    pluginApiVersion: PLUGIN_API_VERSION,
    capabilities: listCapabilities(),
    plugins: [...byId.values()].sort((a, b) => {
      const rank = (p) => (p.bundled && !p.sourcesPack ? 0 : p.sourcesPack ? 1 : 2)
      const d = rank(a) - rank(b)
      if (d) return d
      return String(a.name).localeCompare(String(b.name), 'zh')
    }),
  }
}

export async function enablePlugin(pluginId) {
  const state = ensureState()
  const id = String(pluginId || '').trim()
  const hit = resolvePluginDir(id, state)
  if (!hit) {
    throw Object.assign(new Error('未找到该插件（预置或已安装）'), { code: 'PLUGIN_NOT_FOUND' })
  }
  await activatePluginDir(hit.dir, { source: hit.kind })
  if (!state.enabled.includes(id)) {
    state.enabled.push(id)
    writeState(state)
  }
  return listPluginCatalog()
}

export async function disablePlugin(pluginId) {
  const state = ensureState()
  const id = String(pluginId || '').trim()
  const hit = resolvePluginDir(id, state)
  if (hit) {
    await deactivatePluginModule(hit.dir, id)
  } else {
    unregisterPlugin(id)
  }
  state.enabled = state.enabled.filter((x) => x !== id)
  writeState(state)
  return listPluginCatalog()
}

function runCmd(bin, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { windowsHide: true })
    let err = ''
    let out = ''
    child.stderr?.on('data', (d) => { err += d.toString() })
    child.stdout?.on('data', (d) => { out += d.toString() })
    child.on('error', reject)
    child.on('close', (code) => {
      if (code === 0) resolve(out)
      else reject(new Error((err || out).trim() || `${bin} 退出码 ${code}`))
    })
  })
}

async function runUnzip(zipPath, destDir) {
  fs.mkdirSync(destDir, { recursive: true })
  // Windows 10+ / macOS / 多数 Linux 自带 tar，对 zip 比 Expand-Archive 稳
  try {
    await runCmd('tar', ['-xf', zipPath, '-C', destDir])
    return
  } catch (tarErr) {
    if (process.platform === 'win32') {
      try {
        await runCmd('powershell.exe', [
          '-NoProfile', '-NonInteractive', '-Command',
          `Expand-Archive -LiteralPath '${zipPath.replace(/'/g, "''")}' -DestinationPath '${destDir.replace(/'/g, "''")}' -Force`,
        ])
        return
      } catch (psErr) {
        throw Object.assign(
          new Error(`解压失败：${psErr?.message || tarErr?.message || '未知错误'}`),
          { code: 'UNZIP_FAILED' },
        )
      }
    }
    try {
      await runCmd('unzip', ['-o', zipPath, '-d', destDir])
    } catch (unzipErr) {
      throw Object.assign(
        new Error(`解压失败：${unzipErr?.message || tarErr?.message || '未知错误'}`),
        { code: 'UNZIP_FAILED' },
      )
    }
  }
}

function ensurePluginPackageJson(pluginDir) {
  const pkgPath = path.join(pluginDir, 'package.json')
  if (fs.existsSync(pkgPath)) return
  // 配置目录常在仓库外：无此文件时 Node 会把 index.js 当 CJS，activate 的 export 会直接炸
  fs.writeFileSync(pkgPath, `${JSON.stringify({ type: 'module', private: true }, null, 2)}\n`, 'utf8')
}

function findManifestRoot(dir, depth = 0) {
  if (depth > 3) return ''
  const direct = path.join(dir, 'lemon-plugin.json')
  if (fs.existsSync(direct)) return dir
  let entries = []
  try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return '' }
  for (const e of entries) {
    if (!e.isDirectory()) continue
    if (e.name.startsWith('.') || e.name === '__MACOSX') continue
    const hit = findManifestRoot(path.join(dir, e.name), depth + 1)
    if (hit) return hit
  }
  return ''
}

function copyDirSync(src, dest) {
  fs.mkdirSync(dest, { recursive: true })
  for (const name of fs.readdirSync(src)) {
    if (name === '.' || name === '..') continue
    const from = path.join(src, name)
    const to = path.join(dest, name)
    const st = fs.statSync(from)
    if (st.isDirectory()) copyDirSync(from, to)
    else fs.copyFileSync(from, to)
  }
}

function rmDirSafe(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true }) } catch {}
}

export async function importPluginZip(zipPath) {
  const staging = path.join(getInstalledPluginsRoot(), `.import-${process.pid}-${Date.now()}`)
  try {
    if (!zipPath || !fs.existsSync(zipPath)) {
      throw Object.assign(new Error('上传文件不存在或已失效'), { code: 'UPLOAD_MISSING' })
    }
    await runUnzip(zipPath, staging)
    const root = findManifestRoot(staging)
    if (!root) {
      throw Object.assign(
        new Error('压缩包内未找到 lemon-plugin.json（请打包目录内文件，或带一层插件文件夹均可）'),
        { code: 'MANIFEST_MISSING' },
      )
    }
    const manifest = readPluginManifest(root)
    const dest = getPluginInstallDir(manifest.id)
    rmDirSafe(dest)
    copyDirSync(root, dest)
    ensurePluginPackageJson(dest)
    const state = ensureState()
    if (!state.imported.includes(manifest.id)) state.imported.push(manifest.id)
    writeState(state)
    // 导入即启用
    await enablePlugin(manifest.id)
    return listPluginCatalog()
  } finally {
    rmDirSafe(staging)
  }
}

export async function uninstallPlugin(pluginId) {
  const state = ensureState()
  const id = String(pluginId || '').trim()
  const hit = resolvePluginDir(id, state)
  if (hit?.kind === 'preset') {
    throw Object.assign(new Error('预置插件不能卸载，可改为停用'), { code: 'PRESET_NO_UNINSTALL' })
  }
  if (hit) await deactivatePluginModule(hit.dir, id)
  else unregisterPlugin(id)
  const dir = path.join(getInstalledPluginsRoot(), id)
  rmDirSafe(dir)
  state.enabled = state.enabled.filter((x) => x !== id)
  state.imported = state.imported.filter((x) => x !== id)
  writeState(state)
  return listPluginCatalog()
}

/** 启动时按 state 启用插件；无 state 则写入默认三项 */
export async function bootPlugins() {
  if (bootPromise) return bootPromise
  bootPromise = (async () => {
    const state = ensureState()
    const errors = []
    for (const id of state.enabled) {
      try {
        await enablePlugin(id)
      } catch (e) {
        errors.push({ id, error: e?.message || String(e) })
        console.warn(`[plugins] 启用失败: ${id} —`, e?.message || e)
      }
    }
    return { ...snapshotRegistry(), errors }
  })()
  return bootPromise
}

export function getPluginBootstrap() {
  return {
    ...listPluginCatalog(),
    registry: snapshotRegistry(),
    flags: {
      hasPodcast: hasCapability('podcast'),
      hasRadio: hasCapability('radio'),
      hasOnlineSearch: hasCapability('onlineSearch'),
      hasDiscover: hasCapability('discover'),
      hasPlayUrl: hasCapability('playUrlResolve'),
      hasOnlineDownload: hasCapability('onlineDownload'),
      // 音源管理 UI 随音源包；歌词/封面/标签补全属核心（用已激活脚本，不依赖本 flag）
      hasSourceManage: hasCapability('sourceManage'),
      hasLyricCoverMeta: true,
      hasOnlineSubsonic: hasCapability('onlineSubsonic'),
      hasAnyOnline: ['onlineSearch', 'discover', 'playUrlResolve', 'onlineDownload', 'sourceManage', 'onlineSubsonic']
        .some((c) => hasCapability(c)),
    },
  }
}

export { hasCapability, listCapabilities, PLUGIN_API_VERSION }
