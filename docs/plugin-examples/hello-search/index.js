/**
 * 柠檬插件最小示例：只注册 onlineSearch。
 * 规范见 docs/plugin-spec.md · 教程见 docs/plugin-tutorial.md
 * 加载器接线前本文件仅供对照契约，无法在设置里真正导入运行。
 */
export async function activate(api) {
  api.registerCapabilities({
    apiVersion: 1,
    capabilities: {
      onlineSearch: {
        async searchSongs(query) {
          const q = String(query || '').trim()
          if (!q) return { list: [], total: 0 }
          return {
            list: [
              {
                name: `示例：${q}`,
                singer: 'Plugin Demo',
                source: 'demo',
                songmid: 'demo-1',
              },
            ],
            total: 1,
          }
        },
        async searchAlbums() {
          return { list: [], total: 0 }
        },
        async searchPlaylists() {
          return { list: [], total: 0 }
        },
      },
    },
  })
}

export async function deactivate() {}
