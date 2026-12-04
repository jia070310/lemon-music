import { Router } from 'express'
import express from 'express'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { createRequire } from 'module'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '../..')
const require = createRequire(import.meta.url)

function firstExisting(...paths) {
  return paths.find((p) => p && fs.existsSync(p)) || null
}

function openApiJsonPath() {
  return firstExisting(
    path.join(ROOT, 'docs', 'openapi.json'),
    path.join(__dirname, '..', 'openapi.json'),
    path.join(process.cwd(), 'docs', 'openapi.json'),
  )
}

function openApiYamlPath() {
  return firstExisting(
    path.join(ROOT, 'docs', 'openapi.yaml'),
    path.join(__dirname, '..', 'openapi.yaml'),
    path.join(process.cwd(), 'docs', 'openapi.yaml'),
  )
}

function swaggerUiDistDir() {
  try {
    return path.dirname(require.resolve('swagger-ui-dist/package.json'))
  } catch {
    return firstExisting(
      path.join(ROOT, 'node_modules', 'swagger-ui-dist'),
      path.join(process.cwd(), 'node_modules', 'swagger-ui-dist'),
    )
  }
}

let cachedSpec = null
let cachedMtime = 0
let cachedPath = ''

function readAppVersion() {
  try {
    const pkg = require('../../package.json')
    return pkg.version || '0.0.0'
  } catch {
    return '0.0.0'
  }
}

function loadOpenApiSpec() {
  const appVersion = readAppVersion()
  try {
    const file = openApiJsonPath()
    if (file) {
      const st = fs.statSync(file)
      if (cachedSpec && cachedPath === file && st.mtimeMs === cachedMtime) {
        // 运行时以 package.json 版本为准，避免规格文件未重建时版本滞后
        if (cachedSpec?.info) cachedSpec.info.version = appVersion
        return cachedSpec
      }
      cachedSpec = JSON.parse(fs.readFileSync(file, 'utf8'))
      cachedMtime = st.mtimeMs
      cachedPath = file
      if (cachedSpec?.info) cachedSpec.info.version = appVersion
      return cachedSpec
    }
  } catch (e) {
    console.warn('加载 OpenAPI JSON 失败:', e.message)
  }
  return {
    openapi: '3.1.0',
    info: {
      title: 'Lemon Music Open API',
      version: appVersion,
      description: '规格文件缺失，请确认 docs/openapi.json 已生成',
    },
    paths: {},
  }
}

export function apiVersionHeader(_req, res, next) {
  res.setHeader('X-Lemon-Api-Version', '1')
  next()
}

export function buildApiMeta(req) {
  const proto = req.protocol || 'http'
  const host = req.get('host') || `localhost:${process.env.PORT || 7983}`
  const base = `${proto}://${host}`
  return {
    ok: true,
    name: 'Lemon Music',
    appVersion: readAppVersion(),
    apiVersion: 1,
    openapi: `${base}/api/openapi.json`,
    docs: `${base}/api/docs`,
    ws: `${base.replace(/^http/, 'ws')}/ws`,
    prefixes: ['/api', '/api/v1'],
  }
}

export const openApiPublicRouter = Router()

openApiPublicRouter.get('/', (req, res) => {
  res.json(buildApiMeta(req))
})

openApiPublicRouter.get('/openapi.json', (_req, res) => {
  res.type('application/json').json(loadOpenApiSpec())
})

openApiPublicRouter.get('/openapi.yaml', (_req, res) => {
  const file = openApiYamlPath()
  if (file) {
    res.type('text/yaml').send(fs.readFileSync(file, 'utf8'))
    return
  }
  res.status(404).json({ error: 'openapi.yaml 不存在' })
})

const swaggerDir = swaggerUiDistDir()
if (swaggerDir) {
  // 本地托管，避免依赖 unpkg（国内 / 内网常见空白页）
  openApiPublicRouter.use(
    '/docs/assets',
    express.static(swaggerDir, {
      index: false,
      fallthrough: false,
      maxAge: '7d',
    }),
  )
}

openApiPublicRouter.get('/docs', (_req, res) => {
  const hasAssets = Boolean(swaggerDir)
  const cssHref = hasAssets ? '/api/docs/assets/swagger-ui.css' : 'https://unpkg.com/swagger-ui-dist@5.17.14/swagger-ui.css'
  const jsHref = hasAssets ? '/api/docs/assets/swagger-ui-bundle.js' : 'https://unpkg.com/swagger-ui-dist@5.17.14/swagger-ui-bundle.js'
  res.type('html').send(`<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Lemon Music Open API</title>
  <link rel="stylesheet" href="${cssHref}" />
  <style>
    body{margin:0;background:#fafafa;color:#333;font-family:system-ui,sans-serif}
    .topbar{display:none!important}
    #docs-fallback{display:none;max-width:720px;margin:48px auto;padding:0 20px;line-height:1.6}
    #docs-fallback h1{font-size:20px;margin:0 0 12px}
    #docs-fallback a{color:#0b5fff}
    #docs-fallback code{background:#eee;padding:1px 6px;border-radius:4px}
  </style>
</head>
<body>
  <div id="swagger-ui"></div>
  <div id="docs-fallback">
    <h1>无法加载交互文档界面</h1>
    <p>Swagger UI 资源未加载成功。可直接查看机器可读规格：</p>
    <ul>
      <li><a href="/api/openapi.json">/api/openapi.json</a></li>
      <li><a href="/api/openapi.yaml">/api/openapi.yaml</a></li>
      <li>文字说明见仓库 <code>docs/open-api.md</code></li>
    </ul>
  </div>
  <script src="${jsHref}"></script>
  <script>
    (function () {
      var fallback = document.getElementById('docs-fallback')
      function showFallback() {
        if (fallback) fallback.style.display = 'block'
      }
      if (typeof SwaggerUIBundle !== 'function') {
        showFallback()
        return
      }
      var openapiUrl = location.pathname.replace(/\\/docs\\/?$/, '/openapi.json')
      try {
        window.ui = SwaggerUIBundle({
          url: openapiUrl,
          dom_id: '#swagger-ui',
          deepLinking: true,
          presets: [SwaggerUIBundle.presets.apis],
          layout: 'BaseLayout'
        })
      } catch (e) {
        showFallback()
      }
    })()
  </script>
</body>
</html>`)
})
