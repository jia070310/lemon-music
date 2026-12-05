# 柠檬音乐 v1.2.17.29.4

相对 **v1.2.17.29.3** 的更新（含应用内升级修复）。

## 更新内容

### 应用内在线升级
- 对照 **v1.2.17.29.1** 与 trim-cli：`immediateStart` 表示升级后是否自动启用，不是「是否启动升级任务」
- 提交升级任务后轮询任务状态；失败或长时间无进展会明确报错，不再永久卡在「应用即将重启… / 100%」
- 去掉错误的主动 `process.exit` 与无效 start 探测；仍由应用中心 stop → upgrade → start

### 关于 / 社区
- 关于页展示 **1 群 / 2 群**（群号复制、加群链接、各自二维码）
- 从 README 解析双群信息；二维码按群号分别缓存

### Subsonic / 电台
- `updateInternetRadioStation` / `createInternetRadioStation` 支持封面图 URL（柠檬扩展：`favicon` / `faviconUrl` / `cover` / `coverUrl` / `imageUrl`）
- 文档补充箭头等客户端「编辑电台自定义封面」说明

### 日活
- 客户端心跳默认间隔改为 **30 分钟**（可用 `LEMON_DAU_HEARTBEAT_MS` 调整）

## 若仍卡在旧版「即将重启」

请刷新页面后，用本页 FPK 到 **飞牛应用中心 → 手动安装** 一次；装上本版后，后续应用内更新才会走修复逻辑。

## 安装 / 更新

- x86：`lemon-music-1.2.17.29.4-x86.fpk`
- ARM：`lemon-music-1.2.17.29.4-arm.fpk`
