/** 完整插件入口：注册能力 + HTTP 路由 + 前端页 */

export async function activate(api) {
  const { createRouter } = await import('./lib/routes.js')

  api.registerCapabilities({
    apiVersion: 1,
    capabilities: {
      helloUi: {
        kind: 'plugin-owned',
        label: 'Hello UI',
      },
    },
  })

  // 挂到 /api/plugins/com.example.hello-ui/...
  api.registerHttpRouter(createRouter())

  // 侧栏 + 前端路由；entry 相对插件根目录（推荐 web/xxx.js）
  api.registerUi({
    nav: [
      {
        id: 'com.example.hello-ui',
        name: 'Hello UI',
        path: '/hello-ui',
        desc: '完整插件示例页',
        kind: 'plugin',
        order: 90,
      },
    ],
    routes: [
      {
        name: 'PluginHelloUi',
        path: '/hello-ui',
        entry: 'web/page.js',
        styleEntry: 'web/page.css',
        skeleton: 'default',
        order: 90,
      },
    ],
  })

  api.log?.info?.('Hello UI 示例插件已启用')
}

export async function deactivate() {}
