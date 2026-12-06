import { ref } from 'vue'
import { api } from '../api.js'

export const hasUpdate = ref(false)

/** 拉取关于页信息；有新版且版本检测开启时展示更新角标 */
export async function checkForUpdate() {
  try {
    const info = await api.about.get()
    hasUpdate.value = Boolean(info?.updateCheckEnabled !== false && info?.updateAvailable)
    return info
  } catch {
    hasUpdate.value = false
    return null
  }
}
