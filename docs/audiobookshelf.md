# Audiobookshelf 兼容（有声书）

柠檬将**已订阅播客**映射为 Audiobookshelf 的 **book（有声书）** 库，供箭头等客户端的「有声书」入口使用。数据与 Web 播客、Subsonic Podcast / 书签共用同一套订阅与进度。

## 还要不要用这条路径？

**多数情况：不必。** 听播客请用同一条 Subsonic / **OpenSubsonic 播客协议**（`getPodcasts` / `getPodcastEpisode` 等），见 [subsonic.md#podcast-api](./subsonic.md#podcast-api)。箭头等客户端的独立播客页应对接该协议，无需 ABS。

本层是实验性兼容：能登录，但进库后常一直转圈（客户端还依赖 ABS 的 Socket.IO，柠檬未实现）。不要为播客单独加 ABS。

若仍要试：添加服务器 → 类型 Audiobookshelf → 地址填柠檬根地址（勿加 `/rest`）→ 柠檬账号登录；Web 端先订阅播客。

## 连接信息

| 项 | 值 |
| --- | --- |
| 服务器地址 | `http://<主机>:7983`（HTTPS 时用 `https://`） |
| 协议 / 类型 | **Audiobookshelf**（勿选 Subsonic） |
| 用户名 | 柠檬登录用户名 |
| 密码 | 柠檬登录密码，或「Subsonic 连接密码」，或 API Key |
| Bearer | 登录后返回的 token；也可用 Subsonic **API Key** |

## 映射关系

| ABS 概念 | 柠檬 |
| --- | --- |
| 媒体库 `柠檬有声书`（`mediaType=book`） | 当前用户全部播客订阅 |
| Library Item（一本书） | 一条播客 RSS（feed） |
| 章节 / tracks | 节目单集 |
| mediaProgress / session sync | `podcast_progress` 续听进度 |
| `/abs/stream/...` | 代理单集音频流 |

## 已实现接口（够用子集）

- 系统：`GET /status`、`GET /ping`、`POST /login`、`POST /logout`
- 用户：`GET /api/authorize`、`GET /api/me`
- 库：`GET /api/libraries`、`…/items`、`…/personalized`、`POST …/scan`
- 条目：`GET /api/items/:id`、封面
- 播放：`POST /api/items/:id/play`、`…/play/:episodeId`、`POST /api/session/:id/sync|close`
- 进度：`GET|PATCH /api/me/progress/...`、`GET /api/me/items-in-progress`
- 流：`GET /abs/stream/:episodeId`（Bearer 或 `?token=`）

`/status` 对外 `serverVersion` 固定为 ABS 兼容版本（≥2.0），避免箭头因柠檬自身 1.x 版本号拒连。

未实现：真实有声书文件盘、用户管理、上传、系列筛选等。

## 与 Subsonic / OpenSubsonic 的关系

- **音乐库 / 歌单 / 网络曲**：Subsonic `/rest`
- **播客（推荐）**：OpenSubsonic 播客接口（[文档](./subsonic.md#podcast-api)）；进度与本层共用 `podcast_progress`
- **有声书专区（仅当客户端强制 ABS）**：本兼容层（须单独加服务器类型）

## 快速自测

```bash
curl -s "http://127.0.0.1:7983/status"
# 应含 "serverVersion":"2.26.0" 且 isInit=true

curl -s -X POST "http://127.0.0.1:7983/login" \
  -H "Content-Type: application/json" \
  -d "{\"username\":\"USER\",\"password\":\"PASS\"}"

curl -s "http://127.0.0.1:7983/api/libraries" -H "Authorization: Bearer TOKEN"
# libraries[0].mediaType 应为 "book"
```

请先在柠檬 Web **播客**里订阅节目；库为空时客户端有声书列表也会是空的。
