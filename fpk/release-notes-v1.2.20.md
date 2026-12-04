# 柠檬音乐 v1.2.20

## 本版重点

- **落雪自定义音源环境对齐**：混淆源（如 ikun）在柠檬进程内可过「本地环境检测」，不再因沙箱指纹被服务端退回 gitcode 占位链
- 落雪宿主沙箱：独立 realm、`Function.prototype.toString` 原生伪装、清理 `node:vm` / `evalmachine` 栈帧；去掉非标 `cerumusic` 等 Node 痕迹
- 识别并拒绝 ikun 类占位播放链接，避免「看似成功实则无法播放」

## 安装 / 更新

- x86：`lemon-music-1.2.20-x86.fpk`
- ARM：`lemon-music-1.2.20-arm.fpk`

签名版可在关于页使用「立即更新」静默覆盖安装；若失败请到应用中心手动安装本 FPK。
