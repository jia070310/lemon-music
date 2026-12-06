/**
 * 插件前端页：由核心 PluginPageHost 加载。
 * @param {typeof import('vue')} Vue
 * @param {{ request: Function, route: any, router: any, compile: Function }} host
 */
export function definePage(Vue, host) {
  const { onMounted, ref } = Vue
  const { request, compile } = host
  const API = '/plugins/ext/com.example.hello-ui'

  return {
    name: 'PluginHelloUi',
    setup() {
      const ping = ref(null)
      const error = ref('')
      const loading = ref(true)

      onMounted(async () => {
        loading.value = true
        error.value = ''
        try {
          ping.value = await request(`${API}/ping`)
        } catch (e) {
          error.value = e?.message || '请求失败'
        } finally {
          loading.value = false
        }
      })

      return { ping, error, loading }
    },
    template: compile(`
      <div class="hello-ui-page">
        <h2>Hello UI 示例</h2>
        <p class="hint">完整插件：index.js + package.json + lib/ + web/</p>
        <p v-if="loading">加载中…</p>
        <p v-else-if="error" class="err">{{ error }}</p>
        <pre v-else>{{ ping }}</pre>
      </div>
    `),
  }
}
