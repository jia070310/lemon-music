<template>
  <div class="library-songs-page">
    <div class="page-header-row">
      <button class="btn-ghost btn-sm" @click="$router.back()">← 返回</button>
      <div class="page-title">所有歌曲</div>
      <AppSelect
        v-model="songSort"
        :options="songSortOptions"
        title="歌曲排序"
        size="sm"
      />
    </div>

    <div v-if="loading && !songs.length" class="loading card">正在加载音乐库…</div>
    <div v-else-if="!songs.length" class="empty card">
      <p>暂无本地音乐</p>
      <router-link to="/library" class="btn-ghost btn-sm">返回音乐库</router-link>
    </div>
    <section v-else class="detail card">
      <div class="detail-head">
        <div class="detail-info">
          <h1 class="songs-title">所有歌曲</h1>
          <p class="detail-meta">{{ total }} 首<span v-if="selectedCount"> · 已选 {{ selectedCount }}</span></p>
          <div class="detail-actions">
            <button class="btn-primary btn-sm" :disabled="!songs.length" @click="playAll">播放全部</button>
            <button class="btn-ghost btn-sm" :disabled="!songs.length" @click="queueAll">加入试听列表</button>
            <button
              v-if="hasDlnaCastActivity"
              class="btn-ghost btn-sm"
              type="button"
              :disabled="!castBatchCount || castBusy"
              @click="castBatch"
            >{{ castBusy ? '加入中…' : (selectedCount ? `投送当前勾选 (${selectedCount})` : '全部加入投屏') }}</button>
          </div>
        </div>
      </div>

      <div class="track-toolbar">
        <label class="track-select-all">
          <input
            type="checkbox"
            :checked="pageAllSelected"
            :indeterminate.prop="pageSomeSelected && !pageAllSelected"
            @change="toggleSelectPage"
          />
          全选本页
        </label>
        <span v-if="selectedCount" class="batch-count">已选 {{ selectedCount }}</span>
        <button
          v-if="selectedCount"
          type="button"
          class="btn-ghost btn-sm"
          @click="clearSelection"
        >取消勾选</button>
      </div>

      <div class="track-list">
        <div
          v-for="(song, i) in songs"
          :key="song.key"
          class="track-row"
          :class="{ active: isPlayingSong(song), hovered: hoverKey === song.key }"
          @mouseenter="hoverKey = song.key"
          @mouseleave="hoverKey = ''"
          @dblclick="playOne(song)"
        >
          <div class="track-lead">
            <label class="track-check" @click.stop>
              <input
                type="checkbox"
                :checked="selectedMap.has(song.key)"
                @change="toggleSelect(song)"
              />
            </label>
            <span class="track-index">{{ listStart + i + 1 }}</span>
          </div>
          <button
            type="button"
            class="song-cover-btn"
            :class="{ rippling: tappingSongKey === song.key }"
            @click="onTrackCoverClick(song)"
          >
            <div class="song-cover-media">
              <CoverArt :src="song.picUrl || song.img" />
            </div>
            <span class="song-cover-ripple" aria-hidden="true" />
            <span v-if="showCoverOverlay(song)" class="song-play-overlay">
              <svg v-if="isCoverPauseIcon(song)" viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true">
                <rect x="6" y="5" width="4" height="14" rx="1"/>
                <rect x="14" y="5" width="4" height="14" rx="1"/>
              </svg>
              <svg v-else viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true">
                <polygon points="7,3 21,12 7,21"/>
              </svg>
            </span>
          </button>
          <div class="track-meta">
            <div class="track-name" :title="song.name">{{ song.name }}</div>
            <TrackMetaLinks
              class="track-artist"
              :singer="song.singer"
              :album="song.album"
            />
            <div class="track-tags">{{ formatTrackTags({ ...song, album: '' }, { audioSpec: true }) }}</div>
          </div>
          <MobileRowActions
            :open="actionsOpenKey === song.key"
            @toggle="toggleRowActions(song.key)"
            @close="actionsOpenKey = ''"
          >
            <button type="button" class="icon-action-btn" title="加入试听列表" @click.stop="queueOne(song)">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
            </button>
            <button
              v-if="hasDlnaCastActivity"
              type="button"
              class="icon-action-btn"
              :class="{ added: songInCast(song) }"
              :title="songInCast(song) ? '已在投屏列表' : '添加到投屏播放'"
              @click.stop="castOne(song)"
            >
              <svg v-if="songInCast(song)" viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><polyline points="20 6 9 17 4 12" stroke="currentColor" stroke-width="2" fill="none"/></svg>
              <CastIcon v-else :size="16" />
            </button>
            <button type="button" class="icon-action-btn" title="加入歌单" @click.stop="openPickPlaylist(song)">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15V6"/><path d="M18.5 18a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z"/><path d="M12 12H3"/><path d="M16 6H3"/><path d="M12 18H3"/></svg>
            </button>
          </MobileRowActions>
        </div>
      </div>

      <ListPager
        v-model:page="page"
        v-model:page-size="pageSize"
        :total="total"
        @change-page-size="onPageSizeChange"
      />
    </section>

    <div v-if="toast" class="toast" :class="toast.type">{{ toast.text }}</div>

    <PickPlaylistModal
      v-if="pickPlaylistTrack"
      :track="pickPlaylistTrack"
      source="local"
      @close="pickPlaylistTrack = null"
      @added="onAddedToPlaylist"
    />
  </div>
</template>

<script setup>
import { ref, computed, onMounted, onUnmounted, watch } from 'vue'
import { api } from '../api.js'
import AppSelect from '../components/AppSelect.vue'
import CoverArt from '../components/CoverArt.vue'
import ListPager from '../components/ListPager.vue'
import MobileRowActions from '../components/MobileRowActions.vue'
import CastIcon from '../components/CastIcon.vue'
import PickPlaylistModal from '../components/PickPlaylistModal.vue'
import TrackMetaLinks from '../components/TrackMetaLinks.vue'
import { useListPageSize } from '../composables/useListPageSize.js'
import { formatTrackTags } from '../utils/format.js'
import { getTrackFilePath } from '../utils/trackPath.js'
import {
  playItem, addToQueue, isInQueue, isPlayingItem, isPaused, togglePause, startPlayTracks,
  hasDlnaCastActivity, isInCastQueue, requestAddToCastQueue, requestAddManyToCastQueue,
} from '../stores/player.js'
import {
  libraryScanned,
  SONG_SORT_OPTIONS,
  scanLibrary,
  fetchLibraryTracksPage,
  fetchAllLibraryTracks,
  setLibraryTrackTotal,
} from '../stores/library.js'

const CAST_BATCH_MAX = 400
const SONG_SORT_KEY = 'lemon-library-song-sort'

const songSort = ref(localStorage.getItem(SONG_SORT_KEY) || 'recent')
const songs = ref([])
const total = ref(0)
const page = ref(1)
const { pageSize } = useListPageSize()
const loading = ref(false)
const castBusy = ref(false)
const toast = ref(null)
const hoverKey = ref('')
const actionsOpenKey = ref('')
const tappingSongKey = ref('')
const coverPendingPauseKey = ref('')
/** @type {import('vue').Ref<Map<string, any>>} */
const selectedMap = ref(new Map())
const pickPlaylistTrack = ref(null)
const isNarrow = ref(false)
let narrowMq = null

const songSortOptions = computed(() => SONG_SORT_OPTIONS.map((o) => ({ value: o.id, label: o.label })))
const listStart = computed(() => (page.value - 1) * pageSize.value)
const selectedCount = computed(() => selectedMap.value.size)
const pageAllSelected = computed(() => (
  songs.value.length > 0 && songs.value.every((s) => selectedMap.value.has(s.key))
))
const pageSomeSelected = computed(() => (
  songs.value.some((s) => selectedMap.value.has(s.key))
))
const castBatchCount = computed(() => selectedCount.value || total.value)

function toggleRowActions(key) {
  actionsOpenKey.value = actionsOpenKey.value === key ? '' : key
}

function trackPayload(song) {
  const filePath = getTrackFilePath(song)
  return {
    key: song.key || (filePath ? `local:${filePath}` : ''),
    name: song.name,
    singer: song.singer,
    album: song.album,
    localPath: filePath,
    filePath,
    source: 'local',
    picUrl: song.picUrl || song.img,
    lyric: song.lyric,
  }
}

function isPlayingSong(song) {
  return isPlayingItem(trackPayload(song)) && !isPaused.value
}

function isCurrentSong(song) {
  return isPlayingItem(trackPayload(song))
}

function showCoverOverlay(song) {
  return isNarrow.value || hoverKey.value === song.key || isCurrentSong(song)
}

function isCoverPauseIcon(song) {
  if (coverPendingPauseKey.value === song.key) return true
  if (!isCurrentSong(song)) return false
  return !isPaused.value
}

async function playOne(song) {
  try {
    await playItem(trackPayload(song), 'local')
  } catch (e) {
    showToast(e.message || '播放失败', 'error')
  }
}

async function playAll() {
  try {
    const list = await fetchAllLibraryTracks(api, {}, { max: CAST_BATCH_MAX })
    if (!list.length) return
    await startPlayTracks(list.map((s) => trackPayload(s)), 'local')
    const tip = total.value > CAST_BATCH_MAX
      ? `开始播放（前 ${CAST_BATCH_MAX} 首）`
      : `开始播放，共 ${list.length} 首`
    showToast(tip, 'success')
  } catch (e) {
    showToast(e.message || '播放失败', 'error')
  }
}

async function onTrackCoverClick(song) {
  const key = song?.key || ''
  tappingSongKey.value = key
  setTimeout(() => {
    if (tappingSongKey.value === key) tappingSongKey.value = ''
  }, 560)
  if (isCurrentSong(song) && !isPaused.value) {
    coverPendingPauseKey.value = key
    togglePause()
    setTimeout(() => {
      if (coverPendingPauseKey.value === key) coverPendingPauseKey.value = ''
    }, 200)
    return
  }
  await playOne(song)
}

function queueOne(song) {
  const track = trackPayload(song)
  if (isInQueue(track, 'local')) {
    showToast('已在试听列表', 'info')
    return
  }
  addToQueue(track, 'local')
  showToast(`已加入列表: ${song.name}`, 'success')
}

async function queueAll() {
  const list = selectedCount.value
    ? [...selectedMap.value.values()]
    : await fetchAllLibraryTracks(api, {}, { max: CAST_BATCH_MAX })
  if (!list.length) return
  let added = 0
  for (const s of list) {
    const track = trackPayload(s)
    if (!isInQueue(track, 'local')) {
      addToQueue(track, 'local')
      added += 1
    }
  }
  let tip = added ? `已加入 ${added} 首` : '歌曲已在试听列表'
  if (!selectedCount.value && total.value > CAST_BATCH_MAX && added) {
    tip += `（最多 ${CAST_BATCH_MAX} 首）`
  }
  showToast(tip, added ? 'success' : 'info')
}

function songInCast(song) {
  return isInCastQueue(trackPayload(song), 'local')
}

async function castOne(song) {
  try {
    const res = await requestAddToCastQueue(trackPayload(song), 'local')
    if (res?.reason === 'cancelled') return
    if (res?.already) {
      showToast('已在投屏列表', 'info')
      return
    }
    if (!res?.ok) {
      showToast(res?.reason === 'inactive' ? '当前没有投屏' : '加入投屏失败', 'error')
      return
    }
    showToast(`已加入投屏: ${song.name}`, 'success')
  } catch (e) {
    showToast(e.message || '加入投屏失败', 'error')
  }
}

async function castBatch() {
  if (castBusy.value) return
  castBusy.value = true
  try {
    let list = []
    if (selectedCount.value) {
      list = [...selectedMap.value.values()]
    } else {
      list = await fetchAllLibraryTracks(api, {}, { max: CAST_BATCH_MAX })
    }
    if (!list.length) {
      showToast('没有可加入的歌曲', 'info')
      return
    }
    const res = await requestAddManyToCastQueue(
      list.map((s) => ({ item: trackPayload(s), source: 'local' })),
    )
    if (res?.reason === 'cancelled') return
    if (!res?.ok && !res?.added) {
      showToast(
        res?.already ? '所选歌曲已在投屏列表' : (res?.reason === 'inactive' ? '当前没有投屏' : '加入投屏失败'),
        res?.already ? 'info' : 'error',
      )
      return
    }
    let tip = res.skipped
      ? `已加入投屏 ${res.added} 首（跳过 ${res.skipped} 首）`
      : `已加入投屏 ${res.added} 首`
    if (!selectedCount.value && total.value > CAST_BATCH_MAX) {
      tip += `（最多 ${CAST_BATCH_MAX} 首）`
    }
    showToast(tip, 'success')
  } catch (e) {
    showToast(e.message || '加入投屏失败', 'error')
  } finally {
    castBusy.value = false
  }
}

function toggleSelect(song) {
  if (!song?.key) return
  const next = new Map(selectedMap.value)
  if (next.has(song.key)) next.delete(song.key)
  else next.set(song.key, song)
  selectedMap.value = next
}

function toggleSelectPage() {
  const next = new Map(selectedMap.value)
  if (pageAllSelected.value) {
    for (const s of songs.value) next.delete(s.key)
  } else {
    for (const s of songs.value) next.set(s.key, s)
  }
  selectedMap.value = next
}

function clearSelection() {
  selectedMap.value = new Map()
}

function openPickPlaylist(song) {
  pickPlaylistTrack.value = trackPayload(song)
}

function onAddedToPlaylist({ playlist, duplicate }) {
  pickPlaylistTrack.value = null
  if (duplicate) showToast('歌曲已在歌单中', 'info')
  else showToast(`已加入歌单：${playlist?.name || ''}`, 'success')
}

function showToast(text, type = 'info') {
  toast.value = { text, type }
  setTimeout(() => { toast.value = null }, 2800)
}

function apiSort() {
  return songSort.value === 'name' ? 'title'
    : songSort.value === 'artist' ? 'artist'
      : songSort.value === 'album' ? 'album'
        : 'mtime'
}

async function loadPage() {
  loading.value = true
  try {
    const res = await fetchLibraryTracksPage(api, {
      page: page.value,
      limit: pageSize.value,
      sort: apiSort(),
      replace: false,
      syncNavBadge: false,
    })
    songs.value = res.items
    total.value = res.total
    if (res.total > 0) setLibraryTrackTotal(res.total)
  } catch {
    songs.value = []
    total.value = 0
  } finally {
    loading.value = false
  }
}

function onPageSizeChange() {
  page.value = 1
  loadPage()
}

watch(songSort, (value) => {
  try { localStorage.setItem(SONG_SORT_KEY, value) } catch {}
  page.value = 1
  selectedMap.value = new Map()
  loadPage()
})

watch(page, () => { loadPage() })
watch(pageSize, () => { page.value = 1; loadPage() })

function onNarrowChange(e) {
  isNarrow.value = e.matches
}

onMounted(async () => {
  narrowMq = window.matchMedia('(max-width: 768px)')
  isNarrow.value = narrowMq.matches
  narrowMq.addEventListener('change', onNarrowChange)
  if (!libraryScanned.value) {
    try { await scanLibrary(api, { resync: true }) } catch {}
  }
  await loadPage()
})

onUnmounted(() => {
  narrowMq?.removeEventListener('change', onNarrowChange)
})
</script>

<style scoped>
.library-songs-page {
  width: 100%;
  max-width: 100%;
  min-width: 0;
}
.page-header-row {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 18px;
  min-width: 0;
}
.page-title {
  flex: 1;
  min-width: 0;
  font-size: 22px;
  font-weight: 600;
}
.loading, .empty {
  padding: 40px 20px;
  text-align: center;
  color: var(--text-muted);
}
.detail { padding: 18px; }
.detail-head { margin-bottom: 18px; }
.detail-info { min-width: 0; }
.songs-title {
  margin: 0 0 8px;
  font-size: 26px;
  font-weight: 600;
  line-height: 1.3;
}
.detail-meta {
  margin: 0 0 16px;
  color: var(--text-muted);
  font-size: 15px;
}
.detail-actions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}
.track-toolbar {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  margin-bottom: 8px;
  padding: 0 4px;
}
.track-select-all {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  color: var(--text-secondary);
  cursor: pointer;
  user-select: none;
}
.track-select-all input {
  width: 16px;
  height: 16px;
  accent-color: var(--accent);
  cursor: pointer;
}
.batch-count {
  font-size: 13px;
  color: var(--text-muted);
}
.track-list {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 4px 14px;
}
.track-lead {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}
.track-row {
  display: flex;
  align-items: center;
  gap: 14px;
  min-width: 0;
  padding: 10px 12px;
  border-radius: 12px;
  transition: background 0.15s ease;
}
.track-row:hover,
.track-row.active,
.track-row.hovered {
  background: var(--bg-hover);
}
.track-row.active .track-name { color: var(--accent); }
.track-check {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}
.track-check input {
  width: 16px;
  height: 16px;
  accent-color: var(--accent);
  cursor: pointer;
}
.track-index {
  width: 28px;
  color: var(--text-muted);
  font-size: 14px;
  flex-shrink: 0;
  text-align: center;
}
.song-cover-btn {
  position: relative;
  width: 52px;
  height: 52px;
  padding: 0;
  border: none;
  border-radius: 10px;
  overflow: visible;
  flex-shrink: 0;
  background: var(--bg-elevated);
  cursor: pointer;
}
.song-cover-media {
  position: absolute;
  inset: 0;
  border-radius: inherit;
  overflow: hidden;
  background: var(--bg-elevated);
}
.song-cover-ripple {
  position: absolute;
  left: 50%;
  top: 50%;
  width: 68%;
  height: 68%;
  border-radius: 50%;
  transform: translate(-50%, -50%) scale(0.3);
  border: 2px solid rgba(125, 211, 252, 0.95);
  box-shadow:
    0 0 0 0 rgba(125, 211, 252, 0.5),
    0 0 18px rgba(125, 211, 252, 0.28);
  background: rgba(125, 211, 252, 0.18);
  opacity: 0;
  pointer-events: none;
  z-index: 3;
}
.song-cover-btn.rippling .song-cover-ripple {
  animation: song-cover-ripple 0.65s cubic-bezier(0.2, 0.7, 0.2, 1);
}
@keyframes song-cover-ripple {
  0% {
    transform: translate(-50%, -50%) scale(0.35);
    opacity: 0.95;
  }
  100% {
    transform: translate(-50%, -50%) scale(2.2);
    opacity: 0;
  }
}
.song-play-overlay {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.42);
  color: #fff;
  z-index: 4;
}
.track-meta {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.track-name {
  font-size: 15px;
  line-height: 1.3;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.track-artist {
  font-size: 13px;
  color: var(--text-muted);
  line-height: 1.3;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.track-tags {
  font-size: 12px;
  color: var(--text-muted);
  margin-top: 0;
  line-height: 1.3;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.toast {
  position: fixed;
  bottom: 80px;
  right: 24px;
  padding: 10px 20px;
  border-radius: var(--radius);
  font-size: 14px;
  z-index: 1000;
  box-shadow: var(--shadow);
}
.toast.success { background: var(--success); color: #fff; }
.toast.error { background: var(--error); color: #fff; }
.toast.info { background: var(--bg-card); border: 1px solid var(--border); }

@media (max-width: 1100px) {
  .track-list {
    grid-template-columns: 1fr;
    gap: 4px;
  }
  .track-row { align-items: flex-start; }
  .track-row :deep(.mobile-row-actions) {
    align-self: center;
    margin-top: 2px;
  }
}

@media (max-width: 768px) {
  .page-header-row { flex-wrap: wrap; }
  .page-title {
    order: -1;
    width: 100%;
    font-size: 18px;
  }
  .songs-title { font-size: 22px; }
  .track-row {
    gap: 8px;
    padding: 8px 2px;
  }
  .track-lead {
    flex-direction: row;
    align-items: center;
    gap: 6px;
    padding-top: 2px;
  }
  .track-index {
    width: 18px;
    font-size: 12px;
    font-weight: 650;
    line-height: 1;
  }
  .song-cover-btn {
    width: 48px;
    height: 48px;
  }
  .track-name { font-size: 14px; line-height: 1.25; }
  .track-artist { font-size: 12px; line-height: 1.25; }
  .track-tags { font-size: 11px; line-height: 1.25; }
}
</style>
