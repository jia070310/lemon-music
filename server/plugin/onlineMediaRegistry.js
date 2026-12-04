/**
 * 在线媒体能力注册表：默认空实现；由 community.online-sources 插件 activate 时 bind。
 * 核心路由/工具只依赖本模块，不直接 import musicSdk / discoverSdk。
 */

const EMPTY_SOURCES = Object.freeze({})

function notBound(name) {
  const err = new Error(`在线媒体能力未就绪：${name}（请安装并启用在线音源插件）`)
  err.code = 'ONLINE_MEDIA_UNBOUND'
  return err
}

/** @type {null | Record<string, any>} */
let impl = null

export function isOnlineMediaBound() {
  return Boolean(impl)
}

export function bindOnlineMedia(next) {
  if (!next || typeof next !== 'object') {
    throw new Error('bindOnlineMedia 需要实现对象')
  }
  impl = next
}

export function unbindOnlineMedia() {
  impl = null
}

export function getOnlineMediaImpl() {
  return impl
}

export function getAvailableSources() {
  return impl?.AVAILABLE_SOURCES || EMPTY_SOURCES
}

/** 与旧 `musicSdk.AVAILABLE_SOURCES` 兼容的动态代理（随插件 bind/unbind 变化） */
export const AVAILABLE_SOURCES = new Proxy({}, {
  get(_t, prop) {
    const sources = getAvailableSources()
    if (prop === Symbol.toStringTag) return 'AvailableSources'
    if (prop === 'then') return undefined
    return sources[prop]
  },
  ownKeys() {
    return Reflect.ownKeys(getAvailableSources())
  },
  getOwnPropertyDescriptor(_t, prop) {
    const sources = getAvailableSources()
    if (!(prop in sources) && prop !== 'length') {
      if (!Object.prototype.propertyIsEnumerable.call(sources, prop) && !(prop in sources)) {
        return undefined
      }
    }
    if (!(prop in sources)) return undefined
    return { configurable: true, enumerable: true, writable: false, value: sources[prop] }
  },
  has(_t, prop) {
    return prop in getAvailableSources()
  },
})

async function call(name, ...args) {
  const fn = impl?.[name]
  if (typeof fn !== 'function') throw notBound(name)
  return fn(...args)
}

function callSync(name, ...args) {
  const fn = impl?.[name]
  if (typeof fn !== 'function') throw notBound(name)
  return fn(...args)
}

export async function searchMusic(...args) {
  return call('searchMusic', ...args)
}
export async function searchAlbums(...args) {
  return call('searchAlbums', ...args)
}
export async function searchArtists(...args) {
  return call('searchArtists', ...args)
}
export async function searchPlaylists(...args) {
  return call('searchPlaylists', ...args)
}
export async function fetchAlbum(...args) {
  return call('fetchAlbum', ...args)
}
export async function fetchArtist(...args) {
  return call('fetchArtist', ...args)
}
export async function fetchPlaylist(...args) {
  return call('fetchPlaylist', ...args)
}
export async function fetchRecommendPlaylists(...args) {
  return call('fetchRecommendPlaylists', ...args)
}
export async function getLyric(...args) {
  return call('getLyric', ...args)
}
export async function kgResolveAlbumCover(...args) {
  return call('kgResolveAlbumCover', ...args)
}
export async function kgResolveSongMeta(...args) {
  return call('kgResolveSongMeta', ...args)
}
export function parsePlaylistInput(...args) {
  return callSync('parsePlaylistInput', ...args)
}
export function attachSongTypes(...args) {
  return callSync('attachSongTypes', ...args)
}

export function getDiscoverRegions(...args) {
  if (!impl?.getDiscoverRegions) return []
  return impl.getDiscoverRegions(...args)
}
export async function fetchNewSongs(...args) {
  return call('fetchNewSongs', ...args)
}
export async function fetchNewAlbums(...args) {
  return call('fetchNewAlbums', ...args)
}
export async function fetchToplists(...args) {
  return call('fetchToplists', ...args)
}
export async function fetchToplistDetail(...args) {
  return call('fetchToplistDetail', ...args)
}
