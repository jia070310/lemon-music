import { computed, ref } from 'vue'
import { api } from '../api.js'

/** @type {import('vue').Ref<null | object>} */
export const pluginBootstrap = ref(null)
/** 是否已成功拉过一次 bootstrap（避免未加载前误拦；加载后以真实 flags 为准） */
export const pluginBootstrapReady = ref(false)

const OPEN_FLAGS = {
  hasPodcast: true,
  hasRadio: true,
  hasAnyOnline: true,
  hasOnlineSearch: true,
  hasDiscover: true,
  hasPlayUrl: true,
  hasOnlineDownload: true,
  hasSourceManage: true,
  hasLyricCoverMeta: true,
}

export const pluginFlags = computed(() => {
  if (!pluginBootstrapReady.value) return OPEN_FLAGS
  const f = pluginBootstrap.value?.flags || {}
  return {
    hasPodcast: Boolean(f.hasPodcast),
    hasRadio: Boolean(f.hasRadio),
    hasAnyOnline: Boolean(f.hasAnyOnline),
    hasOnlineSearch: Boolean(f.hasOnlineSearch),
    hasDiscover: Boolean(f.hasDiscover),
    hasPlayUrl: Boolean(f.hasPlayUrl),
    hasOnlineDownload: Boolean(f.hasOnlineDownload),
    // 音源管理 Tab 随音源包；歌词/封面补全始终可用
    hasSourceManage: Boolean(f.hasSourceManage),
    hasLyricCoverMeta: f.hasLyricCoverMeta !== false,
  }
})

let loading = null

export async function refreshPluginBootstrap() {
  if (loading) return loading
  loading = (async () => {
    try {
      const res = await api.plugins.bootstrap()
      pluginBootstrap.value = res?.data || res
      pluginBootstrapReady.value = true
    } catch {
      // 后端未就绪：保持「全开」兼容，避免侧栏闪空
    } finally {
      loading = null
    }
    return pluginBootstrap.value
  })()
  return loading
}

/** 网络试听：仅看取链能力；歌词/封面/标签补全不走此判断 */
export function canPlayOnlineTracks() {
  return Boolean(pluginFlags.value.hasPlayUrl)
}

export function onlinePlayDisabledMessage() {
  return '当前无网络平台播放功能，请在插件商店导入并启用相应插件'
}

export function podcastDisabledMessage() {
  return '播客插件已停用，请在插件商店启用后再收听'
}

export function radioDisabledMessage() {
  return '电台插件已停用，请在插件商店启用后再收听'
}
