<template>
  <div class="cast-inner">
    <div class="queue-header">
      <span class="queue-title"><CastIcon :size="16" />投屏到 DLNA</span>
      <div class="queue-header-actions">
        <button class="btn-ghost btn-sm" type="button" :disabled="loading" @click="search(true)">
          {{ loading ? '搜索中…' : '重新搜索' }}
        </button>
        <button
          v-if="hasDlnaCastActivity"
          class="btn-ghost btn-sm"
          type="button"
          @click="stopCast"
        >停止投屏</button>
        <button
          v-if="currentPlaying && !(hasDlnaCastActivity && !dlnaCastingUdn)"
          type="button"
          class="btn-primary btn-sm now-cast-btn"
          :disabled="!!playingUdn || confirmBusy"
          @click="openCastCurrentConfirm"
        >投送当前播放</button>
        <button class="btn-icon" type="button" @click="emit('close')">×</button>
      </div>
    </div>

    <div v-if="hasDlnaCastActivity && !dlnaCastingUdn" class="server-cast-banner">
      <span>服务器投送中</span>
      <button
        v-if="currentPlaying"
        type="button"
        class="btn-primary btn-sm now-cast-btn"
        :disabled="!!playingUdn || confirmBusy"
        @click="openCastCurrentConfirm"
      >投送当前播放</button>
    </div>

    <!-- 多设备：每 5 秒轮播一台设备的当前曲，避免串台 -->
    <div v-if="spotlightTrack" class="now-playing">
      <img
        v-if="spotlightCover"
        class="now-cover"
        :src="spotlightCover"
        alt=""
        @error="($event) => { $event.target.style.display = 'none' }"
      />
      <div class="now-meta">
        <div class="now-name">{{ cleanText(spotlightTrack.name) }}</div>
        <div class="now-sub">
          {{ formatArtists(spotlightTrack.singer) || '未知艺术家' }}
          <template v-if="spotlightDeviceName"> · {{ spotlightDeviceName }}</template>
        </div>
      </div>
      <div v-if="castSessionCards.length > 1" class="now-dots" aria-hidden="true">
        <span
          v-for="(s, i) in castSessionCards"
          :key="s.udn"
          class="now-dot"
          :class="{ active: i === spotlightIndex }"
        />
      </div>
    </div>

    <p v-if="error" class="cast-err">{{ error }}</p>

    <div v-if="showQueue && hasDlnaCastActivity" class="queue-panel-body">
      <div
        v-if="activeCastDevice"
        class="dev-row active cast-device-bar"
        role="button"
        tabindex="0"
        @click="toggleCastQueue"
        @keydown.enter.prevent="toggleCastQueue"
      >
        <span class="dev-meta">
          <span class="queue-name">{{ activeCastDevice.name }}</span>
          <span class="dev-sub casting-hint">
            {{ dlnaCastingUdn ? '本机跟投中' : '服务器投送中' }}
          </span>
        </span>
        <span class="dev-row-actions">
          <button
            type="button"
            class="dev-action-btn"
            @click.stop="toggleCastQueue"
          >收起</button>
          <button
            type="button"
            class="dev-action-btn danger"
            :disabled="stoppingUdn === activeCastDevice.udn"
            @click.stop="stopOneDevice(activeCastDevice)"
          >{{ stoppingUdn === activeCastDevice.udn ? '停止中…' : '停止' }}</button>
        </span>
      </div>
      <div class="queue-panel-title">
        当前列表 <em>{{ castQueueEntries.length }}</em>
        <button
          type="button"
          class="queue-mode"
          :disabled="modeBusy"
          :title="'点击切换：列表循环 → 顺序播放 → 随机播放 → 单曲循环'"
          @click="onCycleCastPlayMode"
        >{{ castQueueModeLabel }}</button>
      </div>
      <div v-if="castQueueEntries.length" class="cast-queue-list">
        <button
          v-for="(entry, i) in castQueueEntries"
          :key="entry.key || i"
          type="button"
          class="cast-queue-item"
          :class="{ active: i === castQueueIndex, busy: queueJumpBusy === i }"
          :disabled="queueJumpBusy !== -1"
          :title="i === castQueueIndex ? '正在播放' : '点击投送到此曲'"
          @click="onCastQueueItemClick(i)"
        >
          <span class="cast-queue-idx">{{ queueJumpBusy === i ? '…' : (i === castQueueIndex ? '▶' : i + 1) }}</span>
          <div class="cast-queue-info">
            <div class="queue-name">{{ cleanText(entry.item?.name) }}</div>
            <div class="dev-sub">{{ formatArtists(entry.item?.singer) }}</div>
          </div>
        </button>
      </div>
      <div v-else class="cast-empty soft">列表为空</div>
    </div>

    <template v-else>
      <div v-if="displayDevices.length" class="queue-list">
        <div
          v-for="d in displayDevices"
          :key="d.udn"
          class="queue-item dev-row"
          :class="{ active: isDlnaCastingUdn(d.udn) }"
        >
          <button
            type="button"
            class="dev-row-main"
            :disabled="playingUdn === d.udn"
            @click="onDeviceClick(d)"
          >
            <span class="dev-meta">
              <span class="queue-name">{{ d.name }}</span>
              <span v-if="dlnaCastingUdn === d.udn" class="dev-sub casting-hint">本机跟投中</span>
              <span v-else-if="isDlnaCastingUdn(d.udn)" class="dev-sub casting-hint">服务器投送中</span>
              <span v-else-if="d.kind === 'app'" class="dev-sub">应用接收端 · 建议投系统电视</span>
              <span v-else-if="d.host" class="dev-sub">{{ d.host }}</span>
              <span v-else-if="d._sticky" class="dev-sub">当前投屏设备</span>
            </span>
          </button>
          <span class="dev-row-actions">
            <template v-if="isDlnaCastingUdn(d.udn)">
              <button
                type="button"
                class="dev-action-btn"
                @click="toggleCastQueueFor(d.udn)"
              >当前列表</button>
              <button
                type="button"
                class="dev-action-btn danger"
                :disabled="stoppingUdn === d.udn || playingUdn === d.udn"
                @click="stopOneDevice(d)"
              >{{ stoppingUdn === d.udn ? '停止中…' : '停止' }}</button>
            </template>
            <button
              v-else
              type="button"
              class="dev-action-btn accent"
              :disabled="playingUdn === d.udn"
              @click="openDeviceCastConfirm(d)"
            >{{ playingUdn === d.udn ? '投送中…' : '投送' }}</button>
          </span>
        </div>
      </div>
      <div v-else-if="!loading" class="cast-empty">未发现设备</div>
      <div v-if="loading" class="cast-searching">
        <span class="cast-search-dot" />
        正在搜索设备…
      </div>
    </template>

    <Teleport to="body">
      <div
        v-if="showCastConfirm"
        class="modal-overlay cast-confirm-overlay"
        @click.self="!confirmBusy && closeCastConfirm()"
        @keydown.esc.prevent="!confirmBusy && closeCastConfirm()"
      >
        <div class="cast-confirm-modal card" role="dialog" aria-modal="true" aria-labelledby="cast-confirm-title">
          <h3 id="cast-confirm-title">{{ confirmTitle }}</h3>
          <p class="cast-confirm-text">{{ confirmMessage }}</p>

          <div v-if="confirmStep === 'device'" class="cast-confirm-actions">
            <button
              v-for="d in selectableDevices"
              :key="d.udn"
              type="button"
              class="btn-ghost btn-sm cast-confirm-device"
              :class="{ active: confirmTarget?.udn === d.udn }"
              :disabled="confirmBusy"
              @click="selectConfirmDevice(d)"
            >
              <span class="cast-confirm-device-name">{{ d.name }}</span>
              <span v-if="isDlnaCastingUdn(d.udn)" class="cast-confirm-device-tag">投屏中</span>
            </button>
            <button
              type="button"
              class="btn-ghost btn-sm cast-confirm-cancel"
              :disabled="confirmBusy"
              @click="closeCastConfirm"
            >取消</button>
          </div>

          <div v-else class="cast-confirm-actions">
            <template v-if="confirmContentMode === 'mirror'">
              <button
                type="button"
                class="btn-primary btn-sm"
                :disabled="confirmBusy || !currentPlaying"
                @click="confirmCastAction('replace')"
              >{{ confirmBusy === 'replace' ? '投送中…' : '投送当前播放' }}</button>
              <button
                type="button"
                class="btn-ghost btn-sm"
                :disabled="confirmBusy"
                @click="confirmCastAction('mirror-cast')"
              >{{ confirmBusy === 'mirror-cast' ? '投送中…' : `投送「${castingDeviceLabel}」上的列表` }}</button>
            </template>
            <template v-else>
              <button
                type="button"
                class="btn-primary btn-sm"
                :disabled="confirmBusy || !currentPlaying"
                @click="confirmCastAction('replace')"
              >{{ confirmBusy === 'replace' ? '投送中…' : '投送当前列表播放' }}</button>
              <button
                type="button"
                class="btn-ghost btn-sm"
                :disabled="confirmBusy || !currentPlaying"
                @click="confirmCastAction('insert-resume')"
              >{{ confirmBusy === 'insert-resume' ? '投送中…' : '播放当前歌曲后接着播放之前的列表' }}</button>
            </template>
            <button
              v-if="confirmCanBack"
              type="button"
              class="btn-ghost btn-sm"
              :disabled="confirmBusy"
              @click="confirmStep = 'device'"
            >返回选设备</button>
            <button
              type="button"
              class="btn-ghost btn-sm cast-confirm-cancel"
              :disabled="confirmBusy"
              @click="closeCastConfirm"
            >取消</button>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<script setup>
import { computed, onUnmounted, ref, watch } from 'vue'
import { api } from '../api.js'
import {
  currentPlaying,
  coverUrl,
  getCurrentPlayStreamRel,
  dlnaCastingUdn,
  dlnaCastingDeviceName,
  dlnaServerCast,
  hasDlnaCastActivity,
  isDlnaCastingUdn,
  pushPlayingToDlna,
  pushCastSessionToDlna,
  stopDlnaCast,
  stopDlnaCastOnDevice,
  playQueue,
  currentQueueIndex,
  playMode,
  castPlayModeLabelOf,
  cycleCastPlayMode,
  playCastQueueAt,
} from '../stores/player.js'
import { showToast } from '../stores/toast.js'
import { cleanText, formatArtists } from '../utils/text.js'
import CastIcon from './CastIcon.vue'

const props = defineProps({
  open: { type: Boolean, default: false },
})
const emit = defineEmits(['close'])

const devices = ref([])
const loading = ref(false)
const error = ref('')
const playingUdn = ref('')
const stoppingUdn = ref('')
const showQueue = ref(false)
const showCastConfirm = ref(false)
/** @type {import('vue').Ref<'device' | 'content'>} */
const confirmStep = ref('content')
/** @type {import('vue').Ref<'current' | 'device'>} */
const confirmOrigin = ref('current')
const confirmTarget = ref(null)
/** @type {import('vue').Ref<false | 'replace' | 'insert-resume' | 'mirror-cast'>} */
const confirmBusy = ref(false)
const spotlightIndex = ref(0)
let spotlightTimer = 0
const SPOTLIGHT_MS = 5000

const activeCastUdn = computed(() => (
  dlnaCastingUdn.value || dlnaServerCast.value?.udn || ''
))

const castingUdns = computed(() => {
  const list = Array.isArray(dlnaServerCast.value?.udns) ? dlnaServerCast.value.udns.filter(Boolean) : []
  if (list.length) return list
  const one = activeCastUdn.value
  return one ? [one] : []
})

function deviceNameOf(udn) {
  const id = String(udn || '')
  if (!id) return '投屏设备'
  const hit = devices.value.find((d) => d.udn === id)
  if (hit?.name) return hit.name
  if (id === dlnaCastingUdn.value && dlnaCastingDeviceName.value) return dlnaCastingDeviceName.value
  if (id === dlnaServerCast.value?.udn && dlnaServerCast.value?.deviceName) {
    return dlnaServerCast.value.deviceName
  }
  return '投屏设备'
}

/** 各投屏设备当前曲卡片（用于顶部轮播） */
const castSessionCards = computed(() => {
  const sessions = Array.isArray(dlnaServerCast.value?.sessions)
    ? dlnaServerCast.value.sessions.filter((s) => s?.udn)
    : []
  if (sessions.length) {
    return sessions.map((s) => ({
      udn: s.udn,
      item: s.item || null,
      paused: Boolean(s.paused),
      queue: Array.isArray(s.queue) ? s.queue : [],
      index: Number(s.index) || 0,
      playMode: s.playMode || '',
      deviceName: deviceNameOf(s.udn),
    }))
  }
  // 兼容旧数据：只有主会话
  if (dlnaServerCast.value?.active && dlnaServerCast.value?.udn) {
    return [{
      udn: dlnaServerCast.value.udn,
      item: dlnaServerCast.value.item || null,
      paused: Boolean(dlnaServerCast.value.paused),
      queue: Array.isArray(dlnaServerCast.value.queue) ? dlnaServerCast.value.queue : [],
      index: Number(dlnaServerCast.value.index) || 0,
      playMode: dlnaServerCast.value.playMode || '',
      deviceName: deviceNameOf(dlnaServerCast.value.udn),
    }]
  }
  if (dlnaCastingUdn.value && currentPlaying.value) {
    return [{
      udn: dlnaCastingUdn.value,
      item: currentPlaying.value,
      paused: false,
      queue: playQueue.value || [],
      index: currentQueueIndex.value || 0,
      playMode: '',
      deviceName: deviceNameOf(dlnaCastingUdn.value),
    }]
  }
  return []
})

const spotlightCard = computed(() => {
  const list = castSessionCards.value
  if (!list.length) return null
  const i = ((spotlightIndex.value % list.length) + list.length) % list.length
  return list[i]
})

const spotlightTrack = computed(() => spotlightCard.value?.item || null)

const spotlightCover = computed(() => {
  const t = spotlightTrack.value
  if (!t) return ''
  // 轮播封面只用会话里的图，避免串到本机试听 coverUrl
  const pic = String(t?.picUrl || t?.img || '').trim()
  return pic && !pic.startsWith('blob:') ? pic : ''
})

const spotlightDeviceName = computed(() => spotlightCard.value?.deviceName || '')

const castingDeviceLabel = computed(() => {
  if (dlnaCastingDeviceName.value) return dlnaCastingDeviceName.value
  if (dlnaServerCast.value?.deviceName) return dlnaServerCast.value.deviceName
  return deviceNameOf(activeCastUdn.value)
})

const activeCastDevice = computed(() => {
  const udn = activeCastUdn.value
  if (!udn) return null
  return displayDevices.value.find((d) => d.udn === udn)
    || { udn, name: castingDeviceLabel.value || '投屏设备', host: '' }
})

/** 优先展示当前聚焦设备 / 打开列表的那台设备队列 */
const castQueueEntries = computed(() => {
  const udn = activeCastUdn.value
  const card = castSessionCards.value.find((s) => s.udn === udn) || spotlightCard.value
  if (card && Array.isArray(card.queue) && card.queue.length) return card.queue
  const serverQ = Array.isArray(dlnaServerCast.value?.queue) ? dlnaServerCast.value.queue : []
  if (serverQ.length) return serverQ
  if (dlnaCastingUdn.value) return playQueue.value || []
  return []
})

const castQueueIndex = computed(() => {
  const udn = activeCastUdn.value
  const card = castSessionCards.value.find((s) => s.udn === udn) || spotlightCard.value
  if (card && Array.isArray(card.queue) && card.queue.length) return Number(card.index) || 0
  const serverQ = Array.isArray(dlnaServerCast.value?.queue) ? dlnaServerCast.value.queue : []
  if (serverQ.length || !dlnaCastingUdn.value) {
    return Number(dlnaServerCast.value?.index) || 0
  }
  return currentQueueIndex.value
})

const modeBusy = ref(false)
const queueJumpBusy = ref(-1)

const castQueueModeLabel = computed(() => {
  const udn = activeCastUdn.value
  const card = castSessionCards.value.find((s) => s.udn === udn) || spotlightCard.value
  const mode = card?.playMode || dlnaServerCast.value?.playMode || (dlnaCastingUdn.value ? playMode.value : '')
  return castPlayModeLabelOf(mode || 'list')
})

async function onCycleCastPlayMode() {
  if (modeBusy.value) return
  modeBusy.value = true
  try {
    const next = await cycleCastPlayMode(activeCastUdn.value)
    showToast(`投屏：${castPlayModeLabelOf(next)}`, 'success')
  } catch (e) {
    showToast(e?.message || '切换播放模式失败', 'error')
  } finally {
    modeBusy.value = false
  }
}

async function onCastQueueItemClick(index) {
  if (queueJumpBusy.value !== -1) return
  if (index === castQueueIndex.value) {
    showToast('正在播放此曲', 'info')
    return
  }
  queueJumpBusy.value = index
  try {
    await playCastQueueAt(index, activeCastUdn.value)
    const name = cleanText(castQueueEntries.value[index]?.item?.name) || '已选曲目'
    showToast(`投屏播放：${name}`, 'success')
  } catch (e) {
    showToast(e?.message || '切换曲目失败', 'error')
  } finally {
    queueJumpBusy.value = -1
  }
}

function stopSpotlightRotation() {
  if (spotlightTimer) {
    clearInterval(spotlightTimer)
    spotlightTimer = 0
  }
}

function startSpotlightRotation() {
  stopSpotlightRotation()
  if (!props.open || castSessionCards.value.length <= 1) return
  spotlightTimer = window.setInterval(() => {
    const n = castSessionCards.value.length
    if (n <= 1) {
      stopSpotlightRotation()
      return
    }
    spotlightIndex.value = (spotlightIndex.value + 1) % n
  }, SPOTLIGHT_MS)
}

/** 搜索时也保留当前投屏设备，避免列表被清空看起来像「没设备」 */
const displayDevices = computed(() => {
  const list = Array.isArray(devices.value) ? [...devices.value] : []
  for (const udn of castingUdns.value) {
    if (!udn || list.some((d) => d.udn === udn)) continue
    const name = udn === activeCastUdn.value
      ? (castingDeviceLabel.value || '当前投屏设备')
      : '投屏设备'
    list.unshift({
      udn,
      name,
      host: '',
      _sticky: true,
    })
  }
  return list
})

async function refreshServerCastInfo(preferredUdn = '') {
  // 拉会话（含投送列表），保证展示的是电视正在播的歌/队列
  try {
    const s = await api.dlna.getSession({
      queue: true,
      ...(preferredUdn ? { udn: preferredUdn } : {}),
    })
    const sessions = Array.isArray(s?.sessions) ? s.sessions.filter((x) => x?.udn) : []
    const udns = Array.isArray(s?.udns)
      ? s.udns.filter(Boolean)
      : sessions.map((x) => x.udn).filter(Boolean)
    if ((!s?.active || !s.udn) && !udns.length) {
      if (!dlnaCastingUdn.value) {
        dlnaServerCast.value = {
          active: false, udn: '', udns: [], sessions: [], deviceName: '', item: null, paused: false, queue: [], index: 0, playMode: '',
        }
      }
      return
    }
    const remembered = (() => {
      try { return String(localStorage.getItem('lemon.dlnaCastDeviceName') || '').trim() } catch { return '' }
    })()
    const primaryUdn = preferredUdn && udns.includes(preferredUdn)
      ? preferredUdn
      : (s.udn || udns[0] || '')
    const primarySession = sessions.find((x) => x?.udn === primaryUdn) || s
    dlnaServerCast.value = {
      active: true,
      udn: primaryUdn,
      udns: udns.length ? udns : (primaryUdn ? [primaryUdn] : []),
      sessions: sessions.length
        ? sessions
        : [{
            udn: primaryUdn,
            item: primarySession?.item || s.item || null,
            paused: Boolean(primarySession?.paused ?? s.paused),
            queue: Array.isArray(primarySession?.queue) ? primarySession.queue : (s.queue || []),
            index: Number(primarySession?.index ?? s.index) || 0,
            playMode: primarySession?.playMode || s.playMode || '',
          }],
      deviceName: remembered
        || deviceNameOf(primaryUdn)
        || dlnaServerCast.value?.deviceName
        || '投屏设备',
      item: primarySession?.item || s.item || dlnaServerCast.value?.item || null,
      paused: Boolean(primarySession?.paused ?? s.paused),
      queue: Array.isArray(primarySession?.queue)
        ? primarySession.queue
        : (Array.isArray(s.queue) ? s.queue : (dlnaServerCast.value?.queue || [])),
      index: Number.isFinite(Number(primarySession?.index ?? s.index))
        ? Number(primarySession?.index ?? s.index)
        : (dlnaServerCast.value?.index || 0),
      playMode: primarySession?.playMode || s.playMode || dlnaServerCast.value?.playMode || '',
    }
  } catch {}
}

async function toggleCastQueue() {
  if (showQueue.value) {
    showQueue.value = false
    startSpotlightRotation()
    return
  }
  await refreshServerCastInfo()
  showQueue.value = true
  stopSpotlightRotation()
}

async function toggleCastQueueFor(udn) {
  if (showQueue.value && activeCastUdn.value === udn) {
    showQueue.value = false
    startSpotlightRotation()
    return
  }
  const idx = castSessionCards.value.findIndex((s) => s.udn === udn)
  if (idx >= 0) spotlightIndex.value = idx
  await refreshServerCastInfo(udn)
  showQueue.value = true
  stopSpotlightRotation()
}

async function search(refresh = false) {
  loading.value = true
  error.value = ''
  try {
    await refreshServerCastInfo()
    const res = await api.dlna.devices(refresh)
    devices.value = res.data || []
    const hit = devices.value.find((d) => d.udn === activeCastUdn.value)
    if (hit?.name) {
      if (dlnaCastingUdn.value) {
        dlnaCastingDeviceName.value = hit.name
      }
      if (dlnaServerCast.value?.active) {
        dlnaServerCast.value = { ...dlnaServerCast.value, deviceName: hit.name }
      }
      try { localStorage.setItem('lemon.dlnaCastDeviceName', hit.name) } catch {}
    }
  } catch (e) {
    error.value = e.message || '搜索失败'
  } finally {
    loading.value = false
  }
}

async function onDeviceClick(device) {
  // 本机跟投 / 观察投屏：点当前投屏中的设备看列表
  if (isDlnaCastingUdn(device.udn)) {
    await toggleCastQueueFor(device.udn)
    return
  }
  openDeviceCastConfirm(device)
}

const selectableDevices = computed(() => {
  const list = Array.isArray(displayDevices.value) ? displayDevices.value : []
  return list.filter((d) => d?.udn)
})

/** 投往其它设备且已有投屏时：选「当前播放」或「投屏中列表」 */
const confirmContentMode = computed(() => {
  if (confirmOrigin.value !== 'device') return 'local'
  const targetUdn = confirmTarget.value?.udn
  if (!targetUdn || !hasDlnaCastActivity.value) return 'local'
  // 目标本身已在投屏中 → 走本机列表选项；否则可镜像现有投屏列表
  if (isDlnaCastingUdn(targetUdn)) return 'local'
  return 'mirror'
})

const confirmCanBack = computed(() => (
  confirmOrigin.value === 'current' && selectableDevices.value.length > 1
))

const confirmTitle = computed(() => {
  if (confirmStep.value === 'device') return '选择投屏设备'
  if (confirmContentMode.value === 'mirror') return '选择投送内容'
  return '投送当前播放'
})

const confirmMessage = computed(() => {
  if (confirmStep.value === 'device') {
    return '请先选择要投送的设备，再选择播放内容'
  }
  const name = confirmTarget.value?.name || '目标设备'
  if (confirmContentMode.value === 'mirror') {
    return `将投送到「${name}」。确认后目标设备上的歌曲会被切换`
  }
  return `将投送到「${name}」。确认投送后歌曲会被切换`
})

async function castTo(device, queueMode = 'replace') {
  const t = currentPlaying.value
  if (!t) {
    error.value = '当前没有正在播放的内容'
    return
  }
  playingUdn.value = device.udn
  error.value = ''
  showQueue.value = false
  try {
    const pic = String(t.picUrl || t.img || coverUrl.value || '').trim()
    await pushPlayingToDlna(device.udn, {
      streamRel: getCurrentPlayStreamRel() || undefined,
      picUrl: pic && !pic.startsWith('blob:') ? pic : undefined,
      deviceName: device.name,
      host: device.host,
      queueMode,
    })
  } catch (e) {
    error.value = e.message || '投送失败'
    throw e
  } finally {
    playingUdn.value = ''
  }
}

async function castMirrorSession(device) {
  playingUdn.value = device.udn
  error.value = ''
  showQueue.value = false
  try {
    await refreshServerCastInfo()
    await pushCastSessionToDlna(device.udn, {
      deviceName: device.name,
      host: device.host,
    })
  } catch (e) {
    error.value = e.message || '投送失败'
    throw e
  } finally {
    playingUdn.value = ''
  }
}

function openCastWizard({ origin = 'current', device = null } = {}) {
  confirmOrigin.value = origin
  confirmBusy.value = false
  error.value = ''

  if (origin === 'device' && device) {
    confirmTarget.value = device
    confirmStep.value = 'content'
    showCastConfirm.value = true
    return
  }

  // 投送当前播放：多设备先选设备，再选播放内容
  if (!currentPlaying.value) {
    error.value = '当前没有正在播放的内容'
    return
  }
  const list = selectableDevices.value
  if (!list.length) {
    error.value = '请先搜索并选择投屏设备'
    return
  }
  if (list.length === 1) {
    confirmTarget.value = list[0]
    confirmStep.value = 'content'
  } else {
    confirmTarget.value = null
    confirmStep.value = 'device'
  }
  showCastConfirm.value = true
}

function openCastCurrentConfirm() {
  openCastWizard({ origin: 'current' })
}

function openDeviceCastConfirm(device) {
  if (!currentPlaying.value) {
    error.value = '当前没有正在播放的内容'
    return
  }
  // 后台没有投屏：点「投送」直接推当前列表，不弹确认
  if (!hasDlnaCastActivity.value) {
    castTo(device, 'replace')
    return
  }
  // 已有投屏且投往其它设备：再选「当前播放」或「投屏中列表」；其它设备继续播
  if (device?.udn && !isDlnaCastingUdn(device.udn)) {
    openCastWizard({ origin: 'device', device })
    return
  }
  castTo(device, 'replace')
}

function selectConfirmDevice(device) {
  confirmTarget.value = device
  confirmStep.value = 'content'
}

function closeCastConfirm() {
  if (confirmBusy.value) return
  showCastConfirm.value = false
  confirmTarget.value = null
  confirmStep.value = 'content'
}

async function confirmCastAction(action) {
  const device = confirmTarget.value
  if (!device?.udn) {
    error.value = '请先选择投屏设备'
    confirmStep.value = 'device'
    return
  }
  confirmBusy.value = action
  try {
    if (action === 'mirror-cast') {
      await castMirrorSession(device)
    } else {
      await castTo(device, action)
    }
    showCastConfirm.value = false
    confirmTarget.value = null
  } catch {
    // error 已写入
  } finally {
    confirmBusy.value = false
  }
}

async function stopCast() {
  if (!hasDlnaCastActivity.value) return
  showQueue.value = false
  try {
    await stopDlnaCast()
  } catch (e) {
    error.value = e.message || '停止失败'
  }
}

async function stopOneDevice(device) {
  const udn = device?.udn
  if (!udn || !isDlnaCastingUdn(udn)) return
  stoppingUdn.value = udn
  error.value = ''
  try {
    await stopDlnaCastOnDevice(udn)
    if (showQueue.value && activeCastUdn.value === udn) {
      showQueue.value = false
    }
    if (!hasDlnaCastActivity.value) showQueue.value = false
  } catch (e) {
    error.value = e.message || '停止失败'
  } finally {
    stoppingUdn.value = ''
  }
}

watch(() => props.open, (v) => {
  if (v) {
    showQueue.value = false
    showCastConfirm.value = false
    spotlightIndex.value = 0
    search(true)
    startSpotlightRotation()
  } else {
    showCastConfirm.value = false
    stopSpotlightRotation()
  }
}, { immediate: true })

watch(dlnaCastingUdn, (v) => {
  if (!v) showQueue.value = false
})
watch(hasDlnaCastActivity, (v) => {
  if (!v) {
    showQueue.value = false
    stopSpotlightRotation()
    spotlightIndex.value = 0
  } else if (props.open) {
    startSpotlightRotation()
  }
})
watch(castSessionCards, (list) => {
  if (!list.length) {
    spotlightIndex.value = 0
    stopSpotlightRotation()
    return
  }
  if (spotlightIndex.value >= list.length) spotlightIndex.value = 0
  if (props.open) startSpotlightRotation()
})

onUnmounted(() => {
  stopSpotlightRotation()
})
</script>

<style scoped>
.cast-inner {
  display: flex;
  flex-direction: column;
  min-height: 280px;
  height: 100%;
  max-height: inherit;
}
.queue-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 14px;
  border-bottom: 1px solid var(--border-light);
  background: var(--bg-elevated);
  gap: 8px;
  flex-shrink: 0;
}
.queue-title {
  font-size: 14px;
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  gap: 8px;
}
.queue-header-actions { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }
.btn-icon {
  background: none;
  border: none;
  color: var(--text-muted);
  font-size: 18px;
  padding: 0 4px;
  line-height: 1;
  cursor: pointer;
}
.btn-icon:hover { color: var(--text); }

.server-cast-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 14px;
  font-size: 12px;
  line-height: 1.45;
  color: var(--accent);
  background: transparent;
  flex-shrink: 0;
  font-weight: 600;
}
.now-cast-btn {
  flex-shrink: 0;
  padding: 4px 10px;
  font-size: 12px;
  white-space: nowrap;
  font-weight: 600;
}
.cast-confirm-overlay {
  position: fixed;
  inset: 0;
  z-index: 12100;
  background: rgba(0, 0, 0, 0.55);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
}
.cast-confirm-modal {
  width: min(400px, 100%);
  padding: 18px 20px;
  background: var(--bg-elevated);
  border: 1px solid var(--border-light);
  border-radius: 12px;
  box-shadow: 0 12px 40px rgba(0, 0, 0, 0.25);
}
.cast-confirm-modal h3 {
  margin: 0 0 10px;
  font-size: 17px;
  line-height: 1.35;
  color: var(--text);
}
.cast-confirm-text {
  margin: 0 0 16px;
  font-size: 14px;
  line-height: 1.6;
  color: var(--text-secondary);
}
.cast-confirm-actions {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.cast-confirm-actions .btn-sm {
  width: 100%;
  justify-content: center;
  min-height: 40px;
  white-space: normal;
  line-height: 1.35;
  padding: 10px 12px;
}
.cast-confirm-device {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  text-align: left;
}
.cast-confirm-device.active {
  border-color: var(--accent);
  color: var(--accent);
}
.cast-confirm-device-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.cast-confirm-device-tag {
  flex-shrink: 0;
  font-size: 11px;
  color: var(--accent);
}
.cast-confirm-cancel {
  margin-top: 2px;
  opacity: 0.85;
}
@media (max-width: 768px) {
  .cast-confirm-overlay {
    align-items: flex-end;
    padding: 0;
  }
  .cast-confirm-modal {
    width: 100%;
    max-width: 100%;
    border-radius: 16px 16px 0 0;
    border-bottom: none;
    padding: 16px 16px calc(14px + env(safe-area-inset-bottom, 0px));
  }
}
.now-playing {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 14px;
  border-bottom: 1px solid var(--border-light);
  background: var(--bg-elevated);
  flex-shrink: 0;
  transition: opacity 0.25s ease;
}
.now-dots {
  display: flex;
  flex-direction: column;
  gap: 5px;
  flex-shrink: 0;
  padding-left: 2px;
}
.now-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: color-mix(in srgb, var(--text) 22%, transparent);
}
.now-dot.active {
  background: var(--accent);
}
.now-cover {
  width: 40px;
  height: 40px;
  border-radius: 6px;
  object-fit: cover;
  background: var(--bg-input);
  flex-shrink: 0;
}
.now-meta { min-width: 0; flex: 1; }
.now-name {
  font-size: 13px;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.now-sub {
  margin-top: 2px;
  font-size: 11px;
  color: var(--text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.now-queue-btn {
  flex-shrink: 0;
  padding: 4px 10px;
  font-size: 12px;
  white-space: nowrap;
}
.dev-row-actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}
.dev-action-btn {
  flex-shrink: 0;
  margin: 0;
  padding: 5px 10px;
  min-height: 28px;
  border-radius: 7px;
  border: 1px solid var(--border);
  background: var(--bg-input, color-mix(in srgb, var(--text) 6%, transparent));
  color: var(--text-secondary);
  font-size: 12px;
  font-weight: 500;
  line-height: 1.2;
  white-space: nowrap;
  cursor: pointer;
}
.dev-action-btn:hover:not(:disabled) {
  background: var(--bg-hover);
  color: var(--text);
  border-color: var(--border);
}
.dev-action-btn:disabled {
  opacity: 0.55;
  cursor: wait;
}
.dev-action-btn.accent {
  border-color: color-mix(in srgb, var(--accent) 45%, var(--border));
  background: var(--accent-muted, color-mix(in srgb, var(--accent) 16%, transparent));
  color: var(--accent);
  font-weight: 600;
}
.dev-action-btn.accent:hover:not(:disabled) {
  border-color: var(--accent);
  color: var(--accent);
  background: color-mix(in srgb, var(--accent) 22%, transparent);
}
.dev-action-btn.danger {
  border-color: color-mix(in srgb, var(--danger, #ef4444) 40%, var(--border));
  background: color-mix(in srgb, var(--danger, #ef4444) 10%, transparent);
  color: var(--danger, #ef4444);
  font-weight: 600;
}
.dev-action-btn.danger:hover:not(:disabled) {
  border-color: var(--danger, #ef4444);
  background: color-mix(in srgb, var(--danger, #ef4444) 16%, transparent);
  color: var(--danger, #ef4444);
}

.cast-empty {
  margin: 0;
  flex: 1;
  min-height: 160px;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px 14px;
  font-size: 12px;
  color: var(--text-muted);
  line-height: 1.5;
}
.cast-empty.soft { min-height: 80px; flex: 0; }
.cast-err {
  margin: 0;
  padding: 8px 14px;
  font-size: 12px;
  color: var(--danger, #ef4444);
  flex-shrink: 0;
}
.cast-searching {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 12px 14px;
  font-size: 12px;
  color: var(--text-muted);
  border-top: 1px solid var(--border-light);
  flex-shrink: 0;
}
.cast-search-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--accent);
  animation: cast-pulse 1.1s ease-in-out infinite;
}
@keyframes cast-pulse {
  0%, 100% { opacity: 0.35; transform: scale(0.85); }
  50% { opacity: 1; transform: scale(1); }
}

.queue-list {
  overflow-y: auto;
  flex: 1;
  min-height: 140px;
}
.dev-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  border: 0;
  border-bottom: 1px solid var(--border-light);
  background: transparent;
  color: inherit;
  padding: 10px 14px;
  border-radius: 0;
  text-align: left;
  box-sizing: border-box;
  gap: 8px;
}
.dev-row:hover { background: var(--bg-hover); }
.dev-row.active { background: var(--accent-muted); }
.cast-device-bar {
  cursor: pointer;
  flex-shrink: 0;
}
.dev-row-main {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  border: 0;
  background: transparent;
  color: inherit;
  padding: 0;
  margin: 0;
  cursor: pointer;
  text-align: left;
}
.dev-row-main:disabled { opacity: 0.7; cursor: wait; }
.dev-meta {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding-right: 4px;
}
.queue-name {
  font-size: 13px;
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dev-sub {
  font-size: 11px;
  color: var(--text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.casting-hint { color: var(--accent); }

.queue-panel-body {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
}
.queue-panel-title {
  padding: 8px 14px;
  font-size: 12px;
  font-weight: 600;
  color: var(--text-muted);
  border-bottom: 1px solid var(--border-light);
  display: flex;
  align-items: center;
  gap: 6px;
}
.queue-panel-title em {
  font-style: normal;
  color: var(--text);
  font-weight: 500;
}
.queue-mode {
  margin-left: auto;
  margin-right: 0;
  padding: 2px 8px;
  border: 0;
  border-radius: 999px;
  background: color-mix(in srgb, var(--accent) 12%, transparent);
  color: var(--accent);
  font: inherit;
  font-weight: 500;
  cursor: pointer;
}
.queue-mode:hover:not(:disabled) {
  background: color-mix(in srgb, var(--accent) 22%, transparent);
}
.queue-mode:disabled {
  opacity: 0.55;
  cursor: wait;
}
.cast-queue-list {
  overflow-y: auto;
  flex: 1;
  min-height: 160px;
}
.cast-queue-item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  margin: 0;
  padding: 9px 14px;
  border: 0;
  border-bottom: 1px solid var(--border-light);
  background: transparent;
  color: inherit;
  text-align: left;
  font: inherit;
  cursor: pointer;
}
.cast-queue-item:hover:not(:disabled) { background: color-mix(in srgb, var(--accent) 8%, transparent); }
.cast-queue-item.active { background: var(--accent-muted); }
.cast-queue-item:disabled { cursor: wait; opacity: 0.72; }
.cast-queue-item.busy { opacity: 1; }
.cast-queue-idx {
  width: 22px;
  text-align: center;
  font-size: 11px;
  color: var(--text-muted);
  flex-shrink: 0;
}
.cast-queue-item.active .cast-queue-idx { color: var(--accent); }
.cast-queue-info { min-width: 0; flex: 1; }
</style>
