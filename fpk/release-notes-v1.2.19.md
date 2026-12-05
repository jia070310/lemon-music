# 柠檬音乐 v1.2.19

## 本版重点

- **OpenSubsonic / Subsonic 补齐**：`getSongsByGenre`；扩展 `sonicSimilarity`（`getSonicSimilarTracks` / `findSonicPath`）、`transcoding`（`getTranscodeDecision` / `getTranscodeStream`）、`topSongsByArtistId`、`apiKeyAuthentication`
- `getOpenSubsonicExtensions` 按协议改为**无需鉴权**；`stream` 支持 `timeOffset` 转码起点（`transcodeOffset`）
- 网络歌单扩展 `onlinePlaylists`：`searchOnlinePlaylists` / `getOnlinePlaylist`；分享 / Now Playing / Play Queue / 用户管理 / 聊天 / Jukebox 等协议能力对齐
- apiKey 冲突鉴权返回 43、无效 key 返回 44
- **应用内静默升级**：规范化 `update/task` 的 `customParameters` / `apiScope`；遇 10030 时自动换载荷重试；错误信息带 RPC 路由便于排查

## 安装 / 更新

- x86：`lemon-music-1.2.19-x86.fpk`
- ARM：`lemon-music-1.2.19-arm.fpk`

签名版可在关于页使用「立即更新」静默覆盖安装；若失败请到应用中心手动安装本 FPK。
