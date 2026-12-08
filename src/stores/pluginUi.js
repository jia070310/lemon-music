import { computed, ref, watch } from 'vue'
import { router } from '../router.js'
import { pluginBootstrap, pluginBootstrapReady, refreshPluginBootstrap } from './plugins.js'

const synced = ref(false)
const dynamicNames = new Set()
let lastSignature = ''
let guardInstalled = false
let watching = false
let syncing = null

/** 宿主核心路由名，插件不得覆盖 */
const HOST_RESERVED_ROUTE_NAMES = new Set([
  'Home', 'Search', 'Discover', 'Library', 'Download', 'Settings', 'About',
  'Login', 'Podcasts', 'Radio', 'Plugins', 'PluginStore', 'FullscreenPlayer',
])

function pluginRouteName(row) {
  const pluginId = String(row.pluginId || 'plugin').trim() || 'plugin'
  const raw = String(row.name || '').trim()
  const base = raw || `page_${String(row.path || 'route').replace(/[^\w]+/g, '_')}`
  const prefixed = base.startsWith(`plugin:${pluginId}:`)
    ? base
    : `plugin:${pluginId}:${base}`
  if (HOST_RESERVED_ROUTE_NAMES.has(base) || HOST_RESERVED_ROUTE_NAMES.has(prefixed)) {
    return `plugin:${pluginId}:safe_${base.replace(/[^\w]+/g, '_')}`
  }
  return prefixed
}

export const pluginUiNav = computed(() => {
  const ui = pluginBootstrap.value?.ui
  return Array.isArray(ui?.nav) ? ui.nav : []
})

export const pluginUiRoutes = computed(() => {
  const ui = pluginBootstrap.value?.ui
  return Array.isArray(ui?.routes) ? ui.routes : []
})

export const pluginContentFixed = computed(() => {
  const path = router.currentRoute.value?.path || ''
  return pluginUiRoutes.value.some((r) => {
    if (!r.contentFixed) return false
    return routeMatches(r.path, path)
  })
})

export const pluginHidePlayerBar = computed(() => {
  if (router.currentRoute.value?.meta?.hidePlayerBar) return true
  const path = router.currentRoute.value?.path || ''
  return pluginUiRoutes.value.some((r) => {
    if (!r.hidePlayerBar) return false
    return routeMatches(r.path, path)
  })
})

function routeMatches(pattern, path) {
  const p = String(pattern || '')
  const cur = String(path || '')
  if (!p) return false
  if (!p.includes(':')) return cur === p || cur.startsWith(`${p}/`)
  const re = new RegExp(`^${p.replace(/:[^/]+/g, '[^/]+')}$`)
  return re.test(cur)
}

function orderPluginRoutes(routes) {
  return [...routes].sort((a, b) => {
    const ad = String(a.path || '').includes(':') ? 1 : 0
    const bd = String(b.path || '').includes(':') ? 1 : 0
    if (ad !== bd) return ad - bd
    return (Number(a.order) || 0) - (Number(b.order) || 0)
  })
}

function routeSignature(routes) {
  return JSON.stringify(routes.map((row) => ([
    row.name,
    row.path,
    row.pluginId,
    row.entry,
    Boolean(row.contentFixed),
    Boolean(row.hidePlayerBar),
    row.styleEntry || 'mv.css',
    row.skeleton || 'default',
  ])))
}

function clearDynamicRoutes() {
  for (const name of [...dynamicNames]) {
    if (router.hasRoute(name)) router.removeRoute(name)
    dynamicNames.delete(name)
  }
}

export function syncPluginUiRoutes() {
  const ordered = orderPluginRoutes(pluginUiRoutes.value)
  const signature = routeSignature(ordered)
  if (signature === lastSignature && ordered.every((row) => {
    const name = pluginRouteName(row)
    return router.hasRoute(name)
  })) {
    synced.value = true
    return ordered
  }

  clearDynamicRoutes()
  for (const row of ordered) {
    const name = pluginRouteName(row)
    // 仅移除本插件动态路由；绝不覆盖宿主保留名
    if (HOST_RESERVED_ROUTE_NAMES.has(name)) continue
    if (router.hasRoute(name) && dynamicNames.has(name)) router.removeRoute(name)
    if (router.hasRoute(name) && !dynamicNames.has(name)) continue
    router.addRoute({
      path: row.path,
      name,
      component: () => import('../views/PluginPageHost.vue'),
      props: () => ({
        pluginId: row.pluginId,
        entry: row.entry,
        contentFixed: Boolean(row.contentFixed),
        styleEntry: row.styleEntry || 'mv.css',
      }),
      meta: {
        pluginId: row.pluginId,
        skeleton: row.skeleton || 'default',
        hidePlayerBar: Boolean(row.hidePlayerBar),
        contentFixed: Boolean(row.contentFixed),
      },
    })
    dynamicNames.add(name)
  }
  lastSignature = signature
  synced.value = true
  return ordered
}

/** 拉 bootstrap（如需）并注册插件路由；可在导航守卫里 await */
export async function ensurePluginRoutesReady() {
  ensurePluginUiSync()
  if (syncing) return syncing
  syncing = (async () => {
    try {
      if (!pluginBootstrapReady.value) {
        await refreshPluginBootstrap().catch(() => {})
      }
      syncPluginUiRoutes()
    } finally {
      syncing = null
    }
  })()
  return syncing
}

export function ensurePluginUiSync() {
  if (watching) return
  watching = true
  watch(
    () => [pluginBootstrapReady.value, pluginUiRoutes.value],
    async () => {
      if (!pluginBootstrapReady.value) {
        await refreshPluginBootstrap().catch(() => {})
      }
      syncPluginUiRoutes()
    },
    { immediate: true, deep: true },
  )
}

/**
 * 插件路由来自 bootstrap，首屏直达 /mv 时静态表尚无匹配。
 * 在 beforeEach 里补注册后 return fullPath，强制用新表重新匹配（同 URL replace 会被当成重复导航跳过）。
 */
export function installPluginRouteGuard() {
  if (guardInstalled) return
  guardInstalled = true
  let rematchBudget = 0
  router.beforeEach(async (to) => {
    if (to.meta?.public) {
      rematchBudget = 0
      return true
    }
    if (to.matched.length > 0 && to.name) {
      rematchBudget = 0
      return true
    }

    await ensurePluginRoutesReady()
    const resolved = router.resolve(to.fullPath)
    if (resolved.matched.length > 0 && rematchBudget < 2) {
      rematchBudget += 1
      return to.fullPath
    }
    rematchBudget = 0
    return true
  })
}
