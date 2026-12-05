import { hasCapability } from './capabilityRegistry.js'

export function pluginCapabilityDenied(capabilityId, message) {
  const err = new Error(message || `能力未启用：${capabilityId}`)
  err.status = 403
  err.code = 'PLUGIN_CAPABILITY_DISABLED'
  err.capabilityId = capabilityId
  return err
}

export function assertPluginCapability(capabilityId, message) {
  if (hasCapability(capabilityId)) return
  throw pluginCapabilityDenied(capabilityId, message)
}

/** Express 中间件：缺能力则 403 */
export function requirePluginCapability(capabilityId, message) {
  return (_req, res, next) => {
    if (hasCapability(capabilityId)) return next()
    return res.status(403).json({
      error: message || `请先在插件商店启用相关插件（${capabilityId}）`,
      code: 'PLUGIN_CAPABILITY_DISABLED',
      capabilityId,
    })
  }
}
