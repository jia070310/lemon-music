# 柠檬音乐 v1.2.24

## 飞牛入口（对齐 1.2.21 网关）

- 公网 / IPv6 经统一网关 `/app/lemon-music`（无需单独开应用端口）
- 打开方式：`type=url` 系统浏览器（非 iframe 窗口化）
- 监听双栈 `::`；前端 `VITE_BASE=/app/lemon-music/`
- Subsonic / Amcfy 继续用局域网 `IP:端口`

## 本地播放

- 公网本地直出按设置「本地转码」；不静默默认转码
- 优化直出秒开；卡住后再弹窗提示开启转码

## 安装包

- x86：`lemon-music-1.2.24-x86.fpk`
- ARM：`lemon-music-1.2.24-arm.fpk`
