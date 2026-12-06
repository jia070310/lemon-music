# 柠檬音乐 v1.2.25

## 本版重点

- **恢复应用内更新**（对齐 1.2.21）：关于页可检测公开仓最新版；签名包在飞牛上「立即更新」默认可静默覆盖安装（`maintainer=jia07` + `trim.file.userAccess`；`LEMON_ALLOW_INAPP_UPDATE=0` / `LEMON_UPDATE_CHECK=0` 可关）
- Subsonic：网络 MV（`onlineMv` + 标准 `getVideos` / `getVideoInfo` / `stream?id=om-…`，依赖本机 `community.mv`）
- 手机底栏「插件」：去掉数标，字号/图标与其它 Tab 对齐；弹层对齐「更多」菜单
- MV 播放页：手机端固定高度剧院布局；看 MV 时隐藏底栏播放条
- 飞牛入口：统一网关 `/app/lemon-music` + `type=url` 系统浏览器（延续 1.2.23）

## 安装 / 更新

- x86：`lemon-music-1.2.25-x86.fpk`
- ARM：`lemon-music-1.2.25-arm.fpk`

签名版可在关于页使用「立即更新」静默覆盖安装；若失败请到应用中心手动安装本 FPK。
