/** 官方预置：播客能力标记（业务路由仍由核心托管，后续再迁实现） */
export async function activate(api) {
  api.registerCapabilities({
    apiVersion: 1,
    capabilities: {
      podcast: {
        kind: 'host-backed',
        label: '播客',
      },
    },
  })
  api.log.info('播客插件已启用')
}

export async function deactivate() {}
