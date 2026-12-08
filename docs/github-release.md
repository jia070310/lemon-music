# 柠檬音乐 v1.2.29

<<<<<<< HEAD
## 本版重点

- 安全加固：流媒体 ticket、插件门控、多用户隔离与 CORS 等
- 初始化管理员账户创建流程（取消默认弱口令体验）
- 播放：ended 后点播归零、双声叠加、局域网缓冲不出声、公网弱网误提示
- 默认试听音质改为「原音质」
=======
基于 **v1.2.28** 继续迭代（路径选择、默认头像、插件安装加速策略）。

## 本版重点

- **飞牛路径选择**：网关 `/app-auth` 与直连 `:7983` 兜底；设置支持手动输入目录，避免空白选目录页
- **默认头像**：透明耳机应用图标；未设置时侧栏/设置显示默认耳机图
- **在线插件**：仅 GitHub 链接才套加速器，自建 CDN / 对象存储等直链不再误套 gh-proxy
- **插件商店目录**：保留官方播客 / 网络电台，并纳入社区插件条目
>>>>>>> c0710d2 (Release v1.2.29: path picker fallback, default headphones avatar, GitHub-only plugin accelerate.)

## 安装包

<<<<<<< HEAD
- x86：`lemon-music-1.2.28-x86.fpk`
- ARM：`lemon-music-1.2.28-arm.fpk`
=======
- x86：`lemon-music-1.2.29-x86.fpk`
- ARM：`lemon-music-1.2.29-arm.fpk`

官方签名包：关于页点「立即更新」即可应用内静默下载并覆盖安装；若环境不支持静默安装，再到应用中心手动安装本 FPK。
>>>>>>> c0710d2 (Release v1.2.29: path picker fallback, default headphones avatar, GitHub-only plugin accelerate.)
