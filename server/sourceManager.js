/**
 * 音源脚本信任模型：
 * Node `vm` 因注入宿主函数存在 `.constructor` 链路，并非防恶意脚本逃逸的安全隔离沙箱。
 * 真正的安全边界是「仅管理员可导入/更新/从备份恢复 + 显式信任确认」；
 * 独立 realm 内建与只读最小 `process` 壳仅用于减少常规脚本意外污染宿主原型链，
 * 沙箱内 fetch / lx.request / cerumusic.request / axios 统一走公网 SSRF 与 Pinned DNS 校验，
 * 以降低常规音源网络出口误触内网风险（不能阻止恶意管理员脚本逃逸）。
 */
import vm from 'vm'
import { getDB } from './db.js'
import {
  assertPublicHttpUrl,
  createPinnedFetch,
  safeNeedleRequest,
  SafeHttpUrlError,
} from './utils/safeHttpUrl.js'
import { abortTrackedSourceRequests, runWithSourceAborts, trackSourceAbort } from './utils/sourceRequestScope.js'
import { parseScriptMeta } from './utils/parseScriptMeta.js'
import {
  createLxUtils,
  createSandboxRequire,
  createLxDocumentShim,
  createLxNavigatorShim,
  createLxBrowserShims,
  looksLikeLxSourceScript,
  mimicNative,
  installNativeToStringMask,
  installCleanErrorStack,
} from './utils/lxSourceRuntime.js'
import {
  createCerumusicApi,
  isCeruNativePlugin,
  normalizeCeruSources,
  createCeruHandler,
} from './utils/ceruSourceRuntime.js'
import {
  unwrapMusicFreePlugin,
  isMusicFreePlugin,
  normalizeMusicFreeSources,
  createMusicFreeHandler,
  createPluginEnv,
  createMusicFreeUserVarHelpers,
  createMusicFreeModules,
  mapMusicFreeSearchResult,
  mapMusicFreeSearchItem,
} from './utils/musicFreeRuntime.js'
import { formatUserError } from './utils/userError.js'
import { assertMusicUrl } from './utils/sourceResult.js'
import { getSourceHealth, getSourceShortCooldown } from './utils/sourceHealth.js'
import {
  getProbeCell,
  getProbeConfig,
  getProbeScore,
  recordProbeOutcome,
  FAIL_STREAK_DISABLE,
} from './utils/sourceProbeStore.js'
import { applyPreviewAutoClose, isSourcePlatformEnabled } from './utils/enabledPlatforms.js'
import { listUserIdsUsingSource } from './utils/activeSources.js'
import { isValidPlatformKey } from './utils/platformCatalog.js'

/** @type {Map<string, { id: string, handler: Function|null, sources: object, pendingRequests: Map }>} */
const activeSources = new Map()

/** 加载/初始化期间吞掉脚本后台任务（如 checkUpdate）的未处理 Promise，避免拖垮主进程 */
let sourceRejectionGuard = 0
function onSourceSandboxRejection(reason) {
  if (sourceRejectionGuard <= 0) return
  const msg = String(reason?.message || reason || '')
  if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|ECONNRESET|network|aborted|socket/i.test(msg)) return
  // 其它未捕获仍打印，但不让进程退出
  console.warn('[音源沙箱] 未处理的 Promise:', msg.slice(0, 300))
}
function beginSourceRejectionGuard() {
  if (sourceRejectionGuard === 0) {
    process.on('unhandledRejection', onSourceSandboxRejection)
  }
  sourceRejectionGuard += 1
}
function endSourceRejectionGuard() {
  sourceRejectionGuard = Math.max(0, sourceRejectionGuard - 1)
  if (sourceRejectionGuard === 0) {
    process.off('unhandledRejection', onSourceSandboxRejection)
  }
}

/** 脚本 send('updateAlert') 时记录，供设置页「检查更新」展示 */
/** @type {Map<string, { log?: string, updateUrl?: string, at: number }>} */
const sourceUpdateAlerts = new Map()

export function getSourceUpdateAlert(id) {
  return sourceUpdateAlerts.get(id) || null
}

export function clearSourceUpdateAlert(id) {
  if (id) sourceUpdateAlerts.delete(id)
}

export function listSourceUpdateAlerts() {
  return [...sourceUpdateAlerts.entries()].map(([id, info]) => ({ id, ...info }))
}

const SUPPORTED_ACTIONS = ['musicUrl', 'lyric', 'pic']
const SUPPORTED_QUALITYS = ['128k', '320k', 'flac', 'flac24bit', 'hires', 'atmos', 'atmos_plus', 'master']

function clearSandboxTimers(entry) {
  if (!entry) return
  for (const t of entry.timers || []) {
    try { clearTimeout(t) } catch {}
  }
  for (const t of entry.intervals || []) {
    try { clearInterval(t) } catch {}
  }
  if (entry.timers) entry.timers.clear()
  if (entry.intervals) entry.intervals.clear()
}

/** 加载音源脚本并加入激活列表（不卸载其他已激活音源） */
export async function loadSource(id, script, { assertUrlFn } = {}) {
  const effectiveAssertUrlFn = typeof assertUrlFn === 'function' ? assertUrlFn : assertPublicHttpUrl
  // 同 id 先卸再装，避免重复沙箱
  unloadSource(id)
  // 让出事件循环，避免激活时同步卡住其它 API
  await new Promise((r) => setImmediate(r))

  beginSourceRejectionGuard()
  return new Promise((resolve, reject) => {
    const pendingRequests = new Map()
    const timers = new Set()
    const intervals = new Set()
    let sources = {}
    let requestHandler = null
    let settled = false
    let entry = null
    // 成功初始化后再留一会，吞掉 checkUpdate 等后台请求失败
    let guardReleaseTimer = null

    const preferLxHostEarly = looksLikeLxSourceScript(script)
    const initTimeoutMs = preferLxHostEarly ? 35000 : 20000
    const timeout = setTimeout(() => {
      clearSandboxTimers({ timers, intervals })
      if (entry) {
        activeSources.delete(id)
        entry = null
      }
      finish(new Error(
        preferLxHostEarly
          ? `落雪音源初始化超时(${Math.round(initTimeoutMs / 1000)}s)。若提示需落雪环境，请更新柠檬后重试；仍失败可换 ikun / Huibq 等非混淆源。`
          : `音源初始化超时(${Math.round(initTimeoutMs / 1000)}s)`,
      ))
    }, initTimeoutMs)

    const meta = parseScriptMeta(script)
    const releaseGuardSoon = (delayMs = 0) => {
      if (guardReleaseTimer) clearTimeout(guardReleaseTimer)
      guardReleaseTimer = setTimeout(() => {
        guardReleaseTimer = null
        endSourceRejectionGuard()
      }, delayMs)
      guardReleaseTimer.unref?.()
    }
    const finish = (err, result) => {
      if (settled) return
      settled = true
      clearTimeout(timeout)
      if (err) {
        clearSandboxTimers(entry || { timers, intervals })
        if (entry) {
          activeSources.delete(id)
          entry = null
        }
        releaseGuardSoon(0)
        reject(err)
      } else {
        releaseGuardSoon(8000)
        resolve(result)
      }
    }

    const trackedSetTimeout = mimicNative(function setTimeout(fn, ms, ...args) {
      const handle = globalThis.setTimeout((...a) => {
        timers.delete(handle)
        try { fn(...a) } catch {}
      }, ms, ...args)
      timers.add(handle)
      return handle
    }, 'setTimeout')
    const trackedClearTimeout = mimicNative(function clearTimeout(handle) {
      timers.delete(handle)
      return globalThis.clearTimeout(handle)
    }, 'clearTimeout')
    const trackedSetInterval = mimicNative(function setInterval(fn, ms, ...args) {
      const handle = globalThis.setInterval(fn, ms, ...args)
      intervals.add(handle)
      return handle
    }, 'setInterval')
    const trackedClearInterval = mimicNative(function clearInterval(handle) {
      intervals.delete(handle)
      return globalThis.clearInterval(handle)
    }, 'clearInterval')

    const silentConsole = {
      log: mimicNative(() => {}, 'log'),
      warn: mimicNative(() => {}, 'warn'),
      error: mimicNative(() => {}, 'error'),
      info: mimicNative(() => {}, 'info'),
      debug: mimicNative(() => {}, 'debug'),
      group: mimicNative(() => {}, 'group'),
      groupEnd: mimicNative(() => {}, 'groupEnd'),
      groupCollapsed: mimicNative(() => {}, 'groupCollapsed'),
      table: mimicNative(() => {}, 'table'),
      time: mimicNative(() => {}, 'time'),
      timeEnd: mimicNative(() => {}, 'timeEnd'),
      clear: mimicNative(() => {}, 'clear'),
      dir: mimicNative(() => {}, 'dir'),
      count: mimicNative(() => {}, 'count'),
      assert: mimicNative(() => {}, 'assert'),
      trace: mimicNative(() => {}, 'trace'),
    }

    const lxApi = {
      version: '2.0.0',
      env: 'desktop',
      EVENT_NAMES: { request: 'request', inited: 'inited', updateAlert: 'updateAlert' },
      currentScriptInfo: {
        name: meta.name || '',
        description: meta.description || '',
        version: meta.version || '',
        author: meta.author || '',
        homepage: meta.homepage || '',
        rawScript: script,
      },
      // send/on 必须返回 Promise，与落雪桌面 preload 一致
      send(event, data) {
        return new Promise((resolve, reject) => {
          try {
            if (event === 'inited') {
              if (data?.sources) {
                sources = validateSources(data.sources)
              }
              entry = {
                id,
                handler: requestHandler,
                sources,
                pendingRequests,
                timers,
                intervals,
              }
              activeSources.set(id, entry)
              finish(null, sources)
              resolve()
              return
            }
            if (event === 'updateAlert') {
              const payload = data && typeof data === 'object' ? data : {}
              sourceUpdateAlerts.set(id, {
                log: String(payload.log || payload.message || payload.msg || '').trim(),
                updateUrl: String(payload.updateUrl || payload.url || payload.homepage || '').trim(),
                at: Date.now(),
              })
              resolve()
              return
            }
            reject(new Error('The event is not supported: ' + event))
          } catch (e) {
            reject(e instanceof Error ? e : new Error(String(e)))
          }
        })
      },
      on(event, handler) {
        if (event === 'request') {
          requestHandler = handler
          if (entry) entry.handler = handler
          else if (activeSources.has(id)) activeSources.get(id).handler = handler
          return Promise.resolve()
        }
        return Promise.reject(new Error('The event is not supported: ' + event))
      },
      request(url, options = {}, callback) {
        return lxRequest(url, options, callback, { assertUrlFn: effectiveAssertUrlFn })
      },
      utils: createLxUtils(),
    }

    const moduleExports = {}
    const pluginModules = createMusicFreeModules({ pluginId: id, assertUrlFn: effectiveAssertUrlFn })
    const pluginEnv = createPluginEnv()
    const userVarHelpers = createMusicFreeUserVarHelpers(pluginEnv)
    const lxDocument = createLxDocumentShim(script)
    const lxNavigator = createLxNavigatorShim()
    const lxBrowser = createLxBrowserShims()
    const preferLxHost = preferLxHostEarly
    // 落雪桌面自定义源跑在隔离渲染进程：无 process/require/module/Buffer 全局
    // 暴露这些 Node 痕迹会被 ikun 等混淆源指纹，服务端仍 200 但返回假链
    const nativeAtob = typeof globalThis.atob === 'function'
      ? globalThis.atob.bind(globalThis)
      : (s) => Buffer.from(String(s), 'base64').toString('binary')
    const nativeBtoa = typeof globalThis.btoa === 'function'
      ? globalThis.btoa.bind(globalThis)
      : (s) => Buffer.from(String(s), 'binary').toString('base64')

    /** 沙箱 fetch：逐跳公网 SSRF 校验 + Pinned DNS 绑定（降低常规脚本网络出口误触内网风险，非防逃逸沙箱） */
    const sandboxFetch = createPinnedFetch({
      maxRedirects: 5,
      timeoutMs: 30000,
      assertUrlFn: effectiveAssertUrlFn,
      onTrackAbort: trackSourceAbort,
    })

    const readonlyProcess = Object.freeze({
      env: Object.freeze({}),
      version: 'v22.0.0',
      versions: Object.freeze({ node: '22.0.0', electron: '28.0.0' }),
      platform: 'win32',
      nextTick: (fn, ...args) => process.nextTick(fn, ...args),
      browser: true,
      type: 'renderer',
    })

    // 两种宿主均使用 vm.createContext 生成独立 realm 内建（Object/Array/Function/Promise 等），
    // 不直接注入宿主原生构造器，以减少常规脚本意外污染宿主原型链（注：vm 非防恶意脚本逃逸的安全沙箱）。
    const sandbox = preferLxHost
      ? {
          lx: lxApi,
          ...lxBrowser,
          console: silentConsole,
          setTimeout: trackedSetTimeout,
          clearTimeout: trackedClearTimeout,
          setInterval: trackedSetInterval,
          clearInterval: trackedClearInterval,
          queueMicrotask,
          URL,
          URLSearchParams,
          fetch: sandboxFetch || fetch,
          Headers,
          AbortController,
          Request,
          Response,
          TextEncoder,
          TextDecoder,
          atob: nativeAtob,
          btoa: nativeBtoa,
          crypto: globalThis.crypto,
          document: lxDocument,
          navigator: lxNavigator,
          location: lxDocument.location,
        }
      : {
          lx: lxApi,
          ...lxBrowser,
          console: silentConsole,
          setTimeout: trackedSetTimeout,
          clearTimeout: trackedClearTimeout,
          setInterval: trackedSetInterval,
          clearInterval: trackedClearInterval,
          queueMicrotask,
          URL,
          URLSearchParams,
          fetch: sandboxFetch || fetch,
          Headers,
          AbortController,
          Request,
          Response,
          TextEncoder,
          TextDecoder,
          atob: nativeAtob,
          btoa: nativeBtoa,
          crypto: globalThis.crypto,
          document: lxDocument,
          navigator: lxNavigator,
          location: lxDocument.location,
          // MusicFree / 澜音：仅保留最小必要 Node/插件兼容面（不暴露 fs/child_process/真实 env）
          cerumusic: createCerumusicApi(),
          Buffer,
          getToneId: userVarHelpers.getToneId,
          require: createSandboxRequire(pluginModules),
          env: pluginEnv,
          axios: pluginModules.axios,
          module: { exports: moduleExports },
          exports: moduleExports,
          process: readonlyProcess,
        }

    vm.createContext(sandbox)
    if (!preferLxHost) sandbox.global = sandbox
    sandbox.globalThis = sandbox
    sandbox.window = sandbox
    sandbox.self = sandbox
    sandbox.window.document = lxDocument
    sandbox.window.navigator = lxNavigator
    sandbox.window.location = lxDocument.location

    if (preferLxHost) {
      // createContext 后外层读不到 realm 内建，须从沙箱内取出再伪装
      const realmFunction = vm.runInContext('Function', sandbox)
      const realmError = vm.runInContext('Error', sandbox)
      installNativeToStringMask(realmFunction)
      installCleanErrorStack(realmError)
      for (const fn of [
        trackedSetTimeout, trackedClearTimeout, trackedSetInterval, trackedClearInterval,
        silentConsole.log, silentConsole.warn, sandbox.requestAnimationFrame, sandbox.cancelAnimationFrame,
        sandbox.matchMedia, lxDocument.getElementsByTagName,
      ]) {
        if (typeof fn === 'function') mimicNative(fn, fn.name)
      }
    }

    // 放到下一个 tick，避免 Promise 构造器内同步跑脚本堵死整站
    setImmediate(() => {
      if (settled) return
      try {
        // document / navigator 已在沙箱注入；不再 prepend 垫片，避免 redefine 冲突
        // filename 避免栈里出现 evalmachine，部分混淆源会据此判断非落雪环境
        vm.runInContext(script, sandbox, {
          timeout: preferLxHost ? 30000 : 15000,
          displayErrors: true,
          filename: preferLxHost ? 'file:///lx-music-desktop/user-api.js' : `lemon-source:${id}.js`,
        })
        // 澜音原生 / MusicFree·Baka 插件：不调用 lx.send('inited')
        if (!settled) {
          const exported = sandbox.module?.exports
          if (isCeruNativePlugin(exported)) {
            sources = validateSources(normalizeCeruSources(exported))
            if (!Object.keys(sources).length) {
              finish(new Error('澜音音源未声明任何有效平台'))
              return
            }
            requestHandler = createCeruHandler(exported)
            entry = {
              id, handler: requestHandler, sources, pendingRequests, runtime: 'ceru', timers, intervals,
            }
            activeSources.set(id, entry)
            finish(null, sources)
            return
          }
          const plugin = unwrapMusicFreePlugin(exported)
          if (isMusicFreePlugin(plugin)) {
            sources = validateSources(normalizeMusicFreeSources(plugin))
            if (!Object.keys(sources).length) {
              finish(new Error('插件未声明有效平台'))
              return
            }
            requestHandler = createMusicFreeHandler(plugin)
            entry = {
              id,
              handler: requestHandler,
              sources,
              pendingRequests,
              runtime: 'musicfree',
              plugin,
              timers,
              intervals,
            }
            activeSources.set(id, entry)
            finish(null, sources)
            return
          }
          // 落雪脚本：先登记占位，便于超时/重复加载时能清掉沙箱定时器
          entry = {
            id, handler: requestHandler, sources, pendingRequests, runtime: 'lx', timers, intervals, loading: true,
          }
          activeSources.set(id, entry)
        }
      } catch (e) {
        const msg = String(e?.message || e || '')
        if (/不支持|客户端|落雪环境|请前往|请下载/i.test(msg)) {
          finish(new Error(`落雪音源拒绝当前宿主环境: ${msg}`))
          return
        }
        finish(new Error(`音源脚本执行失败: ${msg}`))
      }
    })
  })
}

function lxRequestTimeoutMs(options = {}) {
  const raw = Number(options.timeout)
  if (Number.isFinite(raw) && raw > 0) return Math.min(raw, 60000)
  return 20000
}

function lxRequest(url, options = {}, callback, { assertUrlFn = assertPublicHttpUrl } = {}) {
  let aborted = false
  const ctrl = new AbortController()
  const abort = () => {
    aborted = true
    try { ctrl.abort() } catch {}
  }
  trackSourceAbort(abort)

  ;(async () => {
    const method = (options.method || 'get').toLowerCase()
    const timeoutMs = lxRequestTimeoutMs(options)
    // 对齐落雪桌面 preload 的 needle 选项与回调形态，逐跳公网校验 + Pinned DNS + 跨源剥离认证头（最多 5 跳）
    const opts = {
      headers: options.headers,
      response_timeout: timeoutMs,
    }

    let body = null
    if (options.body) {
      body = options.body
    } else if (options.form) {
      body = options.form
      opts.json = false
    } else if (options.formData) {
      body = options.formData
      opts.json = false
    }

    try {
      const resp = await safeNeedleRequest(method, url, body, opts, {
        maxRedirects: 5,
        assertUrlFn,
        signal: ctrl.signal,
      })
      if (aborted || typeof callback !== 'function') return
      // 与落雪一致：先 raw 文本，再尝试 JSON
      const rawBuf = Buffer.isBuffer(resp?.raw)
        ? resp.raw
        : Buffer.from(typeof resp?.body === 'string' ? resp.body : JSON.stringify(resp?.body ?? ''))
      let parsedBody = rawBuf.toString()
      try {
        parsedBody = JSON.parse(parsedBody)
      } catch {}
      callback(null, {
        statusCode: resp.statusCode,
        statusMessage: resp.statusMessage,
        headers: resp.headers,
        bytes: resp.bytes,
        raw: rawBuf,
        body: parsedBody,
      }, parsedBody)
    } catch (e) {
      if (aborted || typeof callback !== 'function') return
      if (e instanceof SafeHttpUrlError) {
        callback(new Error(`音源脚本禁止访问该地址：${e.message}`), null, null)
        return
      }
      callback(e instanceof Error ? e : new Error(String(e)), null, null)
    }
  })()

  return abort
}

/** 卸载指定音源；不传 id 则卸载全部 */
export function unloadSource(id) {
  if (id) {
    const entry = activeSources.get(id)
    if (entry) {
      clearSandboxTimers(entry)
      entry.pendingRequests.clear()
      activeSources.delete(id)
    }
    return
  }
  for (const entry of activeSources.values()) {
    clearSandboxTimers(entry)
    entry.pendingRequests.clear()
  }
  activeSources.clear()
}

/** 兼容旧调用：返回最近激活的一个，或仅有一个时的那一个 */
export function getActiveSource() {
  if (!activeSources.size) return null
  const list = [...activeSources.values()]
  return list[list.length - 1] || null
}

export function getActiveSources() {
  return [...activeSources.values()]
}

export function getActiveSourceIds() {
  return [...activeSources.keys()]
}

export function hasActiveSource(allowedSourceIds = null) {
  if (Array.isArray(allowedSourceIds)) {
    if (!allowedSourceIds.length) return false
    const allow = new Set(allowedSourceIds.map(String))
    return [...activeSources.values()].some((s) => s?.handler && allow.has(s.id))
  }
  return [...activeSources.values()].some(s => s?.handler)
}

/** 合并已激活脚本声明的平台能力；可按用户允许的音源 ID 过滤 */
export function getMergedSources(allowedSourceIds = null) {
  const allow = Array.isArray(allowedSourceIds)
    ? new Set(allowedSourceIds.map(String))
    : null
  const merged = {}
  for (const entry of activeSources.values()) {
    if (allow && !allow.has(entry.id)) continue
    for (const [key, info] of Object.entries(entry.sources || {})) {
      if (!merged[key]) {
        merged[key] = {
          name: info.name || key,
          type: info.type || 'music',
          actions: [...(info.actions || [])],
          qualitys: [...(info.qualitys || [])],
          searchable: info.searchable === true,
        }
        continue
      }
      const cur = merged[key]
      for (const a of info.actions || []) {
        if (!cur.actions.includes(a)) cur.actions.push(a)
      }
      for (const q of info.qualitys || []) {
        if (!cur.qualitys.includes(q)) cur.qualitys.push(q)
      }
      if (info.searchable) cur.searchable = true
    }
  }
  return merged
}

export function hasPluginSource(sourceKey, allowedSourceIds = null) {
  return Boolean(findPluginEntry(sourceKey, allowedSourceIds))
}

/** lx 脚本用 qs，MusicFree 分片用 mf* + 平台名「汽水」——按名称回退匹配 */
const PLUGIN_PLATFORM_ALIAS = {
  qs: /汽水|qishui|douyin|抖音音乐/i,
  bili: /bilibili|哔哩|^b站$|b站/i,
  ytb: /youtube|ytb/i,
  xm: /喜马拉雅|ximalaya/i,
}

function findPluginEntry(sourceKey, allowedSourceIds = null) {
  const allow = Array.isArray(allowedSourceIds)
    ? new Set(allowedSourceIds.map(String))
    : null
  const list = [...activeSources.values()].reverse()
  const exact = list.find((entry) => {
    if (entry?.runtime !== 'musicfree' || !entry.plugin) return false
    if (allow && !allow.has(entry.id)) return false
    return Boolean(entry.sources?.[sourceKey])
  })
  if (exact) return exact

  const alias = PLUGIN_PLATFORM_ALIAS[String(sourceKey || '').trim()]
  if (!alias) return null
  return list.find((entry) => {
    if (entry?.runtime !== 'musicfree' || !entry.plugin) return false
    if (allow && !allow.has(entry.id)) return false
    if (typeof entry.plugin.search !== 'function') return false
    const names = [
      entry.plugin.platform,
      ...Object.values(entry.sources || {}).map((s) => s?.name),
    ].filter(Boolean)
    return names.some((n) => alias.test(String(n)))
  }) || null
}

function rethrowPluginSearchError(err) {
  const raw = String(err?.message || err || '').trim()
  if (!raw) throw err
  // 插件自身抛出的密钥提示，收成统一短文案后再抛给前端 toast
  if (/过期|expired/i.test(raw)) {
    const e = new Error('密钥已过期')
    e.cause = err
    throw e
  }
  if (/未填写|未配置|未提供|缺少|请.*填写|用户变量|API\s*Key|api.?key|没有.*密钥/i.test(raw)
    && !/无效|非法|过期/.test(raw)) {
    const e = new Error('API无密钥')
    e.cause = err
    throw e
  }
  throw err
}

/** MusicFree / BakaMusic 插件搜索（type: music | album | sheet） */
export async function searchPluginMedia(sourceKey, keyword, page = 1, limit = 30, type = 'music', allowedSourceIds = null) {
  const entry = findPluginEntry(sourceKey, allowedSourceIds)
  if (!entry) {
    const key = String(sourceKey || '').trim()
    if (PLUGIN_PLATFORM_ALIAS[key]) {
      const tip = key === 'qs'
        ? '汽水需另激活 MusicFree「汽水」插件才能搜索（如「卍-汽水」）；星海源仅提供播放取链'
        : `「${key}」需另激活对应 MusicFree 插件才能搜索；当前音源仅提供播放取链`
      throw new Error(tip)
    }
    throw new Error('没有可用的插件音源')
  }
  if (typeof entry.plugin.search !== 'function') throw new Error('该插件不支持搜索')
  // 别名命中时（请求 qs、插件实际 key 为 mf*）：结果挂到插件自己的平台 key，便于取链
  const pluginKeys = Object.keys(entry.sources || {}).filter(Boolean)
  const resultSourceKey = entry.sources?.[sourceKey]
    ? sourceKey
    : (pluginKeys[0] || sourceKey)
  const platformName = entry.sources?.[resultSourceKey]?.name
    || entry.sources?.[sourceKey]?.name
    || entry.plugin.platform
    || sourceKey
  const pageNum = Number(page) || 1
  const kw = String(keyword || '')
  let result
  try {
    result = await entry.plugin.search(kw, pageNum, type)
  } catch (e) {
    rethrowPluginSearchError(e)
  }
  if (type === 'music') {
    let empty = !Array.isArray(result?.data) || !result.data.length
    if (empty) {
      try {
        const alt = await entry.plugin.search(kw, pageNum, 'song')
        if (Array.isArray(alt?.data) && alt.data.length) {
          result = alt
          empty = false
        }
      } catch (e) {
        // 主 type 已空：若备用 type 是明确的密钥错误，应抛出而不是吞掉
        const raw = String(e?.message || '')
        if (/密钥|API\s*Key|api.?key|过期|未填写|未配置/i.test(raw)) rethrowPluginSearchError(e)
      }
    }
    // 喜马拉雅等听书插件：search(music) 固定空，仅支持 album → 回退搜专辑，前端按「书」卡片打开章节
    if (empty) {
      try {
        const albums = await entry.plugin.search(kw, pageNum, 'album')
        if (Array.isArray(albums?.data) && albums.data.length) {
          result = {
            ...albums,
            data: albums.data.map((item) => {
              const id = String(item?.id || item?.albumId || '')
              return {
                ...item,
                id,
                albumId: String(item?.albumId || id),
                extra: {
                  ...(item?.extra || {}),
                  isAudio: false,
                  bookContainer: true,
                },
              }
            }),
          }
          empty = false
        }
      } catch (e) {
        const raw = String(e?.message || '')
        if (/密钥|API\s*Key|api.?key|过期|未填写|未配置/i.test(raw)) rethrowPluginSearchError(e)
      }
    }
    return mapMusicFreeSearchResult(result, resultSourceKey, platformName, limit, pageNum)
  }
  const list = Array.isArray(result?.data) ? result.data : []
  const mapped = list.map((item) => {
    const base = {
      id: String(item.id || ''),
      name: item.title || item.name || '',
      artist: item.artist || item.singer || '',
      img: item.artwork || item.cover || item.picUrl || item.avatar || '',
      source: sourceKey,
      count: item.worksNum || item.musicList?.length || 0,
      mfItem: item,
    }
    if (type === 'artist') {
      return {
        ...base,
        songCount: Number(item.worksNum || item.musicNum || item.songCount || 0) || 0,
        albumCount: Number(item.albumNum || item.albumCount || 0) || 0,
      }
    }
    return base
  }).filter((x) => x.id)
  const isEnd = result?.isEnd !== false
  const pageSize = Math.max(1, Number(limit) || 30)
  const shortOrEmpty = mapped.length < pageSize
  const allPage = (isEnd || shortOrEmpty)
    ? Math.max(1, mapped.length ? pageNum : pageNum - 1)
    : pageNum + 1
  return {
    list: mapped,
    allPage,
    total: isEnd || shortOrEmpty
      ? Math.max(0, (pageNum - 1) * pageSize + mapped.length)
      : pageNum * pageSize + 1,
  }
}

export async function fetchPluginAlbum(sourceKey, albumId, allowedSourceIds = null) {
  const entry = findPluginEntry(sourceKey, allowedSourceIds)
  if (!entry) throw new Error('没有可用的插件音源')
  if (typeof entry.plugin.getAlbumInfo !== 'function') throw new Error('该插件不支持专辑详情')
  const platformName = entry.sources?.[sourceKey]?.name || entry.plugin.platform || sourceKey
  const result = await entry.plugin.getAlbumInfo({ id: String(albumId), platform: platformName }, 1)
  const infoSrc = result?.albumItem || {}
  const musicList = Array.isArray(result?.musicList) ? result.musicList : []
  return {
    info: {
      name: infoSrc.title || infoSrc.name || '',
      img: infoSrc.artwork || infoSrc.img || '',
      author: infoSrc.artist || infoSrc.author || '',
      desc: infoSrc.description || '',
    },
    list: musicList.map((item) => mapMusicFreeSearchItem(item, sourceKey, platformName)).filter(Boolean),
  }
}

export async function fetchPluginSheet(sourceKey, input, allowedSourceIds = null) {
  const entry = findPluginEntry(sourceKey, allowedSourceIds)
  if (!entry) throw new Error('没有可用的插件音源')
  const platformName = entry.sources?.[sourceKey]?.name || entry.plugin.platform || sourceKey
  const raw = String(input || '').trim()
  let musicList = []
  let infoSrc = { id: raw, platform: platformName }

  if (/^https?:\/\//i.test(raw) && typeof entry.plugin.importMusicSheet === 'function') {
    const imported = await entry.plugin.importMusicSheet(raw)
    if (Array.isArray(imported)) musicList = imported
    else if (imported && typeof imported === 'object') {
      infoSrc = imported
      musicList = Array.isArray(imported.musicList) ? imported.musicList : []
    }
  } else if (typeof entry.plugin.getMusicSheetInfo === 'function') {
    const result = await entry.plugin.getMusicSheetInfo({ id: raw, platform: platformName }, 1)
    infoSrc = result?.sheetItem || infoSrc
    musicList = Array.isArray(result?.musicList) ? result.musicList : []
  } else {
    throw new Error('该插件不支持歌单详情')
  }

  const list = musicList.map((item) => mapMusicFreeSearchItem(item, sourceKey, platformName)).filter(Boolean)
  return {
    info: {
      name: infoSrc.title || infoSrc.name || '',
      img: infoSrc.artwork || infoSrc.coverImg || infoSrc.img || '',
      author: infoSrc.artist || infoSrc.author || '',
      desc: infoSrc.description || '',
    },
    list,
    total: list.length,
    hasMore: false,
  }
}

function candidatesFor(source, action, allowedSourceIds = null, userId = null) {
  const list = [...activeSources.values()]
  // 最近激活优先
  list.reverse()
  const allow = Array.isArray(allowedSourceIds)
    ? new Set(allowedSourceIds.map(String))
    : null
  return list.filter((entry) => {
    if (!entry?.handler) return false
    if (allow && !allow.has(entry.id)) return false
    if (userId && !isSourcePlatformEnabled(userId, entry.id, source)) return false
    const info = entry.sources?.[source]
    if (!info) return false
    if (action && Array.isArray(info.actions) && info.actions.length && !info.actions.includes(action)) {
      return false
    }
    return true
  })
}

/** 出站音源并发：过高时挂起队列会拖死整站 API（暂停/切歌也排队） */
const MAX_SOURCE_CONCURRENCY = 3
let sourceActiveRequests = 0
const sourceWaitQueue = []

/** 单次 handler 超时（秒）：旧 30s 在失败串联时极易把 Node 拖死 */
const HANDLER_TIMEOUT_MS = {
  musicUrl: 12_000,
  lyric: 8_000,
  pic: 8_000,
}
const DEFAULT_HANDLER_TIMEOUT_MS = 10_000

/** 整次 requestSource（含多源回退）总预算，超时后立刻放弃后续候选 */
const REQUEST_BUDGET_MS = {
  musicUrl: 18_000,
  lyric: 10_000,
  pic: 10_000,
}

/** 超时熔断：连续超时后短时跳过该源+动作+平台，避免反复硬等 */
const TIMEOUT_BREAKER_THRESHOLD = 2
const TIMEOUT_BREAKER_TTL_MS = 5 * 60 * 1000
const MAX_TIMEOUT_BREAKER_ENTRIES = 400
/** @type {Map<string, { fails: number, openUntil: number, updatedAt: number }>} */
const timeoutBreakerMap = new Map()

/**
 * 自动回退最多试几个健康源。多源串联会把整次播放拖成「不合格就切下一个」。
 * 坏源应靠探针/熔断硬排除，而不是靠长链兜底。
 */
const MAX_AUTO_FALLBACK_TRIES = {
  musicUrl: 2,
  lyric: 2,
  pic: 2,
}
const DEFAULT_MAX_AUTO_FALLBACK = 2

function handlerTimeoutMs(action) {
  return HANDLER_TIMEOUT_MS[String(action || '')] || DEFAULT_HANDLER_TIMEOUT_MS
}

function requestBudgetMs(action) {
  return REQUEST_BUDGET_MS[String(action || '')] || 15_000
}

function timeoutBreakerKey(sourceId, action, platform) {
  return `${String(sourceId || '')}|${String(action || '')}|${String(platform || '').toLowerCase()}`
}

function pruneTimeoutBreakerMap(now = Date.now()) {
  for (const [k, entry] of timeoutBreakerMap.entries()) {
    if (!entry || (entry.openUntil > 0 && now >= entry.openUntil && entry.fails <= 0)) {
      timeoutBreakerMap.delete(k)
    }
  }
  while (timeoutBreakerMap.size > MAX_TIMEOUT_BREAKER_ENTRIES) {
    const oldest = timeoutBreakerMap.keys().next().value
    if (!oldest) break
    timeoutBreakerMap.delete(oldest)
  }
}

function isTimeoutBreakerOpen(sourceId, action, platform, now = Date.now()) {
  const key = timeoutBreakerKey(sourceId, action, platform)
  const entry = timeoutBreakerMap.get(key)
  if (!entry) return false
  if (entry.openUntil > 0 && now < entry.openUntil) return true
  if (entry.openUntil > 0 && now >= entry.openUntil) {
    timeoutBreakerMap.delete(key)
  }
  return false
}

function noteHandlerTimeout(sourceId, action, platform) {
  const now = Date.now()
  pruneTimeoutBreakerMap(now)
  const key = timeoutBreakerKey(sourceId, action, platform)
  const prev = timeoutBreakerMap.get(key) || { fails: 0, openUntil: 0, updatedAt: now }
  const fails = (prev.fails || 0) + 1
  const openUntil = fails >= TIMEOUT_BREAKER_THRESHOLD
    ? now + TIMEOUT_BREAKER_TTL_MS
    : 0
  timeoutBreakerMap.set(key, { fails, openUntil, updatedAt: now })
  if (openUntil) {
    console.warn(
      `[音源] ${sourceId} ${action}/${platform || '-'} 连续超时，熔断 ${Math.round(TIMEOUT_BREAKER_TTL_MS / 60000)} 分钟`,
    )
  }
}

function noteHandlerSuccess(sourceId, action, platform) {
  const key = timeoutBreakerKey(sourceId, action, platform)
  if (timeoutBreakerMap.has(key)) timeoutBreakerMap.delete(key)
}

function isTimeoutLikeError(err) {
  const msg = String(err?.message || err || '')
  return /请求超时|超时|ETIMEDOUT|ESOCKETTIMEDOUT|timeout|时间预算|硬超时/i.test(msg)
}

/** 探针已判宕机 / 连续失败达自动关闭阈值 */
function isProbeDown(sourceId, platform) {
  try {
    const cell = getProbeCell(sourceId, platform)
    if (!cell || cell.sampleCount < 1) return false
    if (cell.level === 'down') return true
    return cell.recentOk === false && (cell.failStreak || 0) >= FAIL_STREAK_DISABLE
  } catch {
    return false
  }
}

/**
 * 硬排除：熔断开路或探针 down 的源不再进取链回退链。
 * 单曲版权/空链等不应走这里（那些只降权，由分数排序处理）。
 */
function shouldHardSkipCandidate(sourceId, action, platform, now = Date.now()) {
  if (isTimeoutBreakerOpen(sourceId, action, platform, now)) return true
  // 取链已熔断时，同平台歌词/封面也不再白试
  if (action !== 'musicUrl' && isTimeoutBreakerOpen(sourceId, 'musicUrl', platform, now)) return true
  if (isProbeDown(sourceId, platform)) return true
  return false
}

function maxAutoFallbackTries(action) {
  return MAX_AUTO_FALLBACK_TRIES[String(action || '')] || DEFAULT_MAX_AUTO_FALLBACK
}

/** 单曲级失败：记探针但不累加自动关闭 streak */
function isLiveSoftFail(err) {
  const msg = String(err?.message || err || '')
  return /action not support|not support(ed)? action|unsupported action|未获取到URL|获取URL失败|PREVIEW_CLIP|试听|链接已失效|拒绝访问|请求过于频繁|HTTP\s*40[1349]/i.test(msg)
}

/** 超时 / 脚本挂 / DNS 等：应累加连续失败并可能自动关闭平台 */
function isLiveHardFail(err) {
  if (isTimeoutLikeError(err)) return true
  const msg = String(err?.message || err || '')
  return /音源脚本|SyntaxError|ReferenceError|TypeError|ECONNREFUSED|ENOTFOUND|getaddrinfo|DNS|证书|SSL|TLS/i.test(msg)
}

/**
 * 把正式取链成败喂回探针窗口：连续硬失败会触发与定时检测相同的自动关闭。
 * 仅 musicUrl 计入（歌词/封面失败不代表源整体不可用）。
 */
function noteLiveMusicUrlOutcome(sourceId, platform, errOrNull = null) {
  const sid = String(sourceId || '').trim()
  const plat = String(platform || '').trim().toLowerCase()
  if (!sid || !plat) return
  try {
    if (!errOrNull) {
      // 避免每首歌都写库：仅在已有失败 streak / down 时记成功，用于恢复健康
      const cell = getProbeCell(sid, plat)
      if (!cell || ((cell.failStreak || 0) <= 0 && cell.level !== 'down' && cell.level !== 'fail')) return
      recordProbeOutcome(sid, plat, { ok: true, ms: 0 })
      return
    }
    const msg = String(errOrNull?.message || errOrNull || '').slice(0, 200)
    // 单曲版权/空链：不写入探针（否则会把好源刷成失败）
    if (isLiveSoftFail(errOrNull)) return
    if (!isLiveHardFail(errOrNull)) return
    const { shouldDisable, failStreak } = recordProbeOutcome(sid, plat, {
      ok: false,
      ms: 0,
      error: msg,
      soft: false,
    })
    if (!(shouldDisable && getProbeConfig().autoDisable)) return
    const label = `${plat} · 取链连续失败`
    for (const userId of listUserIdsUsingSource(sid)) {
      try {
        applyPreviewAutoClose(userId, sid, plat, label)
      } catch {}
    }
    console.warn(
      `[音源] ${getSourceEntryName(sid)} ${plat} 连续硬失败 ${failStreak} 次，已自动关闭平台解析`,
    )
  } catch {}
}

/** 从候选中去掉坏源；锁定单源时仍允许试一次（用户显式指定）。 */
function filterHealthyCandidates(candidates, action, platform, { preferredOnly = false } = {}) {
  const now = Date.now()
  if (preferredOnly && candidates.length === 1) return candidates
  const usable = candidates.filter((entry) => !shouldHardSkipCandidate(entry.id, action, platform, now))
  return usable
}

function makeSourceAbortError() {
  const err = new Error('请求已取消')
  err.code = 'SOURCE_ABORTED'
  return err
}

export function isSourceAbortError(err) {
  return Boolean(err && (err.code === 'SOURCE_ABORTED' || err.name === 'AbortError'))
}

function acquireSourceSlot(signal) {
  if (signal?.aborted) return Promise.reject(makeSourceAbortError())
  if (sourceActiveRequests < MAX_SOURCE_CONCURRENCY) {
    sourceActiveRequests++
    return Promise.resolve()
  }
  return new Promise((resolve, reject) => {
    const waiter = { resolve, reject, signal, onAbort: null }
    if (signal) {
      waiter.onAbort = () => {
        const idx = sourceWaitQueue.indexOf(waiter)
        if (idx >= 0) sourceWaitQueue.splice(idx, 1)
        reject(makeSourceAbortError())
      }
      signal.addEventListener('abort', waiter.onAbort, { once: true })
    }
    sourceWaitQueue.push(waiter)
  }).then(() => { sourceActiveRequests++ })
}

function releaseSourceSlot() {
  sourceActiveRequests = Math.max(0, sourceActiveRequests - 1)
  // 唤醒下一个仍在等待的请求；已取消的等待者直接跳过，避免槽位空转
  while (sourceWaitQueue.length) {
    const next = sourceWaitQueue.shift()
    if (next.signal && next.onAbort) next.signal.removeEventListener('abort', next.onAbort)
    if (next.signal?.aborted) {
      next.reject(makeSourceAbortError())
      continue
    }
    next.resolve()
    return
  }
}

function handlerCallbackError(err) {
  if (err == null || err === 0 || err === false) return null
  if (err instanceof Error) return err
  if (typeof err === 'number') return new Error(`音源请求失败(${err})`)
  if (typeof err === 'string' && err.trim()) return new Error(err)
  return new Error(String(err))
}

function isImmediateHandlerValue(result) {
  if (result == null) return false
  if (typeof result.then === 'function') return false
  return typeof result === 'string' || typeof result === 'object'
}

function invokeHandler(entry, payload, { signal } = {}) {
  if (signal?.aborted) return Promise.reject(makeSourceAbortError())
  const aborts = []
  const action = payload?.action || ''
  const platform = payload?.source || ''
  const timeoutMs = handlerTimeoutMs(action)
  const timeoutSec = Math.max(1, Math.round(timeoutMs / 1000))
  return acquireSourceSlot(signal)
    .then(() => runWithSourceAborts(aborts, () => new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(makeSourceAbortError())
        return
      }
      let settled = false
      const abortLocal = () => {
        for (const fn of aborts) {
          try { fn() } catch {}
        }
      }
      const finish = (err, data) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        if (signal) signal.removeEventListener('abort', onAbort)
        if (err) {
          abortTrackedSourceRequests()
          abortLocal()
          if (isTimeoutLikeError(err)) noteHandlerTimeout(entry.id, action, platform)
          reject(err instanceof Error ? err : new Error(String(err)))
        } else {
          noteHandlerSuccess(entry.id, action, platform)
          resolve(data)
        }
      }
      // 客户端切歌/断开：立刻终止 handler 内出站请求并释放槽位；不计为音源故障/超时
      const onAbort = () => {
        finish(makeSourceAbortError())
      }
      const timer = setTimeout(
        () => finish(new Error(`请求超时(${timeoutSec}s)`)),
        timeoutMs,
      )
      if (signal) signal.addEventListener('abort', onAbort, { once: true })
      const callback = (err, data) => {
        const normalized = handlerCallbackError(err)
        if (normalized) finish(normalized)
        else finish(null, data)
      }
      try {
        const result = entry.handler(payload, callback)
        if (result && typeof result.then === 'function') {
          result.then((data) => {
            if (data === undefined || data === null) return
            finish(null, data)
          }).catch((e) => finish(e))
        } else if (isImmediateHandlerValue(result)) {
          finish(null, result)
        }
      } catch (e) {
        finish(e)
      }
    }))
    .finally(() => {
      releaseSourceSlot()
    }))
}

const sourceNameCache = new Map()

export function getSourceEntryName(id) {
  if (!id) return '未知音源'
  if (sourceNameCache.has(id)) return sourceNameCache.get(id)
  try {
    const row = getDB().prepare('SELECT name FROM user_apis WHERE id = ?').get(id)
    const name = String(row?.name || id).trim() || id
    sourceNameCache.set(id, name)
    return name
  } catch {
    return id
  }
}

export function clearSourceNameCache(id) {
  if (id) sourceNameCache.delete(id)
  else sourceNameCache.clear()
}

function resolveCandidates(source, action, allowedSourceIds = null, userId = null) {
  let candidates = candidatesFor(source, action, allowedSourceIds, userId)
  if (!candidates.length) candidates = candidatesFor(source, null, allowedSourceIds, userId)
  if (!candidates.length) {
    const allow = Array.isArray(allowedSourceIds)
      ? new Set(allowedSourceIds.map(String))
      : null
    candidates = [...activeSources.values()]
      .filter((s) => {
        if (!s?.handler) return false
        if (allow && !allow.has(s.id)) return false
        if (userId && !isSourcePlatformEnabled(userId, s.id, source)) return false
        return true
      })
      .reverse()
  }
  // 该平台历史上「完整」的音源优先，「多为试听」与短冷却中的靠后
  return candidates
    .map((entry, idx) => ({
      entry,
      idx,
      score: scoreCandidate(entry.id, source),
    }))
    .sort((a, b) => (b.score - a.score) || (a.idx - b.idx))
    .map((x) => x.entry)
}

export function scoreCandidate(sourceId, platform) {
  let score = 0
  try {
    const h = getSourceHealth(sourceId)
    if (h) {
      const p = (h.platforms || []).find((x) => String(x.id) === String(platform))
      if (p?.level === 'ok') score += 100
      else if (p?.level === 'preview') score -= 100
      else if (p?.level === 'watch') score -= 10
      else if (h.level === 'preview' && !(h.platforms || []).length) score -= 30
    }
  } catch {}
  // 极短占位音频自动短冷却：重度降权（-1000），有其他健康源时自动优先切走，仅剩该源时仍可兜底
  try {
    const cd = getSourceShortCooldown(sourceId, platform)
    if (cd?.active) score -= 1000
  } catch {}
  // 超时熔断 / 探针 down：排序垫底（正式取链会硬排除，此处防其它排序路径误用）
  try {
    if (shouldHardSkipCandidate(sourceId, 'musicUrl', platform)) score -= 5000
    else if (isTimeoutBreakerOpen(sourceId, 'lyric', platform)) score -= 2000
  } catch {}
  // 周期探针：延迟与可用性参与智能排序
  try {
    score += getProbeScore(sourceId, platform)
  } catch {}
  return score
}

function actionLabel(action) {
  if (action === 'musicUrl') return '取链'
  if (action === 'lyric') return '获取歌词'
  if (action === 'pic') return '获取封面'
  return '请求'
}

/**
 * @returns {Promise<{ data: any, sourceId: string, sourceName: string, switched: boolean, fromSourceId: string|null, fromSourceName: string|null }>}
 */
export async function requestSourceWithMeta(source, action, info, options = {}) {
  const allowedSourceIds = Array.isArray(options.allowedSourceIds)
    ? options.allowedSourceIds.map(String).filter(Boolean)
    : null
  const userId = options.userId || null
  const signal = options.signal || null

  if (signal?.aborted) throw makeSourceAbortError()
  if (!hasActiveSource(allowedSourceIds)) throw new Error('没有激活的音源')

  const fallbackMode = options.fallbackMode === 'ask' ? 'ask' : 'auto'
  const preferredSourceId = options.preferredSourceId || null
  const skipSourceIds = new Set((options.skipSourceIds || []).filter(Boolean))

  let candidates = resolveCandidates(source, action, allowedSourceIds, userId)
  let preferredOnly = false
  if (preferredSourceId) {
    const preferred = candidates.find((entry) => entry.id === preferredSourceId)
    if (preferred) {
      candidates = [preferred]
      preferredOnly = true
    } else {
      const entry = activeSources.get(preferredSourceId)
      const allowed = !allowedSourceIds || allowedSourceIds.includes(preferredSourceId)
      const platOk = !userId || isSourcePlatformEnabled(userId, preferredSourceId, source)
      candidates = entry?.handler && allowed && platOk ? [entry] : []
      preferredOnly = candidates.length === 1
    }
  }
  candidates = candidates.filter((entry) => !skipSourceIds.has(entry.id))
  if (!candidates.length) throw new Error('没有可用的音源')

  // 坏源硬排除（熔断 / 探针 down），不再作为「队尾兜底」白试
  const beforeSkip = candidates.length
  candidates = filterHealthyCandidates(candidates, action, source, { preferredOnly })
  if (!candidates.length) {
    throw new Error(
      beforeSkip > 0
        ? '当前平台没有可用的健康音源（超时熔断或监测失败的源已跳过）'
        : '没有可用的音源',
    )
  }

  // 自动模式最多试 N 个健康源，避免「不合格就切下一个」拖垮体验
  if (fallbackMode === 'auto' && !preferredOnly) {
    const cap = Math.max(1, maxAutoFallbackTries(action))
    if (candidates.length > cap) candidates = candidates.slice(0, cap)
  }

  const primaryId = candidates[0].id
  const budgetMs = requestBudgetMs(action)
  const budgetDeadline = Date.now() + budgetMs

  const runOne = async (entry) => {
    const data = await invokeHandler(entry, { source, action, info }, { signal })
    if (action === 'musicUrl') assertMusicUrl(data)
    if (action === 'musicUrl') noteLiveMusicUrlOutcome(entry.id, source, null)
    const switched = fallbackMode === 'auto' && entry.id !== primaryId
    return {
      data,
      sourceId: entry.id,
      sourceName: getSourceEntryName(entry.id),
      switched,
      fromSourceId: switched ? primaryId : null,
      fromSourceName: switched ? getSourceEntryName(primaryId) : null,
    }
  }

  const logFail = (entry, e) => {
    if (isSourceAbortError(e)) return
    const msg = String(e?.message || e || '')
    const label = getSourceEntryName(entry.id)
    const tag = label && label !== entry.id ? `${label}(${entry.id})` : entry.id
    if (/action not support|not support(ed)? action|unsupported action/i.test(msg)) {
      if (process.env.LEMON_DEBUG_SOURCE === '1') {
        console.debug(`[音源] ${tag} ${action}/${source} 不支持: ${msg}`)
      }
      return
    }
    console.warn(`[音源] ${tag} ${action}/${source} 失败: ${msg}`)
  }

  let lastErr = null
  const tryList = fallbackMode === 'ask' ? candidates.slice(0, 1) : candidates

  for (const entry of tryList) {
    if (signal?.aborted) throw makeSourceAbortError()
    if (budgetDeadline - Date.now() <= 400) {
      lastErr = lastErr || new Error(`音源总耗时超限(${Math.round(budgetMs / 1000)}s)，已停止继续回退`)
      break
    }
    try {
      return await runOne(entry)
    } catch (e) {
      // 调用方取消：直接结束，不换源、不记故障、不触发熔断
      if (isSourceAbortError(e)) throw e
      lastErr = e
      logFail(entry, e)
      if (action === 'musicUrl') noteLiveMusicUrlOutcome(entry.id, source, e)
    }
  }

  // ask 模式：从「仍健康」的候选里提供备选，坏源不进弹窗
  if (fallbackMode === 'ask') {
    const alts = filterHealthyCandidates(
      resolveCandidates(source, action, allowedSourceIds, userId)
        .filter((entry) => entry.id !== primaryId && !skipSourceIds.has(entry.id)),
      action,
      source,
    )
    if (alts.length) {
      const reason = formatUserError(lastErr, '音源请求失败')
      const failedName = getSourceEntryName(primaryId)
      const err = new Error(`音源「${failedName}」${actionLabel(action)}失败`)
      err.code = 'SOURCE_FALLBACK_REQUIRED'
      err.failedSourceId = primaryId
      err.failedSourceName = failedName
      err.reason = reason
      err.alternatives = alts.slice(0, 8).map((entry) => ({
        id: entry.id,
        name: getSourceEntryName(entry.id),
      }))
      throw err
    }
  }

  throw lastErr || new Error('音源请求失败')
}

export async function requestSource(source, action, info, options = {}) {
  const result = await requestSourceWithMeta(source, action, info, options)
  return result.data
}

function validateSources(raw) {
  const result = {}
  for (const [key, info] of Object.entries(raw || {})) {
    if (!isValidPlatformKey(key)) continue
    result[key] = {
      name: info?.name || key,
      type: info?.type || 'music',
      actions: (info?.actions || []).filter((a) => SUPPORTED_ACTIONS.includes(a)),
      qualitys: (info?.qualitys || []).filter((q) => SUPPORTED_QUALITYS.includes(q)),
      searchable: info?.searchable === true,
    }
  }
  return result
}
