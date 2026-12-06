# 柠檬音乐 v1.2.26

## 本版重点

- **飞牛 App 网关短 token**：偶发首屏 `invalid token` 时自动续期 `/app/token` 并重试（Service Worker + 客户端探测），减少手动刷新
- **关于页二维码**：QQ 群 / 微信赞赏图在统一网关前缀下正确加载（`withBase`）
- 统一网关入口 `/app/lemon-music` + `type=url`（飞牛手机/桌面可开）；服务端口仍供 Subsonic / Amcfy 局域网直连，占用时提示更换
- 延续 1.2.25：关于页检测更新与应用内静默安装

## 安装 / 更新

- x86：`lemon-music-1.2.26-x86.fpk`
- ARM：`lemon-music-1.2.26-arm.fpk`

签名版可在关于页使用「立即更新」静默覆盖安装；若失败请到应用中心手动安装本 FPK。
