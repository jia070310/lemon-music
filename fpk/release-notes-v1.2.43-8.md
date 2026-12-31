# 柠檬音乐 v1.2.43-8

1.2.43 系列修复版：解决应用内静默更新在飞牛应用中心通道无权限时报错 `connect EACCES /var/run/com.trim.app.center.sock` 的问题。

## 修复内容

- **应用内静默更新权限检测**：启动与打开关于页时先检测飞牛应用中心 socket 是否可写；当前应用用户不在 `OfficialAppUsers` 组、无权限连接时，不再显示「应用内静默更新」按钮并尝试升级，而是直接给出原因并展示「加速保存安装包 → 应用中心手动安装」的回退入口。
- **更友好的错误提示**：若升级过程中遇到 `EACCES`/`EPERM`，不再原样抛出 Node 原始错误 `connect EACCES ...`，而是提示改用「加速保存」并说明需要管理员将应用用户加入 `OfficialAppUsers` 组。
- **失败后可立即回退**：静默安装失败时，关于页更新卡片自动补上各架构安装包的「加速保存」按钮，无需刷新页面即可继续手动安装。

## 说明

- 飞牛将 `/var/run/com.trim.app.center.sock` 权限设为 `root:root 0660` 并仅通过 ACL 授予 `OfficialAppUsers` 组读写；第三方应用默认用户 `lemon-music` 不在该组，因此无法直连应用中心守护进程完成静默安装。这是系统权限限制，非安装包问题。
- 若希望启用应用内静默更新，可由管理员在飞牛上执行 `sudo usermod -aG OfficialAppUsers lemon-music` 后重启飞牛或重新启用应用；不执行也不影响使用，按页面提示保存 FPK 后手动安装即可。
