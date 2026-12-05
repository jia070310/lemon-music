# 柠檬音乐 v1.2.23

## 飞牛适配

- 入口改为浏览器打开（`type=url` + 服务端口），不再用桌面 iframe / 统一网关内嵌
- 以 root 运行，固定监听 `0.0.0.0`（局域网 / 公网端口可达），供 Subsonic / Amcfy 等

## 其它

- Subsonic 元数据深链相关能力与设置页说明完善
- 第三方插件页（含 MV）宿主路由与开发态监视修复，避免打开空白/黑屏
- 发版默认走 Actions 签名包；覆盖已有 Release 使用 force

## 安装包

- x86：`lemon-music-1.2.23-x86.fpk`
- ARM：`lemon-music-1.2.23-arm.fpk`
