/* 柠檬音乐介绍站 · 中英文字典（无构建） */
;(function (global) {
  const STRINGS = {
    zh: {
      langName: '中文',
      brand: '柠檬音乐',
      navFeatures: '能力',
      navPlugins: '插件',
      navGallery: '界面',
      navDeploy: '部署',
      navProtocol: '协议',
      navGithub: 'GitHub',
      langSwitch: 'EN',
      langSwitchAria: '切换到英文',
      menuOpen: '打开菜单',
      menuClose: '关闭菜单',

      heroBrand: '柠檬音乐',
      heroTitle: '你的音乐，你的服务器',
      heroLead:
        '面向飞牛 NAS、Docker 与自托管的 Web 音乐工具：本地曲库、音源插件、网络电台，亦可作为 Subsonic / OpenSubsonic 服务端。',
      heroCtaPrimary: '查看 Releases',
      heroCtaSecondary: '快速开始',
      heroNote: '空壳软件，不内置任何在线音源与版权曲库。',

      featuresEyebrow: '核心能力',
      featuresTitle: '为自托管而生的音乐工作台',
      featLibraryTitle: '本地音乐库',
      featLibraryBody:
        '扫描多路径曲库，每日推荐、收藏与歌单与 Web / App 同步；热更新与增量检查可按 NAS 性能开关。',
      featSearchTitle: '发现与高品质下载',
      featSearchBody:
        '粘贴歌单链接或逛推荐 / 排行榜 / 新歌；导入落雪 / 澜音 / MusicFree / BakaMusic 兼容脚本后试听下载，支持 FLAC · Hi-Res · 母带。在线能力将收拢为可导入的柠檬插件。',
      featRadioTitle: '网络电台',
      featRadioBody:
        '拟物收音机、我的电台，以及 Radio Browser 公共目录（热门 / 国内）；收藏与 Subsonic Internet Radio 同步。',
      featPodcastTitle: '播客',
      featPodcastBody:
        '粘贴 RSS 订阅、播放历史与最近更新；OpenSubsonic 播客协议与 Web 进度同源，箭头等客户端可续听。',
      featMoodTitle: '情绪地图',
      featMoodBody:
        '按 valence / arousal 坐标归类本地曲；概览卡片与标签一键进心情队列，也可通过 Subsonic 扩展 moodMap 拉取。',
      featFilesTitle: '文件与标签',
      featFilesBody:
        '批量改标签、查重、伪 FLAC 检测、按歌手整理；APE / DSD 等可转码流畅播放。',

      pluginsEyebrow: '扩展',
      pluginsTitle: '插件规范与示例',
      pluginsLead:
        '核心可无在线音源运行。搜歌 / 发现 / 取链等将通过可导入的柠檬插件注册能力；官方音源大包一次还原全部在线功能。落雪等单源脚本协议不变。',
      pluginsSpecTitle: '插件规范',
      pluginsSpecBody: '能力清单、registerCapabilities、lemon-plugin.json、权限与沙箱（pluginApiVersion = 1）。',
      pluginsSpecCta: '阅读规范',
      pluginsTutorialTitle: '编写教程',
      pluginsTutorialBody: '如何导入、生命周期、与落雪脚本的区别；含 Hello 搜索示例说明。',
      pluginsTutorialCta: '阅读教程',
      pluginsExampleTitle: 'Hello 示例',
      pluginsExampleBody: '最小只注册 onlineSearch 的示例包（lemon-plugin.json + index.js），可对照契约开发。',
      pluginsExampleCta: '查看示例',
      pluginsNote: '加载器与设置「插件」页接线完成后即可在应用内导入；当前以文档与示例定稿契约。',

      galleryEyebrow: '界面一览',
      galleryTitle: '日常主流程，一眼看清',
      galleryDaily: '每日推荐',
      gallerySearch: '发现',
      galleryRadio: '柠檬电台',
      galleryPodcast: '播客',
      galleryMood: '情绪地图',
      galleryFiles: '文件管理',
      gallerySettings: '账号与 Subsonic',

      deployEyebrow: '开始使用',
      deployTitle: '选择你的安装方式',
      deployFpkTitle: '飞牛 FPK',
      deployFpkBody: '原生应用，依赖应用中心 Node.js v22；FnDepot 可添加仓库自动更新。',
      deployFpkCta: 'FPK 说明',
      deployDockerTitle: 'Docker',
      deployDockerBody: '拉取 ghcr 镜像即可；国内可用加速源。配置目录独立挂载，更新不丢数据。',
      deployDockerCta: 'Docker 文档',
      deployLocalTitle: '本地开发',
      deployLocalBody: 'Node.js 20+，clone 后 npm install && npm run dev，前后端默认 5174 / 7983。',
      deployLocalCta: '仓库 README',

      protocolEyebrow: '连接与客户端',
      protocolTitle: '开放协议，社区客户端',
      protocolApiTitle: '柠檬开放 API',
      protocolApiBody: '/api/v1 · Bearer 鉴权 · 建议带 X-Lemon-Client',
      protocolSubsonicTitle: 'Subsonic / OpenSubsonic',
      protocolSubsonicBody: '/rest · 曲库、播客、情绪地图与柠檬扩展',
      protocolClientsTitle: '社区客户端',
      protocolIos: 'iOS · lemon-music-ios',
      protocolAndroid: 'Android · LMplayer',
      protocolArrow: '箭头音乐 · Subsonic 接入柠檬',
      protocolArrowSite: '官网',
      protocolArrowRepo: '仓库',
      protocolDocs: '查看协议文档',

      complianceTitle: '合规与声明',
      complianceBody:
        '不内置、不分发任何受版权保护的音乐内容。请仅管理你合法拥有的资源，并遵守当地法律与各平台条款。音源脚本需自行导入，版权责任由使用者自负。本项目基于落雪音乐修改，采用 MIT License。',

      footerRepo: 'GitHub 仓库',
      footerPlugins: '插件规范',
      footerGroup: 'QQ 互动群',
      footerGroupNo: '1群 1126326017 · 2群 1104393408',
      footerGroup1Cap: '1群',
      footerGroup2Cap: '2群',
      footerTip: '赞赏支持',
      footerTipHint: '微信扫一扫，金额随意',
      footerLicense: 'MIT License',
      footerCopy: '柠檬音乐 · 个人合法使用',
    },
    en: {
      langName: 'English',
      brand: 'Lemon Music',
      navFeatures: 'Features',
      navPlugins: 'Plugins',
      navGallery: 'Gallery',
      navDeploy: 'Deploy',
      navProtocol: 'Protocols',
      navGithub: 'GitHub',
      langSwitch: '中文',
      langSwitchAria: 'Switch to Chinese',
      menuOpen: 'Open menu',
      menuClose: 'Close menu',

      heroBrand: 'Lemon Music',
      heroTitle: 'Your music. Your server.',
      heroLead:
        'A self-hosted Web music toolkit for fnOS NAS, Docker, and home servers—local library, plugin sources, internet radio, plus a Subsonic / OpenSubsonic endpoint.',
      heroCtaPrimary: 'View Releases',
      heroCtaSecondary: 'Get started',
      heroNote: 'Shell-only software: no bundled online sources or licensed catalogs.',

      featuresEyebrow: 'Capabilities',
      featuresTitle: 'A music workstation built for self-hosting',
      featLibraryTitle: 'Local library',
      featLibraryBody:
        'Scan multiple music folders; daily mix, favorites, and playlists stay in sync across Web and apps. Hot reload is optional for lighter NAS boxes.',
      featSearchTitle: 'Discover & hi-res download',
      featSearchBody:
        'Paste playlist links or browse charts and new releases. Import LX / Lanyin / MusicFree / BakaMusic–compatible scripts to preview and download FLAC · Hi-Res · mastering tiers. Online features will be packaged as importable Lemon plugins.',
      featRadioTitle: 'Internet radio',
      featRadioBody:
        'Physical-radio UI, personal stations, and Radio Browser public catalogs (hot / CN). Favorites sync with Subsonic Internet Radio.',
      featPodcastTitle: 'Podcasts',
      featPodcastBody:
        'Paste RSS feeds, browse history and recent updates. OpenSubsonic podcasts share progress with the Web UI for Amcfy and others.',
      featMoodTitle: 'Emotion map',
      featMoodBody:
        'Classify local tracks by valence / arousal. Jump into mood queues from overview cards and tags, or pull via the Subsonic moodMap extension.',
      featFilesTitle: 'Files & tags',
      featFilesBody:
        'Batch tagging, dedupe, fake-FLAC detection, and artist-based organize. APE / DSD can be transcoded for smoother playback.',

      pluginsEyebrow: 'Extend',
      pluginsTitle: 'Plugin spec & examples',
      pluginsLead:
        'The core runs without online sources. Search, discover, and URL resolve register via importable Lemon plugins; the official online-sources pack restores full online features. LX-style script protocols stay unchanged.',
      pluginsSpecTitle: 'Specification',
      pluginsSpecBody: 'Capability list, registerCapabilities, lemon-plugin.json, permissions, and sandbox (pluginApiVersion = 1).',
      pluginsSpecCta: 'Read the spec',
      pluginsTutorialTitle: 'Tutorial',
      pluginsTutorialBody: 'Import flow, lifecycle, and how Lemon plugins differ from LX scripts—plus a Hello Search walkthrough.',
      pluginsTutorialCta: 'Read the tutorial',
      pluginsExampleTitle: 'Hello example',
      pluginsExampleBody: 'Minimal package that only registers onlineSearch (lemon-plugin.json + index.js) for contract reference.',
      pluginsExampleCta: 'Browse the example',
      pluginsNote: 'In-app import lands after the loader and Settings → Plugins UI ship; docs and examples lock the contract now.',

      galleryEyebrow: 'Gallery',
      galleryTitle: 'Clear screens for the daily flow',
      galleryDaily: 'Daily mix',
      gallerySearch: 'Discover',
      galleryRadio: 'Lemon Radio',
      galleryPodcast: 'Podcasts',
      galleryMood: 'Emotion map',
      galleryFiles: 'File manager',
      gallerySettings: 'Account & Subsonic',

      deployEyebrow: 'Get started',
      deployTitle: 'Pick how you install',
      deployFpkTitle: 'fnOS FPK',
      deployFpkBody: 'Native app; needs Node.js v22 from the App Center. FnDepot can track the GitHub repo for updates.',
      deployFpkCta: 'FPK guide',
      deployDockerTitle: 'Docker',
      deployDockerBody: 'Pull from ghcr (mirrors available in CN). Keep config on a volume so upgrades stay safe.',
      deployDockerCta: 'Docker docs',
      deployLocalTitle: 'Local / npm',
      deployLocalBody: 'Node.js 20+. Clone, npm install && npm run dev—Vite on 5174, API on 7983 by default.',
      deployLocalCta: 'Repository README',

      protocolEyebrow: 'Connect',
      protocolTitle: 'Open protocols & community clients',
      protocolApiTitle: 'Lemon Open API',
      protocolApiBody: '/api/v1 · Bearer auth · send X-Lemon-Client',
      protocolSubsonicTitle: 'Subsonic / OpenSubsonic',
      protocolSubsonicBody: '/rest · library, podcasts, mood map, Lemon extensions',
      protocolClientsTitle: 'Community clients',
      protocolIos: 'iOS · lemon-music-ios',
      protocolAndroid: 'Android · LMplayer',
      protocolArrow: 'Amcfy · Subsonic to Lemon',
      protocolArrowSite: 'Website',
      protocolArrowRepo: 'Repo',
      protocolDocs: 'Protocol docs',

      complianceTitle: 'Compliance',
      complianceBody:
        'We do not ship or distribute copyrighted music. Only manage content you legally own, and follow local law and platform terms. Source plugins are user-imported; rights remain the user’s responsibility. Based on LX Music; MIT License.',

      footerRepo: 'GitHub',
      footerPlugins: 'Plugin docs',
      footerGroup: 'QQ groups',
      footerGroupNo: 'Group 1 · 1126326017 · Group 2 · 1104393408',
      footerGroup1Cap: 'Group 1',
      footerGroup2Cap: 'Group 2',
      footerTip: 'Tip jar',
      footerTipHint: 'WeChat scan · any amount',
      footerLicense: 'MIT License',
      footerCopy: 'Lemon Music · personal lawful use',
    },
  }

  const STORAGE_KEY = 'lemon-site-lang'

  function detectLang() {
    try {
      const saved = localStorage.getItem(STORAGE_KEY)
      if (saved === 'zh' || saved === 'en') return saved
    } catch (_) {}
    const nav = String(navigator.language || navigator.userLanguage || 'zh').toLowerCase()
    return nav.startsWith('zh') ? 'zh' : 'en'
  }

  function applyStrings(lang) {
    const dict = STRINGS[lang] || STRINGS.zh
    document.querySelectorAll('[data-i18n]').forEach((el) => {
      const key = el.getAttribute('data-i18n')
      if (!key || dict[key] == null) return
      el.textContent = dict[key]
    })
    document.querySelectorAll('[data-i18n-aria]').forEach((el) => {
      const key = el.getAttribute('data-i18n-aria')
      if (key && dict[key] != null) el.setAttribute('aria-label', dict[key])
    })
    document.title =
      lang === 'en'
        ? 'Lemon Music · Self-hosted music server'
        : '柠檬音乐 · 自托管个人音乐服务器'
  }

  function setLang(lang) {
    const next = lang === 'en' ? 'en' : 'zh'
    try {
      localStorage.setItem(STORAGE_KEY, next)
    } catch (_) {}
    document.documentElement.lang = next === 'zh' ? 'zh-CN' : 'en'
    document.documentElement.dataset.lang = next
    applyStrings(next)
    return next
  }

  global.LemonSiteI18n = { STRINGS, detectLang, setLang, applyStrings }
})(typeof window !== 'undefined' ? window : globalThis)
