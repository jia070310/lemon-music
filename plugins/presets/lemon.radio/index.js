/** 官方预置：电台能力标记（业务路由仍由核心托管，后续再迁实现） */
export async function activate(api) {
  api.registerCapabilities({
    apiVersion: 1,
    capabilities: {
      radio: {
        kind: 'host-backed',
        label: '网络电台',
      },
    },
  })
  api.log.info('电台插件已启用')
}

export async function deactivate() {}
