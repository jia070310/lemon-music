<template>
  <Teleport to="body">
    <div class="modal-overlay" @click.self="onClose">
      <div class="modal-card">
        <div class="modal-head">
          <h3>选择投屏设备</h3>
          <button type="button" class="btn-ghost btn-sm" @click="onClose">关闭</button>
        </div>

        <p v-if="trackHint" class="track-hint">{{ trackHint }}</p>

        <div v-if="!targets.length" class="empty">
          <p>当前没有投屏设备</p>
        </div>
        <div v-else class="device-pick-list">
          <button
            v-for="d in targets"
            :key="d.udn"
            type="button"
            class="pick-item"
            :disabled="busyUdn === d.udn"
            @click="pick(d)"
          >
            <span class="pick-icon" aria-hidden="true">
              <CastIcon :size="18" />
            </span>
            <span class="pick-body">
              <span class="pick-name">{{ d.name || '投屏设备' }}</span>
              <span v-if="currentTrackLabel(d)" class="pick-sub">正在播放：{{ currentTrackLabel(d) }}</span>
            </span>
            <span class="pick-action">{{ busyUdn === d.udn ? '加入中…' : '加入' }}</span>
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue'
import CastIcon from './CastIcon.vue'
import { api } from '../api.js'
import {
  castDevicePickRequest,
  cancelCastDevicePick,
  confirmCastDevicePick,
  listActiveCastTargets,
} from '../stores/player.js'
import { cleanText } from '../utils/text.js'

const busyUdn = ref('')
const nameOverrides = ref({})

const request = computed(() => castDevicePickRequest.value)

const trackHint = computed(() => {
  const entries = request.value?.entries
  if (Array.isArray(entries) && entries.length > 1) {
    return `将 ${entries.length} 首歌曲加入设备播放列表`
  }
  const name = cleanText(request.value?.item?.name || entries?.[0]?.item?.name || '')
  return name ? `将「${name}」加入设备播放列表` : '选择要加入的投屏设备'
})

const targets = computed(() => {
  const list = listActiveCastTargets()
  return list.map((d) => ({
    ...d,
    name: nameOverrides.value[d.udn] || d.name || '投屏设备',
  }))
})

function currentTrackLabel(d) {
  const name = cleanText(d?.item?.name || '')
  return name || ''
}

function onClose() {
  if (busyUdn.value) return
  cancelCastDevicePick()
}

async function pick(device) {
  if (!device?.udn || busyUdn.value) return
  busyUdn.value = device.udn
  try {
    await confirmCastDevicePick(device.udn)
  } finally {
    busyUdn.value = ''
  }
}

onMounted(async () => {
  try {
    const res = await api.dlna.devices()
    const list = Array.isArray(res?.data) ? res.data : (Array.isArray(res?.devices) ? res.devices : [])
    const map = {}
    for (const d of list) {
      const udn = String(d?.udn || '').trim()
      const name = String(d?.name || '').trim()
      if (udn && name) map[udn] = name
    }
    if (Object.keys(map).length) nameOverrides.value = map
  } catch {}
})
</script>

<style scoped>
.modal-overlay {
  position: fixed;
  inset: 0;
  z-index: 11000;
  background: rgba(0, 0, 0, 0.55);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: max(12px, env(safe-area-inset-top, 0px)) max(12px, env(safe-area-inset-right, 0px)) max(12px, env(safe-area-inset-bottom, 0px)) max(12px, env(safe-area-inset-left, 0px));
}
.modal-card {
  width: min(420px, 100%);
  max-height: min(80vh, 560px);
  display: flex;
  flex-direction: column;
  background: var(--bg-elevated);
  border: 1px solid var(--border-light);
  border-radius: 12px;
  padding: 20px;
}
.modal-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 10px;
}
.modal-head h3 { margin: 0; font-size: 17px; }
.track-hint {
  margin: 0 0 14px;
  font-size: 13px;
  color: var(--text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.device-pick-list {
  flex: 1;
  min-height: 0;
  max-height: 360px;
  overflow: auto;
  border: 1px solid var(--border-light);
  border-radius: 10px;
}
.pick-item {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 14px;
  border: none;
  border-bottom: 1px solid var(--border-light);
  background: transparent;
  color: var(--text);
  text-align: left;
  cursor: pointer;
  transition: background 0.15s ease;
}
.pick-item:last-child { border-bottom: none; }
.pick-item:hover:not(:disabled) { background: var(--bg-hover); }
.pick-item:disabled { opacity: 0.7; cursor: wait; }
.pick-icon {
  width: 34px;
  height: 34px;
  border-radius: 8px;
  background: var(--accent-muted);
  color: var(--accent);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}
.pick-body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.pick-name {
  font-size: 15px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.pick-sub {
  font-size: 12px;
  color: var(--text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.pick-action {
  font-size: 13px;
  color: var(--accent);
  flex-shrink: 0;
}
.empty {
  padding: 28px 12px;
  text-align: center;
  color: var(--text-muted);
  font-size: 14px;
}
.empty p { margin: 0; }

@media (max-width: 768px) {
  .modal-card {
    width: 100%;
    max-height: min(86dvh, 640px);
    border-radius: 16px;
    padding: 16px;
  }
  .pick-item {
    padding: 14px 12px;
    min-height: 52px;
  }
  .pick-icon {
    width: 38px;
    height: 38px;
  }
}
</style>
