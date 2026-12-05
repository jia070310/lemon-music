import { reactive, ref } from 'vue'
import { registerPlatformLabels } from '../utils/platforms.js'

export const searchState = reactive({
  keyword: '',
  activeSource: '',
  sources: {},
  searchMode: 'song', // song | album | artist | playlist
  viewMode: 'list', // list | album-detail | artist-detail | playlist-detail
  /** album-detail 来源：普通专辑 | 听书整书 */
  detailKind: '', // '' | 'album' | 'book'
  results: [],
  /** 歌曲搜索里拆出的整书（封面卡片，点开再看章节） */
  songBookResults: [],
  /** 进入听书详情前暂存的歌曲行，返回时还原 */
  savedSongResults: [],
  albumResults: [],
  albumInfo: null,
  artistResults: [],
  artistInfo: null,
  playlistResults: [],
  playlistInfo: null,
  playlistImportId: '',
  playlistTotal: 0,
  page: 1,
  totalPages: 0,
  loading: false,
  albumLoading: false,
  artistLoading: false,
  playlistLoading: false,
  playlistLoadingMore: false,
  searched: false,
})

export const sourcesLoaded = ref(false)

/** 从收藏等入口打开搜索页网络专辑：{ id, source, name?, img?, artist? } */
export const pendingOpenAlbum = ref(null)

export function requestOpenSearchAlbum(item) {
  const id = String(item?.id || item?.albumId || '').trim()
  if (!id) {
    pendingOpenAlbum.value = null
    return
  }
  pendingOpenAlbum.value = {
    id,
    albumId: String(item.albumId || id).trim(),
    source: String(item.source || '').trim(),
    name: item.name || '',
    img: item.img || item.cover || item.picUrl || '',
    artist: item.artist || item.author || '',
    author: item.author || item.artist || '',
  }
}

/** 从收藏等入口打开搜索页网络歌手 */
export const pendingOpenArtist = ref(null)

export function requestOpenSearchArtist(item) {
  const id = String(item?.id || item?.artistId || '').trim()
  if (!id) {
    pendingOpenArtist.value = null
    return
  }
  pendingOpenArtist.value = {
    id,
    artistId: String(item.artistId || id).trim(),
    source: String(item.source || '').trim(),
    name: item.name || '',
    img: item.img || item.cover || item.picUrl || '',
    albumCount: Number(item.albumCount || 0) || 0,
    songCount: Number(item.songCount || item.trackCount || 0) || 0,
  }
}

function syncActiveSourceKey(state) {
  const keys = Object.keys(state.sources)
  if (!keys.length) {
    state.activeSource = ''
    return
  }
  if (!keys.includes(state.activeSource)) {
    state.activeSource = keys[0]
  }
}

export async function loadSearchSources(api, { force = false } = {}) {
  if (!force && sourcesLoaded.value && Object.keys(searchState.sources).length) return
  try {
    const res = await api.search.sources()
    searchState.sources = res.sources || {}
  } catch {
    searchState.sources = {}
  }
  registerPlatformLabels(searchState.sources)
  syncActiveSourceKey(searchState)
  // 只有拿到平台列表才标记已加载，避免空结果被永久缓存
  sourcesLoaded.value = Object.keys(searchState.sources).length > 0
}

export function reloadSearchSources(api) {
  sourcesLoaded.value = false
  return loadSearchSources(api, { force: true })
}
