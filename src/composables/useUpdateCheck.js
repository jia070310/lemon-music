import { ref } from 'vue'
import { api } from '../api.js'

export const hasUpdate = ref(false)

/** 拉取关于页信息；版本检测关闭时不展示更新角标 */
export async function checkForUpdate() {
  try {
    const info = await api.about.get()
    hasUpdate.value = Boolean(info?.updateCheckEnabled && info?.updateAvailable)
    return info
  } catch {
    hasUpdate.value = false
    return null
  }
}
