import fs from 'fs'
import path from 'path'
import { createRequire } from 'module'
import { fileURLToPath, pathToFileURL } from 'url'
import {
  PLUGIN_API_VERSION,
  registerCapabilities,
  unregisterPlugin,
} from './capabilityRegistry.js'
import { registerPluginHttp, rememberPluginDir } from './httpRegistry.js'
import { bindOnlineMedia, unbindOnlineMedia } from './onlineMediaRegistry.js'
import { registerPluginUi } from './uiRegistry.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const hostRequire = createRequire(path.join(__dirname, '../../package.json'))

/** 插件常装在 CONFIG_PATH（仓库外），裸 import 解析不到宿主 node_modules */
const HOST_LINK_PACKAGES = ['needle', 'express']

function resolveHostPackageDir(name) {
  try {
    const entry = hostRequire.resolve(name)
    let dir = path.dirname(entry)
    // needle 入口在 package 子路径时，上溯到含 package.json 的包根
    for (let i = 0; i < 6; i++) {
      if (fs.existsSync(path.join(dir, 'package.json'))) {
        try {
          const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'))
          if (pkg?.name === name) return dir
        } catch {}
      }
      const parent = path.dirname(dir)
      if (parent === dir) break
      dir = parent
    }
  } catch {}
  const fallback = path.resolve(__dirname, '../../node_modules', name)
  return fs.existsSync(fallback) ? fallback : ''
}

function ensureHostPackageLinks(pluginDir) {
  const nm = path.join(pluginDir, 'node_modules')
  for (const name of HOST_LINK_PACKAGES) {
    const src = resolveHostPackageDir(name)
    if (!src) continue
    const dest = path.join(nm, name)
    try {
      if (fs.existsSync(dest)) {
        const st = fs.lstatSync(dest)
        if (st.isSymbolicLink() || st.isDirectory()) continue
      }
      fs.mkdirSync(nm, { recursive: true })
      try {
        fs.symlinkSync(src, dest, process.platform === 'win32' ? 'junction' : 'dir')
      } catch {
        fs.cpSync(src, dest, { recursive: true })
      }
    } catch (e) {
      console.warn(`[plugins] 链接宿主依赖 ${name} 失败:`, e?.message || e)
    }
  }
}

function wrapPluginLoadError(err) {
  const msg = String(err?.message || err || '')
  const missing = msg.match(/Cannot find package '([^']+)'/i)?.[1]
    || msg.match(/Cannot find module ['"]([^'"]+)['"]/i)?.[1]
  if (err?.code === 'ERR_MODULE_NOT_FOUND' || /Cannot find (?:package|module)/i.test(msg)) {
    return Object.assign(
      new Error(
        missing
          ? `插件缺少依赖「${missing}」（安装目录在配置路径下无法解析到宿主包）。请更新柠檬音乐后重试导入。`
          : '插件依赖加载失败，请更新柠檬音乐后重试导入。',
      ),
      { code: 'PLUGIN_DEP_MISSING', cause: err },
    )
  }
  return err
}

/**
 * @returns {{ id: string, name: string, version: string, description: string, main: string, permissions: string[], contributes: { capabilities: string[] }, engines: object }}
 */
export function readPluginManifest(pluginDir) {
  const manifestPath = path.join(pluginDir, 'lemon-plugin.json')
  if (!fs.existsSync(manifestPath)) {
    throw Object.assign(new Error('缺少 lemon-plugin.json'), { code: 'MANIFEST_MISSING' })
  }
  let raw
  try {
    raw = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
  } catch {
    throw Object.assign(new Error('lemon-plugin.json 无法解析'), { code: 'MANIFEST_INVALID' })
  }
  const id = String(raw.id || '').trim()
  const name = String(raw.name || id || '').trim()
  const version = String(raw.version || '').trim()
  const main = String(raw.main || 'index.js').trim()
  const engines = raw.engines && typeof raw.engines === 'object' ? raw.engines : {}
  const lemonPlugin = Number(engines.lemonPlugin)
  if (!id) throw Object.assign(new Error('清单缺少 id'), { code: 'MANIFEST_INVALID' })
  if (lemonPlugin !== PLUGIN_API_VERSION) {
    throw Object.assign(
      new Error(`引擎版本不匹配：需要 lemonPlugin=${PLUGIN_API_VERSION}`),
      { code: 'PLUGIN_API_MISMATCH' },
    )
  }
  const contributes = raw.contributes && typeof raw.contributes === 'object' ? raw.contributes : {}
  const capabilities = Array.isArray(contributes.capabilities)
    ? contributes.capabilities.map((c) => String(c || '').trim()).filter(Boolean)
    : []
  if (!capabilities.length) {
    throw Object.assign(new Error('清单未声明 contributes.capabilities'), { code: 'MANIFEST_INVALID' })
  }
  return {
    id,
    name,
    version,
    description: String(raw.description || ''),
    main,
    permissions: Array.isArray(raw.permissions) ? raw.permissions.map(String) : [],
    contributes: { capabilities },
    engines: { lemonPlugin },
    origin: String(raw.origin || ''),
    marketing: raw.marketing && typeof raw.marketing === 'object' ? raw.marketing : {},
  }
}

/**
 * 加载并 activate 插件目录。
 * @param {string} pluginDir
 * @param {{ source?: 'preset'|'installed'|'import' }} [meta]
 */
export async function activatePluginDir(pluginDir, meta = {}) {
  const manifest = readPluginManifest(pluginDir)
  const entry = path.resolve(pluginDir, manifest.main)
  if (!fs.existsSync(entry)) {
    throw Object.assign(new Error(`入口不存在：${manifest.main}`), { code: 'ENTRY_MISSING' })
  }
  // 配置目录在仓库外时，保证 ESM 能加载 export activate，并挂上宿主依赖
  const pkgPath = path.join(pluginDir, 'package.json')
  if (!fs.existsSync(pkgPath)) {
    fs.writeFileSync(pkgPath, `${JSON.stringify({ type: 'module', private: true }, null, 2)}\n`, 'utf8')
  }
  ensureHostPackageLinks(pluginDir)

  unregisterPlugin(manifest.id)

  let mod
  try {
    mod = await import(`${pathToFileURL(entry).href}?t=${Date.now()}`)
  } catch (e) {
    throw wrapPluginLoadError(e)
  }
  const activate = mod.activate || mod.default?.activate || mod.default
  if (typeof activate !== 'function') {
    throw Object.assign(new Error('入口未导出 activate()'), { code: 'ACTIVATE_MISSING' })
  }

  const allowed = new Set(manifest.contributes.capabilities)
  const api = {
    pluginId: manifest.id,
    pluginApiVersion: PLUGIN_API_VERSION,
    permissions: new Set(manifest.permissions),
    log: {
      info: (...args) => console.log(`[plugin:${manifest.id}]`, ...args),
      warn: (...args) => console.warn(`[plugin:${manifest.id}]`, ...args),
      error: (...args) => console.error(`[plugin:${manifest.id}]`, ...args),
    },
    registerCapabilities(payload) {
      const caps = payload?.capabilities && typeof payload.capabilities === 'object'
        ? payload.capabilities
        : {}
      for (const key of Object.keys(caps)) {
        if (!allowed.has(key)) {
          throw Object.assign(
            new Error(`未在清单中声明能力：${key}`),
            { code: 'CAPABILITY_NOT_DECLARED' },
          )
        }
      }
      return registerCapabilities(manifest.id, {
        apiVersion: Number(payload?.apiVersion) || PLUGIN_API_VERSION,
        capabilities: caps,
      })
    },
    bindOnlineMedia(impl) {
      if (!allowed.has('playUrlResolve') && !allowed.has('onlineSearch') && !allowed.has('discover')) {
        throw Object.assign(new Error('当前插件无权绑定在线媒体实现'), { code: 'ONLINE_MEDIA_FORBIDDEN' })
      }
      bindOnlineMedia(impl)
    },
    unbindOnlineMedia() {
      unbindOnlineMedia()
    },
    registerHttpRouter(router) {
      if (!api.permissions.has('routes')) {
        throw Object.assign(new Error('缺少 routes 权限'), { code: 'PERMISSION_DENIED' })
      }
      registerPluginHttp(manifest.id, router, pluginDir)
    },
    registerUi(contribution) {
      if (!api.permissions.has('ui.routes')) {
        throw Object.assign(new Error('缺少 ui.routes 权限'), { code: 'PERMISSION_DENIED' })
      }
      rememberPluginDir(manifest.id, pluginDir)
      registerPluginUi(manifest.id, contribution || {})
    },
  }

  rememberPluginDir(manifest.id, pluginDir)
  await activate(api)
  return { ...manifest, source: meta.source || 'installed', dir: pluginDir }
}

export async function deactivatePluginModule(pluginDir, pluginId) {
  let hadOnlineMedia = false
  try {
    const manifest = readPluginManifest(pluginDir)
    const caps = manifest.contributes?.capabilities || []
    hadOnlineMedia = caps.some((c) => (
      c === 'onlineSearch' || c === 'discover' || c === 'playUrlResolve'
      || c === 'onlineDownload' || c === 'onlineSubsonic' || c === 'sourceManage'
    ))
    const entry = path.resolve(pluginDir, manifest.main)
    if (fs.existsSync(entry)) {
      const mod = await import(`${pathToFileURL(entry).href}?t=${Date.now()}`)
      const deactivate = mod.deactivate || mod.default?.deactivate
      if (typeof deactivate === 'function') {
        await deactivate({ unbindOnlineMedia })
      }
    }
  } catch {}
  if (hadOnlineMedia) {
    try { unbindOnlineMedia() } catch {}
  }
  unregisterPlugin(pluginId)
}
