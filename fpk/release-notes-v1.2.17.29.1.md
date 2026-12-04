# 柠檬音乐 v1.2.17.29.1

相对 **v1.2.17.29** 的小版本更新。

## 更新内容

### Subsonic / OpenSubsonic
- 修复 `getAlbumList2?type=recent`：按 `recentPlays` / `scrobble` 最近播放，不再误用文件 mtime
- 柠檬自定义扩展 `songLists`：`getNewestSongs`（最近添加歌曲）、`getRecentSongs`（最近播放歌曲）
- 柠檬自定义扩展 `dailyMix`：`getDailyMix`（本地每日推荐，同日同用户稳定）
- `getRecentSongs` / 最近播放专辑支持 Web 侧 `local:路径` 解析；`scrobble` 写入路径 key 与 Web 对齐
- 文档：[docs/subsonic.md#song-lists-api](https://github.com/jia070310/lemon-muisc/blob/main/docs/subsonic.md#song-lists-api)

### 文档
- README 增加赞赏说明与微信赞赏码

## 安装 / 更新

- x86：`lemon-music-1.2.17.29.1-x86.fpk`
- ARM：`lemon-music-1.2.17.29.1-arm.fpk`
