# 柠檬音乐 v1.2.43-9

手机端首屏优化 + 后台自动连播排查加固。

## 首屏白屏 / 卡顿修复

- **文本静态资源 gzip 压缩**：主 JS 1.27MB → 约 405KB、CSS 178KB → 约 28KB（服务端按需 gzip，内存缓存，无新依赖）。
- **构建产物长缓存**：`/assets/*`（文件名带 hash）返回 `Cache-Control: public, max-age=31536000, immutable`，第二次打开直接命中本地缓存；`index.html`、`sw.js`、`manifest.webmanifest` 保持 `no-cache`。
- **Service Worker 对 `/assets/*` 改为缓存优先**：命中即返回，不再每次打开都回源下载主包；页面导航仍网络优先，升级后仍能拿到新壳。
- **首屏骨架**：`index.html` 内置启动画面（logo +「正在加载…」），主包下载/解析期间不再纯白屏；超过 8 秒仍无响应给出「重新加载」按钮。
- **移动端延迟预取主 Tab chunk**：触屏设备延后到首屏渲染后 6 秒再预取，避免与首屏主包/接口抢带宽。
- **缺失的构建产物返回 404**：不再把 `index.html` 当 JS/CSS 返回，避免升级瞬间出现难排查的白屏报错。
- **首次加载更轻**：首屏启动逻辑中移除自动连播热路径上的动态 chunk 加载。

## 后台自动连播（切后台不播下一首）

- 自动连播（`ended` → 下一首）路径移除会阻塞的后台等待：
  - 心情电台模块改为启动时预载，切歌时同步读取，不再在 `ended` 后 `await import()`（后台动态加载 chunk 可能被挂起）。
  - 播放设置未就绪时，自动连播不再等待 `/settings` 网络返回。
- 新增播放诊断事件，便于确认手机后台行为：
  - `track.ended.detected`（是否收到曲终事件、是否 hidden、是否自动连播中）
  - `audio.autoplay-blocked` 增补 `fake-success` / `wait-foreground` / `ready-wait` 阶段
  - 服务端诊断白名单补齐 `track.fallback.session-smooth`、`track.fallback.session-smooth-clear`、`track.weak-pace.detected`

## 说明

- 若后台仍不自动切歌，请在「关于 → 导出运行日志」导出手机端日志：看是否有 `track.ended.detected`（hidden）与 `audio.autoplay-blocked`。前者缺失 = 浏览器在后台不派发 `ended`（属 WebKit 后台挂起限制，需另做媒体层连播方案）；后者出现 = 后台 `play()` 被拦，日志会给出阶段。
