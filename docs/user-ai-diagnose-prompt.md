# 用户自助排查 AI 提示词（「用一会儿就卡」/ IPv6 疑似）

> 用法：把下面「一、发给用户的 AI 提示词」整段复制给用户；用户只需填写开头 4 个占位符，然后把整段发给**能连接终端 / 能执行 SSH 的 AI**（如 WorkBuddy、Claude Code、Cursor、Codex 等）。
> 如果用户的 AI 不能执行命令，提示词里也有降级模式：AI 会改为输出逐条命令，用户复制到飞牛 SSH 里执行再贴回结果。

---

## 一、发给用户的 AI 提示词（复制以下全部内容）

```text
你是一名熟悉 Linux 服务器、飞牛 fnOS（fnOS / trim OS）与音乐流媒体应用的资深运维工程师。请帮我排查我飞牛 NAS 上的「柠檬音乐（Lemon Music）」应用「用一会儿就卡」的问题，并给出明确结论和修复建议。

【我的环境】
- 飞牛 NAS IP：{请填写，例如 192.168.1.10}
- SSH 端口：{请填写，默认 22，可能是 56622 等自定义端口}
- SSH 账号：{请填写，需要带 sudo 权限的飞牛管理员账号}
- SSH 密码：{请填写，仅本次排查使用，不要在报告里输出密码}
- 应用名称（飞牛应用中心）：柠檬音乐 / lemon-music
- 应用访问方式：{请填写，例如 http://<IP>:7983 、https://xxx.fnos.net 或飞牛 App}

【我的症状】
- 现象：使用一段时间后开始卡（{请补充：是页面转圈/点不动、播放卡顿停止、切歌慢、封面或歌曲列表加载不出来，还是整个 App 卡死}）
- 出现时间：{大概用了多久开始卡，例如 10 分钟 / 半小时后；是一直卡还是过一会能恢复}
- 设备与网络：{手机还是电脑、什么浏览器；连家里 WiFi 还是 4G/5G 流量；内网直连还是公网域名}
- 是否只有我一个人这样，家里其它设备是否正常：{不知道就写不知道}
- 之前是否按别人建议测过 IPv4/IPv6、改过 DNS 或代理：{有就写结果，没有写没有}

【重要安全与操作约束（必须严格遵守）】
1. 只读诊断。除在 /tmp 下写临时输出文件外，禁止修改、删除、移动任何文件；禁止重启应用、重启 NAS、改网络/DNS/防火墙/路由/Docker 配置；禁止安装软件包；禁止执行 rm -rf、mkfs、dd、truncate、systemctl disable 等危险命令。
2. 不要在回复里打印密码、API Key、音源 token、Cookie 或完整配置里的敏感值。
3. 需要 root 权限时，用 `sudo -S bash -s` 并从 stdin 传入密码（例如通过你执行命令的通道），不要把密码写进命令行历史；不需要 root 的检查优先用普通权限执行。
4. 飞牛上没有 `sqlite3` 命令，查数据库请用 `python3` 的 `sqlite3` 模块，并以只读方式打开（不要写库、不要长时间持锁）：`sqlite3.connect('file:/vol1/@appdata/lemon-music/config/lx-music.db?mode=ro', uri=True, timeout=5)`。
5. 每条网络测试命令都要带超时（curl 用 `-m 6`、ping 用 `-c 2 -W 2`），避免命令卡死。
6. 如果当前环境无法执行 SSH（你没有终端工具），请切换到「引导模式」：不要假装执行命令，改为把命令一条条发给我，注明在哪个终端执行，等我贴回结果再继续分析。
7. 开始前先用一两句话确认你已理解约束，并给出你将执行的步骤概览（不要等我确认，继续执行；只有涉及任何修改时才必须先征得我同意）。

【应用已知路径与结构（飞牛原生安装，若某个路径不存在请先 `ls /vol*/@appcenter/lemon-music /vol*/@appdata/lemon-music` 定位实际卷，不要直接报错停下）】
- 应用安装目录：`/vol1/@appcenter/lemon-music`（可用 `cat package.json | grep version` 看版本）
- 数据与配置目录：`/vol1/@appdata/lemon-music/config`（数据库 `lx-music.db`，`listen-host.json`，`mounts.json`，`app.log` 在 `../log/app.log`）
- 应用日志：`/vol1/@appdata/lemon-music/log/app.log`（另可看 `/var/log/apps/lemon-music.log`，若不存在忽略）
- 应用进程：`node server/index.js`，由飞牛守护，进程用户 `lemon-music`；管理命令 `appcenter-cli status lemon-music` / `start` / `stop`（只允许 status，禁止 start/stop）
- 应用默认端口：7983（HTTP/HTTPS 同端口）；注意日志里可能监听 `::`（双栈）或 `0.0.0.0`
- 飞牛自带 node：`/var/apps/nodejs_v22/target/bin/node`
- 常见目录：`/vol1/@appdata/lemon-music`、`/vol1/1000/...`（用户存储）
- 应用内有一个「设置 → 公网 IPv6」开关（对应 `config/listen-host.json` 的 `ipv6` 与 `host`），默认关闭，开启后监听 `::`。这个开关只影响应用自身端口的**监听**，不影响应用访问外网时选 IPv4 还是 IPv6。
- 应用后台有若干定时任务会周期性跑：`[mix-warm]`（约 3 分钟后启动、每 6 小时）、`[radio-probe]`（启动约 20 秒后、每 30 秒一批）、`[podcast-catalog]`（约 20 秒后、每 6 小时）、`[hacks-fm]`（约 30 秒后、每 6 小时）、`[discover-warm]`、曲库自动监测与全量扫描等。卡顿若与这些时间点重合，是重要线索。

【请按下面顺序排查并记录证据】

第一阶段：先确认现状（一次性收集）
1. 系统时间与时区、开机时长、负载、CPU/内存/交换分区：
   `date; uptime; nproc; free -m; cat /proc/loadavg; cat /proc/pressure/cpu /proc/pressure/io /proc/pressure/memory 2>/dev/null`
2. 磁盘与 inode：`df -h /vol1 /tmp /; df -i /vol1 | tail -2`
3. 应用状态：`appcenter-cli status lemon-music 2>&1 | head -20`；`ps -eo pid,ppid,user,%cpu,%mem,rss,etime,args --sort=-%cpu | head -15`，找出 node 进程的 CPU%、RSS、运行时长。
4. 应用版本：`grep -m1 '"version"' /vol1/@appcenter/lemon-music/package.json`

第二阶段：应用日志分析（最关键）
1. 看日志文件大小与更新时间：`ls -la /vol1/@appdata/lemon-music/log/`
2. 取最近 300~500 行原始日志通读，找出反复出现的报错/超时/重试/内存清理/定时任务：`tail -n 500 /vol1/@appdata/lemon-music/log/app.log`
3. 用命令统计最近日志里的关键模式次数并列出时间分布，至少包含：
   - 网络/音源类：`ETIMEDOUT|ECONNRESET|ECONNREFUSED|socket hang up|timeout|timed out|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|getaddrinfo|fetch failed|abort`
   - 资源/DB 类：`\[memory\]|RSS|SQLITE|SQLITE_BUSY|database is locked|ENOSPC|EACCES|EPERM|heap|out of memory`
   - 后台任务：`mix-warm|radio-probe|podcast-catalog|hacks-fm|discover-warm|library-watch|library\]|scan`
   - 前端/接口慢：`slow|took \d+ms|duration`（若日志有）
   示例：`grep -aE 'ETIMEDOUT|ECONNRESET|socket hang up|ENETUNREACH|EAI_AGAIN' /vol1/@appdata/lemon-music/log/app.log | tail -n 40`
   并统计最近 1 小时每分钟错误数，判断是否周期性爆发：`grep -aE 'ETIMEDOUT|socket hang up|ENETUNREACH|EAI_AGAIN' app.log | tail -n 2000 | cut -c1-20 | sort | uniq -c | tail -30`
4. 看日志里是否有崩溃重启痕迹：进程启动时间是否比开机时间短很多、日志里多次出现 `start user=` / `Lemon Music TCP at` / `SIGTERM` / 未捕获异常堆栈。

第三阶段：IPv4 / IPv6 出口专项（重点，判定标准必须写清）
1. 看网卡与路由：
   `ip -4 addr show scope global; ip -6 addr show scope global; ip -4 route; ip -6 route`
   注意：有没有全局 IPv6 地址、有没有 `default via fe80::...` 的 IPv6 默认路由；IPv6 地址是否 `deprecated`/`valid_lft` 异常。
2. 看 DNS：`cat /etc/resolv.conf | grep -v '^#'; resolvectl status 2>/dev/null | head -40`
3. 分别用 IPv4 和 IPv6 访问 3 个不同目标（建议：`https://www.baidu.com`、`https://www.cloudflare.com` 或 `https://api.github.com`、一个你日志里出现过的音源域名；不要带 token）：
   `curl -4 -m 6 -sS -o /dev/null -w 'v4 %{http_code} %{time_total}s\n' https://www.baidu.com || true`
   `curl -6 -m 6 -sS -o /dev/null -w 'v6 %{http_code} %{time_total}s\n' https://www.baidu.com || true`
   每个目标都记录 v4/v6 的 HTTP 状态码、耗时或错误信息（如 `Connection timed out`、`Network is unreachable`、`Could not resolve host`）。
4. 单独看 DNS 是否优先返回了 AAAA、解析是否慢：`getent ahosts www.baidu.com | head -6; time getent hosts www.baidu.com`
5. 检查是否有代理/旁路由/Docker 干扰：
   - 环境变量：`env | grep -i proxy`
   - 本机代理端口：`ss -lntup | grep -E 'clash|mihomo|openclash|adguard|v2ray|xray|sing-box|7890|7891|1080' || true`
   - Docker：`docker ps --format '{{.Names}} {{.Image}} {{.Ports}}' 2>/dev/null | head -20`
   - 若 Docker 里存在 Clash/OpenClash/AdGuard 等，只记录，不要改。
6. 应用监听形态：`cat /vol1/@appdata/lemon-music/config/listen-host.json 2>/dev/null`；`ss -lntp | grep 7983`；启动日志里 `LISTEN_HOST=` 的值。判断应用是否在监听 IPv6（`::` / `*:7983`）。
7. 从 NAS 本机访问应用自身接口（确认应用没死）：
   `curl -s -m 8 -o /dev/null -w 'local %{http_code} %{time_total}s\n' http://127.0.0.1:7983/`

IPv6 判定规则（必须按此下结论）：
- IPv4 全部 200、IPv6 不通/超时/报错 → 属于 NAS 的 **IPv6 出口异常**（运营商 IPv6 阻断、路由器 RA/前缀失效、光猫 IPv6 异常等）。这会表现为：应用访问支持 IPv6 的域名时，解析到 AAAA 后走 IPv6 卡住或超时重试，出现「刚打开还行、用一会/请求一多就卡」「播放中途卡住」「导入在线音源一直转圈」。
- IPv4 与 IPv6 都通（均 200 且耗时正常）→ 出口网络正常，**不能**把锅甩给 IPv6，继续查 NAS 资源与应用本身。
- IPv4 也不通 → 上游网络/DNS/路由器问题，优先级最高。

第四阶段：应用「用一会就卡」专项（结合时间）
1. 内存与 GC 压力：看 node 进程 RSS 是否随运行时间明显上涨（可间隔 30 秒采样 3 次 `ps -o rss,etimes -p <PID>`），看日志里 `[memory] RSS` 清理频率与是否有 RSS 接近阈值的记录。
2. SQLite 状态：`ls -la /vol1/@appdata/lemon-music/config/lx-music.db*`；用 python 只读查 `library_index` 总数、`settings` 里 `library.indexDirty`、最近是否有大写入（WAL 文件大小）。
3. 曲库规模与扫描：曲库多少首、最近是否正好在跑自动扫描/封面重扫（日志 `[library-watch]` / `[library]` 近期记录）。曲库过大 + 全量重扫会短时吃满 CPU/IO。
4. 后台任务是否与卡顿时间点重合：把日志里的任务开始/结束时间（`mix-warm`、`radio-probe`、`podcast-catalog`、`hacks-fm`）和「卡顿发生的时刻」对照。
5. 磁盘 IO 与 CPU 是否被别的进程抢占：`ps -eo pid,comm,%cpu,%mem --sort=-%cpu | head -10`；如有 `iostat` 可用：`iostat -x 1 3 2>/dev/null | tail -20`。看是否 `%wa`（iowait）高或某进程常驻高 CPU。
6. 高温降频（如果可见）：`cat /sys/class/thermal/thermal_zone*/temp 2>/dev/null`
7. 应用端口/网关是否健康：`curl -s -m 8 -o /dev/null -w '%{http_code} %{time_total}\n' http://127.0.0.1:7983/` 连续 3 次，观察耗时是否抖动极大。

第五阶段：客户端侧辅助确认（不能直连客户端时，给用户 3 条可操作的对比测试）
1. 用手机/电脑浏览器在「家庭 WiFi」与「4G/5G 流量」下分别访问，记录哪种卡。
2. 用「飞牛 IPv4 地址直连」与「域名访问」分别试，判断是否域名 AAAA/IPv6 链路问题。
3. 对比无痕窗口 / 换一个浏览器；若只有某个客户端卡，倾向客户端（浏览器缓存 / Service Worker / 手机内存），而非 NAS。
（只需把这三条作为建议列给我，不要远程操作我的手机/电脑。）

第六阶段：可直接尝试的修复建议（只给建议，不执行改动）
根据结论分三类给出，按优先级排序，并说明每条对应证据：
- 应用内：设置 → 公网 IPv6 开关（仅当 NAS/客户端 IPv6 链路有问题时关闭）、清理浏览器缓存、降低同时并发、错峰扫库等。
- 飞牛系统：网络设置关闭 IPv6 或设 IPv4 优先、DNS 换 223.5.5.5 / 119.29.29.29、检查路由器 RA/前缀、关掉旁路由或把 NAS 加入直连/白名单、检查 Docker 代理。
- 若判断是应用缺陷（例如某个接口固定超时、后台任务卡死、内存持续上涨）：请给出证据（日志关键行 + 时间点 + 复现步骤），说明「交给开发者继续定位”时需要带上的信息。

【最终输出格式（必须严格遵守）】
1. **一句话结论**：最可能根因是什么（例如：IPv6 出口异常 / NAS 资源争抢 / 应用本身 / 客户端）。
2. **置信度**：高 / 中 / 低，并说明依据来自哪几条证据。
3. **证据清单**：每条写成「命令 → 关键输出（截取 1~3 行）」。
4. **已排除项**：测过且正常的项，避免下次重复排查。
5. **给用户的处理步骤**：按顺序编号，写清在「应用内 / 飞牛设置 / 路由器 / 手机电脑」哪里操作，以及每一步预期结果。
6. **如果仍无法定位**：告诉我需要导出哪些文件给开发者（例如 `/vol1/@appdata/lemon-music/log/app.log` 最近 2000 行、`lx-music.db` 只读导出的统计、`ip -6 route` 输出），并说明导出命令。
7. 全程不要修改任何系统/应用配置；除非我在对话中明确同意，否则你只输出建议。

现在请开始：先确认你能否 SSH，再执行第一阶段到第三阶段，边执行边把关键输出贴出来，最后按上面的格式给出结论。
```

---

## 二、给转发者的备注（不用发给用户）

### 1. 这个用户为什么会被怀疑是 IPv6 问题？

上一轮给用户的排查口径是：

- `curl -4` 通、`curl -6` 不通 → IPv6 出口问题（运营商阻断 / 路由器 RA 异常），建议飞牛网络设置关 IPv6 或 IPv4 优先；
- v4/v6 都不通 → 查代理/旁路由/DNS；
- 都通 → 网络恢复，重试导入即可。

这个判定逻辑对「导入在线音源失败」是成立的，但**「用一会儿就卡」不一定是同一个原因**。结合应用代码，至少还有这几类可能，提示词里已让 AI 逐项验证：

| 可能原因 | 典型现象 | 日志/检查特征 |
|---|---|---|
| IPv6 出口异常 | 请求支持 IPv6 的域名时卡住、超时重试，导入/加载转圈，用一会或多点几下就卡 | `curl -6` 超时/报错；日志大量 `ETIMEDOUT`、`socket hang up`、`EAI_AGAIN` |
| 后台定时任务抢资源 | 开机约 1~3 分钟后、或每 6 小时整点附近卡一阵 | 卡顿时间点与 `[mix-warm]`、`[radio-probe]`、`[podcast-catalog]`、`[hacks-fm]` 日志重合 |
| 曲库自动扫描/封面重扫 | 刚升级、刚加目录、刚导入大量文件后卡 | `[library-watch]`、`[library] 重新校验` 日志；磁盘 IO / CPU 短时升高 |
| 内存/RSS 增长 | 使用越久越卡，重启应用后缓解 | `[memory] RSS ... 已清理缓存` 频繁；node RSS 随运行时间上涨 |
| 客户端/浏览器问题 | 只有某一台手机/某个浏览器卡，换设备正常 | NAS 侧日志无异常，接口耗时正常 |
| NAS 硬件/磁盘问题 | 整体卡、其它应用也慢 | `df -h` 满、`iostat` 的 `%wa` 高、温度高、负载高 |

### 2. 应用侧的已知对应点（方便你核对 AI 的结论）

- **IPv6 出口**：服务端发起音源/封面/插件的 HTTPS 请求没有强制 IPv4，Node 在双栈环境下可能优先走 IPv6；若 NAS 的 IPv6 只有地址/默认路由但实际不可达，每次请求都会等超时再回退，表现就是「卡」和「导入转圈」。
- **应用内「公网 IPv6」开关**（`设置 → 公网 IPv6`，`config/listen-host.json`）：只影响 Lemon Music 自己 7983 端口的监听（`::` 还是 `0.0.0.0`），**不影响**应用访问外网；不要把它当成 IPv6 出口问题的解药，它只和「客户端直连 7983 端口」相关。测试机当前是开启状态（`"host": "::"`），版本 1.2.43-12。
- 测试机（192.168.0.16）当前实测：IPv4/IPv6 出站都 200（baidu v6 0.15s、v4 0.15s），DNS 由 systemd-resolved 管理（127.0.0.53）。所以测试机本身没有 IPv6 出口问题，用户卡顿不能直接套用之前那条结论。

### 3. 如果用户不会用 AI，也可以直接跑这份最小采集

用户把以下输出贴回给你即可（只读）：

```bash
date; uptime; free -m; df -h /vol1
ps -eo pid,user,%cpu,%mem,rss,etime,args --sort=-%cpu | grep -E 'node|PID' | head -5
ip -6 addr show scope global | head -8; ip -6 route | head -8
for h in https://www.baidu.com https://www.cloudflare.com; do
  for v in 4 6; do
    curl -$v -m 6 -sS -o /dev/null -w "v$v $h %{http_code} %{time_total}s\n" "$h" || echo "v$v $h FAIL"
  done
done
tail -n 60 /vol1/@appdata/lemon-music/log/app.log
```
