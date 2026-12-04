# 柠檬音乐 · Lemon Music

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Release](https://img.shields.io/github/v/release/jia070310/lemon-muisc)](https://github.com/jia070310/lemon-muisc/releases)

面向飞牛 NAS、Docker 与自托管的 **Web 音乐工具**：本地音乐库、标签整理、试听播放、播客订阅，并兼容落雪（LX Music）、澜音、MusicFree、BakaMusic 音源插件。浏览器内完成「找歌 → 试听 → 下载 → 整理」；亦可作为 **Subsonic / OpenSubsonic** 服务端，供箭头音乐、Symfonium、Amperfy、Ultrasonic、Flacbox 等客户端连接曲库与播客。

> **空壳软件，不内置任何在线音源与版权曲库。**  
> 搜歌 / 试听 / 下载依赖你自行导入的兼容音源脚本；未导入时仍可使用本地曲库、标签、播放、播客等本地能力。基于落雪音乐修改，与落雪桌面版无官方从属关系。

当前版本见 [Releases](https://github.com/jia070310/lemon-muisc/releases) · 开源协议：**[MIT](LICENSE)**  
飞牛应用中心显示名：**柠檬音乐**  
公开瘦核心：[https://github.com/jia070310/lemon-music](https://github.com/jia070310/lemon-music)（无平台 SDK）  
完整私有仓：`jia070310/lemon-muisc`（含音源插件源码与 zip 构建，仅维护者）

| 部署方式 | 说明 |
|----------|------|
| **飞牛 FPK** | 原生应用，运行时依赖应用中心 **Node.js v22**（有系统证书时自动 HTTPS） |
| **FnDepot 外部源** | 添加仓库地址即可安装/自动更新：`https://github.com/jia070310/lemon-muisc`（需 FnDepot ≥ 0.0.7；完整包仍由此仓发版） |
| **Docker / 服务器** | 拉镜像即可，见 [docs/docker.md](docs/docker.md) |
| **开放 API** | [docs/open-api.md](docs/open-api.md) · 本机 `http://<主机>:7983/api/docs` · [OpenAPI](docs/openapi.yaml) |
| **Subsonic / OpenSubsonic** | [docs/subsonic.md](docs/subsonic.md) · `http://<主机>:7983/rest`（曲库 + 播客 + 情绪地图 + 歌曲级最近添加/播放与每日推荐扩展 + 箭头自定义媒体接口） |
| **网络电台** | [docs/radio.md](docs/radio.md) · 自建 Icecast/Shoutcast 流 + Radio Browser 公共目录 |
| **插件规范** | [docs/plugin-spec.md](docs/plugin-spec.md) · [教程](docs/plugin-tutorial.md) · [示例](docs/plugin-examples/)（`pluginApiVersion = 1`） |
| **上架介绍文案** | [docs/store-app-intro.md](docs/store-app-intro.md) |

### 配套客户端（社区）

本仓库是 **服务端 / Web**；以下客户端以柠檬音乐为后台（`/api/v1`），由社区维护，安装与问题请到对应仓库查看。

对接时请在每个请求带上 **`X-Lemon-Client: <app-id>`**（官方 Web 为 `web`），便于区分各 App 用户；详见 [docs/open-api.md](docs/open-api.md#客户端标识统计用)。

| 平台 | 项目 | `X-Lemon-Client` | 说明 |
|------|------|------------------|------|
| **Web** | 本仓库浏览器端 | `web` | 官方 Web UI |
| **iOS** | [liangddyy/lemon-music-ios](https://github.com/liangddyy/lemon-music-ios) | `lemon-music-ios` | 原生 iPhone 客户端：音乐库、搜索与发现、收藏/歌单、后台播放与歌词；支持 **CarPlay** |
| **Android** | [zyhub/LMplayer](https://github.com/zyhub/LMplayer) | `lmplayer` | 高保真无损播放器：手机 / 平板大屏，并面向车机、TV 等 Android 设备；对接柠檬云端曲库与在线检索 |

### Subsonic / OpenSubsonic 协议

柠檬可作为 **Subsonic / OpenSubsonic 兼容服务端**（与开放 API `/api/v1` 并存），供第三方播放器连接本机曲库、网络曲与播客：

| 能力 | 说明 |
|------|------|
| **接入** | 根路径 `http://<主机>:7983/rest` · 设置 → 账号管理 → **Subsonic 协议** 复制地址 / API Key / 连接密码 |
| **鉴权** | 密码（`u`+`p`）/ Token（`u`+`t`+`s`，须先设连接密码）/ API Key；另支持**访客凭证**（独立 Key / 连接密码，可随时停用） |
| **曲库** | 浏览、搜索、流媒体、封面、歌词、歌单、收藏、评分、scrobble、扫库；歌单可含本地曲与网络曲（`ol-…` 等，stream 走音源取链） |
| **搜索** | `search2` / `search3`：有关键词时本地优先，再用已启用音源的网络结果填满名额 |
| **播客** | 对齐 **OpenSubsonic 官方播客协议**（`getPodcasts` / `getPodcastEpisode` / 续听等），数据来自 Web 播客订阅 |
| **情绪地图** | 柠檬扩展 `moodMap`：`getMoodMap`（分类/标签+歌曲数）、`getMoodSongs`（按分类或标签分页取曲） |
| **歌曲发现（自定义）** | 扩展 `songLists` / `playHistory` / `playRank` / `dailyMix`：最近播放歌曲/歌手、播放最多、每日推荐（专辑级 recent/frequent 走标准 `getAlbumList2`；需客户端主动对接自定义扩展） |
| **转码** | APE / DSD 等难播格式尽量转 MP3；客户端可传 `maxBitRate` / `format=mp3`（需主机 ffmpeg） |
| **统计** | 走 `/rest` 即计入 Subsonic 用户数，无需 `X-Lemon-Client` |

完整说明：[docs/subsonic.md](docs/subsonic.md) · [播客接口](docs/subsonic.md#podcast-api) · [情绪地图接口](docs/subsonic.md#mood-map-api) · [曲目列表/每日推荐](docs/subsonic.md#song-lists-api) · [箭头自定义歌词/封面/艺人](docs/subsonic.md#media-apis)

### 适配箭头音乐

[箭头音乐（Amcfy Music Player）](https://www.amcfy.com/) 是面向 NAS 的全平台播放器，覆盖 **iOS、Android、TV、车机、Windows、macOS、鸿蒙、Linux**。用 **Subsonic / OpenSubsonic** 接入柠檬即可听本机曲库与播客（播客走官方 OpenSubsonic 协议，见上）。官网：[amcfy.com](https://www.amcfy.com/) · 仓库：[amcfy-music/amcfy-music](https://github.com/amcfy-music/amcfy-music)。歌词 / 封面 / 艺人头像 / 简介还可在箭头里用 `amcfy://app/api` 深链挂自定义来源，柠檬侧填法见 [docs/subsonic.md#media-apis](docs/subsonic.md#media-apis)。

QQ 互动群「飞牛柠檬🍋muisc」（1群：1126326017）（2群号 **1104393408**）  
![1群](docs/screenshots/QQ1.png)
![2群](docs/screenshots/QQ2.PNG)

---

## 界面预览

日常主流程：**搜索 / 发现 → 试听下载 → 音乐库 / 文件管理整理**。截图清单见 [docs/screenshots/README-SCREENSHOTS.md](docs/screenshots/README-SCREENSHOTS.md)。

### 应用介绍主图

| 每日推荐 | 搜索 | 文件管理 |
|----------|------|----------|
| ![每日推荐](docs/screenshots/intro-daily-mix-v1.2.17.png) | ![搜索](docs/screenshots/intro-search-v1.2.17.png) | ![文件管理](docs/screenshots/intro-file-manager-v1.2.17.png) |

| 全屏歌词 | 风格样式 |
|----------|----------|
| ![全屏播放](docs/screenshots/intro-player-lyrics-v1.2.17.png) | ![风格样式](docs/screenshots/intro-appearance-v1.2.17.png) |

### 情绪地图 · 心情试听

分析本地音乐后，在坐标图上找歌；点封面进入独立心情队列。

![情绪地图总览](docs/screenshots/mood-map-v1.2.15.png)

![心情试听队列](docs/screenshots/mood-queue-v1.2.15.png)

### 发现 · 下载 · 标签

![发现：推荐歌单](docs/screenshots/discover-playlists-v1.2.12.png)

![搜索与批量下载](docs/screenshots/search-v1.2.9.png)

![标签编辑](docs/screenshots/tag-editor-v1.2.9.png)

| 查重 | 备份 | 睡眠定时 | 手机端 |
|------|------|----------|--------|
| ![查重](docs/screenshots/library-duplicates-v1.2.8.png) | ![备份](docs/screenshots/backup-v1.2.8.png) | ![睡眠](docs/screenshots/player-sleep-v1.2.8.png) | ![手机搜索](docs/screenshots/search-mobile.png) |

> 请仅用于个人已合法授权的音乐资源管理。请遵守当地法律法规及各平台服务条款，不要将本项目用于侵权或商业用途。

---

## 功能概览

### 音源与定位

- **不内置音源**：需在「设置 → 音源管理」自行导入兼容脚本并启用（落雪 / 澜音 / MusicFree / BakaMusic）
- 可同时启用多个音源；各用户可独立开关；合集类插件可按平台单独开关
- 未配置音源时：本地扫描、播放、标签、清理、整理等仍可用

### 插件体系（契约已定稿）

在线搜 / 发现 / 取链等将收拢为可导入的 **柠檬插件**（官方「音源大包」一次还原全部在线能力）；落雪等**单源脚本协议不变**，仍由音源大包内部加载。核心（本地库、播客、电台、本地补全）不拆成插件。

| 文档 | 说明 |
|------|------|
| [插件规范](docs/plugin-spec.md) | 能力清单、`registerCapabilities`、`lemon-plugin.json`、权限与沙箱（`pluginApiVersion = 1`） |
| [插件教程](docs/plugin-tutorial.md) | 导入说明、编写指南、与音源脚本的区别 |
| [示例 hello-search](docs/plugin-examples/hello-search/) | 最小只注册 `onlineSearch` 的示例包 |

> 加载器与设置「插件」页尚在接线中；规范与示例可先对照开发。产品介绍站：[jia070310.github.io/lemon-muisc](https://jia070310.github.io/lemon-muisc/#plugins)。

### 搜索

- 通过已激活音源检索（常见脚本可覆盖酷我、酷狗、QQ、网易云、咪咕；亦可导入汽水、B站、喜马拉雅等）
- 按关键词分页搜索 **歌曲 / 专辑 / 歌单**
- 单曲试听、加入试听列表、选音质下载；多选批量下载
- 歌单结果可浏览曲目、批量下载，或 **导入到音乐库歌单**

### 发现

- 粘贴歌单链接或 ID，解析完整曲目列表
- 推荐歌单、排行榜、新歌 / 新碟（依赖音源能力）
- 试听、下载、收藏、加入歌单；可一键保存为音乐库网络歌单

### 试听与播放

- 底栏播放器：播放控制、进度、音量；试听列表持久化（列表循环 / 单曲循环）
- **全屏播放**：大封面、逐行 / 逐字歌词、频谱；滚动后空闲回当前句
- **情绪地图 / 心情试听**：本地曲情绪坐标；独立心情队列；心形喜欢 / 碎心跳过
- 试听短片段时可跨音源 / 平台补源；睡眠定时；桌面 / 手机自适应
- 本地 WAV 可直播；APE 等需主机 **ffmpeg** 转码后再播
- 弱网 / 车机可选本地转码流畅播放；局域网访问时可对本地曲直出原文件（减少误判弱网）

### 播客

- Web **播客**页：订阅 RSS、浏览频道与单集、独立播客试听队列（与歌曲 / 心情队列互不混用）
- 播放进度服务端保存，Web 与 Subsonic 客户端可**跨端续听**
- 第三方客户端通过 **OpenSubsonic 播客协议**读取同一套订阅（`getPodcasts` / `getPodcastEpisode` 等），说明见 [docs/subsonic.md#podcast-api](docs/subsonic.md#podcast-api)
- 与 [箭头音乐](https://www.amcfy.com/) 已按官方播客协议对接；实验性 Audiobookshelf 兼容层一般不必再开

### 网络电台

- Web **电台**页：添加 Icecast / Shoutcast 等直播流（直链或 `.m3u` / `.pls`），并搜索 [Radio Browser](https://www.radio-browser.info/) 公共目录一键收藏
- 独立电台队列与歌曲 / 播客 / 心情互不混用；底栏显示 **直播中**，不可拖进度
- 说明见 [docs/radio.md](docs/radio.md)

### 下载

- 任务队列 + WebSocket 进度；失败分类与重试
- 音质按曲目真实可用档展示（含 FLAC / Hi-Res / 母带等，有则可选）；菜单旁体积来自音源元数据，仅供参考
- **假无损校验**：取链后若文件头不是所选无损格式（实为 MP3 / M4A 等），会拒绝保存并换源或按策略降档。因此可能出现「菜单写约 200MB 母带，落盘只有几十 MB 普通 FLAC」——并非体积算错或母带被压小，而是该档链接不可用 / 假无损后落到可用档。需要指定档位时可选用「不降档」以便失败时明确提示
- 路径、文件名格式、并发、同名策略、按歌手 / 专辑分组（避免「未知专辑」空目录等）
- 内嵌封面 / 歌词与文本标签（歌名、歌手、专辑、专辑艺术家、年份、风格等）
- 歌单循序下载、分批与间隔；可选按歌单建文件夹

### 音乐库

- 扫描「设置 → 文件路径」中的音乐库目录：歌曲、专辑、歌手、风格
- 每日推荐（本地 + 平台混搭，需音源）、推荐歌单、漫游播放
- 智能歌单：最新添加、最近播放、收藏（歌曲 / 专辑 / 歌手）；自定义歌单
- 复制网络歌单、同步本地标识；网络歌单可按间隔检查更新
- 热更新：后台监测与进入库增量检查（可关，减轻低性能 NAS 压力）
- 路径权限：管理员可为用户指定管理员路径 / 专属路径 / 允许自选

### 文件管理

- **标签编辑**：批量改 MP3 / FLAC / WAV / APE / M4A 等；匹配缺失、按文件名重设、手动检测、网络补全
- **清理**：重复曲目去重；按自定义大小阈值清理小文件（试听片段等）；支持版本变体归组
- **整理**：按歌手 / 专辑迁移到目标目录；伪 FLAC 检测；整理后刷新音乐库
- **音质升级**：按库内格式筛选并循序升到目标无损档（覆盖原文件，需音源）

### Subsonic / OpenSubsonic 协议

- 第三方客户端连接 `/rest`：浏览 / 搜索 / 流媒体 / 封面 / 歌词 / 歌单 / 收藏 / 评分 / scrobble / 扫库
- **播客**：OpenSubsonic 官方接口；订阅与进度与 Web 播客共用
- **情绪地图**：扩展 `moodMap` — `getMoodMap` / `getMoodSongs`（见 [docs/subsonic.md#mood-map-api](docs/subsonic.md#mood-map-api)）
- **网络曲**：搜索可合并音源结果；歌单可混排本地与 `ol-…` 网络曲
- **鉴权**：登录密码 / 连接密码（Token）/ API Key；**访客凭证**可单独发放与停用
- **箭头等**：曲库 + 播客直连；自定义歌词 / 封面 / 艺人接口见 [docs/subsonic.md#media-apis](docs/subsonic.md#media-apis)
- 账号页可复制服务地址、API Key、连接密码；开放 API 与飞牛介绍文案亦已说明该能力

### 设置

| 模块 | 内容 |
|------|------|
| **文件路径** | 音乐库目录（可多路径）；下载共享目录 + 可选个人目录 |
| **音源管理** | 导入脚本、启用开关、健康度、标签匹配并发、平台解析开关 |
| **风格样式** | 主题、配色、封面样式、可视化、歌词颜色、音乐库列数 |
| **试听下载** | 试听音质、跨平台补源、流畅播放 / 本地转码；下载与内嵌选项 |
| **账号管理** | 资料、改密、备份导入导出；Subsonic 地址 / API Key / 连接密码 / 访客凭证；管理员管用户与路径权限 |
| **关于** | 版本检测、Release / FPK 更新说明、互动群 |

### 飞牛 NAS

- 原生 **FPK**，不依赖 Docker；默认端口 **7983**
- 依赖应用中心 **Node.js v22**；安装向导填写绝对路径即可
- 有系统证书时应用内自动 HTTPS；桌面入口跟随飞牛当前协议
- 卸载可选保留配置，不删除用户音乐文件

---

## 技术栈

| 部分 | 说明 |
|------|------|
| 前端 | Vue 3 + Vue Router + Vite |
| 后端 | Node.js 20+、Express 5、WebSocket |
| 数据 | better-sqlite3 |
| 标签 | node-id3、music-metadata |
| 可视化 | Web Audio API + Canvas |
| 飞牛 | 原生 FPK + 商店 Node.js v22 |
| 服务器 | Docker（[docs/docker.md](docs/docker.md)）或 `npm start` |

---

## 快速开始（本地开发）

需要 [Node.js](https://nodejs.org/) 20 或以上。

```bash
git clone https://github.com/jia070310/lemon-muisc.git
cd lemon-muisc
npm install
npm run dev
```

| 地址 | 作用 |
|------|------|
| http://localhost:5174 | Vite 开发前端 |
| http://localhost:7983 | Express 后端 |

生产模式：

```bash
npm run build
npm start
```

### 首次使用

1. 默认账号 `admin123` / `admin123` 登录后立即修改用户名和密码  
2. **设置 → 音源管理**：自行导入并启用兼容脚本（本仓库不提供音源）  
3. **设置 → 文件路径**：添加音乐库与下载目录  
4. 在 **搜索 / 发现** 找歌（需音源），或在 **音乐库 / 文件管理** 整理本地文件  

---

## 账号与恢复

用户数据在配置目录下的 SQLite：

| 环境 | 路径 |
|------|------|
| 本地开发（默认） | `config/lx-music.db` |
| 飞牛 NAS（示例） | `/vol1/@appdata/lemon-music/config/lx-music.db` |

相关表：`users`、`sessions`、`user_settings` 等。

### HTTPS

| 部署 | 行为 |
|------|------|
| **飞牛 FPK** | 有系统证书则自动 HTTPS；`HTTPS=0` 可强制 HTTP |
| **Docker / 服务器** | 默认 HTTP；挂载证书并设 `SSL_CERT` / `SSL_KEY`。见 [docs/docker.md](docs/docker.md) |

### Docker 快速启动

拉镜像部署，不必 clone、不必 `--build`。把下面保存为 `docker-compose.yml` 后执行 `docker compose up -d`。完整说明见 [docs/docker.md](docs/docker.md)。

```yaml
services:
  lemon-music: # 服务名，一般不用改
    image: ghcr.io/jia070310/lemon-muisc:latest # 镜像；国内可改 ghcr.1ms.run/jia070310/lemon-muisc:latest
    container_name: lemon-music # 容器名
    ports:
      - "7983:7983" # 宿主机端口:容器端口，改左边即可
    restart: unless-stopped # 异常退出后自动重启
    environment:
      PORT: "7983" # 容器内监听端口，需与上面 ports 右侧一致
      DOWNLOAD_PATH: /downloads # 容器内下载目录
      CONFIG_PATH: /config # 容器内配置与数据库目录
    volumes:
      - ./data/music:/music # 音乐库：左边改成你的歌曲目录
      - ./data/downloads:/downloads # 下载保存目录
      - ./data/config:/config # 配置与数据库，更新镜像不要删
```

或：

```bash
docker pull ghcr.io/jia070310/lemon-muisc:latest
docker run -d --name lemon-music --restart unless-stopped -p 7983:7983 \
  -e PORT=7983 -e DOWNLOAD_PATH=/downloads -e CONFIG_PATH=/config \
  -v "$PWD/data/music:/music" -v "$PWD/data/downloads:/downloads" -v "$PWD/data/config:/config" \
  ghcr.io/jia070310/lemon-muisc:latest
```

国内拉不动 `ghcr.io` 时，把 `image` 换成 `ghcr.1ms.run/jia070310/lemon-muisc:latest`（步骤见 [docs/docker.md](docs/docker.md)「国内源拉取」）。

**宝塔面板**：镜像在 ghcr.io，请用「命令拉取」；默认目录 `/www/wwwroot/lemon-music/{config,music,downloads}`。步骤见 [docs/docker.md](docs/docker.md)「方式四：宝塔面板 Docker」。

启用 HTTPS（证书放到 `certs/`）：

```bash
docker compose -f docker-compose.yml -f docker-compose.https.yml up -d
```

### 忘记密码

只改登录密码，不清空歌单 / 收藏 / 音乐文件。飞牛请用商店 **Node.js v22**，不要用 `npm`：

```bash
PATH=/var/apps/nodejs_v22/target/bin:$PATH CONFIG_PATH=/vol1/@appdata/lemon-music/config node /var/apps/lemon-music/target/scripts/reset-password.js --list

PATH=/var/apps/nodejs_v22/target/bin:$PATH CONFIG_PATH=/vol1/@appdata/lemon-music/config node /var/apps/lemon-music/target/scripts/reset-password.js 用户名 新密码
```

配置在 **`@appdata`**，不是 `@appconf`。本地源码可用：

```bash
npm run auth:reset-password -- --list
npm run auth:reset-password -- 用户名 新密码
```

### 清空所有用户

会重新生成默认管理员 `admin123` / `admin123`，不清全局音源 / 路径 / 下载任务：

```bash
# 本地源码
npm run auth:reset-users -- --yes

# 飞牛
PATH=/var/apps/nodejs_v22/target/bin:$PATH CONFIG_PATH=/vol1/@appdata/lemon-music/config node /var/apps/lemon-music/target/scripts/reset-users.js --yes
```

---

## 飞牛 NAS（FPK）

```powershell
npm run fpk:build
```

生成 `fpk/lemon-music-<版本>-x86.fpk` 与 `-arm.fpk`（版本以 `fpk/manifest` 为准）。说明见 [docs/fpk-install.md](docs/fpk-install.md)。

本机打包并上传 GitHub Release：

```powershell
npm run fpk:publish
```

发布成功后会同步更新仓库根目录 [`fnpack.json`](fnpack.json)（FnDepot V2）。飞牛侧用 **FnDepot ≥ 0.0.7** 添加外部源：

```
https://github.com/jia070310/lemon-muisc
```

即可在应用源中安装 **柠檬音乐**，并随 Releases 自动检查更新（x86 / arm 分架构包）。

飞牛 fnOS 上已签名版本默认支持关于页「立即更新」静默升级；设 `LEMON_ALLOW_INAPP_UPDATE=0` 可关闭。

---

## 常用脚本

| 命令 | 说明 |
|------|------|
| `npm run dev` | 前后端开发服务 |
| `npm run build` | 构建前端到 `dist/public` |
| `npm run start` | 启动后端 |
| `npm run openapi:build` | 重新生成 OpenAPI 规格 |
| `npm run auth:reset-password` | 本地重置密码（飞牛见上文 `node ...`） |
| `npm run auth:reset-users -- --yes` | 本地清空用户并初始化 |
| `npm run fpk:build` | 打包原生 FPK |
| `npm run fpk:publish` | 打包并上传 GitHub Release |

---

## 文档与版本

- 产品介绍站（中英双语）：[在线浏览](https://jia070310.github.io/lemon-muisc/) · [插件章节](https://jia070310.github.io/lemon-muisc/#plugins) · 源码 [website/](website/)（本地：`npx serve website`）
- 版本发布与变更说明：[Releases](https://github.com/jia070310/lemon-muisc/releases) · [docs/RELEASE-NOTES.md](docs/RELEASE-NOTES.md)
- 截图清单：[docs/screenshots/README-SCREENSHOTS.md](docs/screenshots/README-SCREENSHOTS.md)
- Docker：[docs/docker.md](docs/docker.md) · 开放 API：[docs/open-api.md](docs/open-api.md) · Subsonic / 播客 / 箭头接口：[docs/subsonic.md](docs/subsonic.md) · 网络电台：[docs/radio.md](docs/radio.md)
- 插件：[规范](docs/plugin-spec.md) · [教程](docs/plugin-tutorial.md) · [示例](docs/plugin-examples/) · 开发者指南中的 [插件化架构](docs/developer-guide.md#插件化架构契约--pluginapiversion--1)
- 应用内 **关于** 页可检测 GitHub 最新 Release

---

## 致谢与声明

- 音源脚本需自行准备，**本仓库不内置任何第三方平台音源**。
- 项目定位为 NAS / 自托管上的个人音乐整理与播放工具；基于落雪音乐修改，无官方从属关系。
- 感谢 **[箭头音乐](https://www.amcfy.com/) 作者** 完成对柠檬的 **OpenSubsonic 播客适配**，让箭头端可直接听柠檬订阅的播客并续听进度。
- 感谢老朋友 **狗哥**（QQ `390517840`）作为群管的热心肠，促成了柠檬与箭头之间的播客适配落地。
- 感谢所有提交建议、反馈 Bug、以及提交 PR 的朋友——篇幅所限，这里就不一一列举了；你们的反馈与贡献让柠檬越来越好。
- 社区客户端：iOS [@liangddyy/lemon-music-ios](https://github.com/liangddyy/lemon-music-ios)、Android [@zyhub/LMplayer](https://github.com/zyhub/LMplayer)；全平台 Subsonic 客户端 [箭头音乐](https://www.amcfy.com/)；代码贡献致谢 [@theroad](https://github.com/theroad)（[#18](https://github.com/jia070310/lemon-muisc/pull/18)）等。
- 仅供个人合法使用。请确保你对所管理的音乐拥有相应权利，并遵守当地法律与各平台条款。

### 赞赏支持

柠檬长期用爱发电。若它对你有帮助，欢迎微信扫码赞赏，金额随意，都是一份心意。应用内 **关于** 页也可查看同一赞赏码。

<p align="center">
  <img src="docs/screenshots/tip-qr-wechat.png" alt="微信赞赏码" width="220" />
  <br />
  <sub>微信扫一扫即可赞赏</sub>
</p>

## License

本项目采用 [MIT License](LICENSE)。
