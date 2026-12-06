import { Router } from 'express'

/**
 * 插件自有 HTTP API。
 * 核心挂载前缀：/api/plugins/<pluginId>/…
 * 前端请求可用相对路径 /plugins/ext/<pluginId>/…（与线上 MV 等包一致）
 */
export function createRouter() {
  const r = Router()
  r.get('/ping', (_req, res) => {
    res.json({ ok: true, from: 'com.example.hello-ui' })
  })
  return r
}
