<template>
  <div class="about-page">
    <header class="about-hero card">
      <div class="hero-brand">
        <div class="about-icon-wrap">
          <img :src="APP_ICON_URL" alt="" class="about-icon" />
        </div>
        <div class="hero-text">
          <div class="hero-title-row">
            <h1 class="about-title">{{ APP_DISPLAY_NAME }}</h1>
            <span class="version-pill">v{{ info?.currentVersion || '—' }}</span>
            <span v-if="updateCheckEnabled && info?.updateAvailable" class="badge-new">有新版</span>
            <span v-else-if="updateCheckEnabled && info?.latestVersion && !loading" class="badge-ok">已最新</span>
          </div>
          <p class="about-desc">{{ APP_DESCRIPTION }}</p>
        </div>
      </div>
      <div class="hero-actions">
        <button
          v-if="updateCheckEnabled"
          class="btn-sm btn-ghost"
          type="button"
          :disabled="loading"
          @click="loadInfo"
        >
          {{ loading ? '检测中…' : '检测更新' }}
        </button>
        <a :href="info?.repoUrl || REPO_URL" target="_blank" rel="noopener" class="btn-ghost btn-sm">GitHub</a>
      </div>
      <div class="hero-foot">
        <ul class="feature-chips">
          <li v-for="(line, i) in APP_FEATURES" :key="i">{{ line }}</li>
        </ul>
        <p v-if="updateCheckEnabled && !info?.updateAvailable" class="hero-meta">
          仓库最新
          <template v-if="loading">检测中…</template>
          <template v-else-if="info?.latestVersion"><code>v{{ info.latestVersion }}</code></template>
          <template v-else-if="info?.checkError">获取失败</template>
          <template v-else>暂无发布</template>
          <span v-if="info?.checkedAt" class="text-muted"> · {{ formatDate(info.checkedAt) }}</span>
        </p>
        <p v-if="updateCheckEnabled && info?.checkError && !info?.updateAvailable" class="text-muted meta-error">{{ info.checkError }}</p>
      </div>
    </header>

    <!-- 更新：仅提示新版本，安装请走飞牛应用中心 / GitHub Release -->
    <section v-if="info?.updateAvailable" ref="updateCardEl" class="update-card card">
      <div class="update-head">
        <div class="update-head-text">
          <h2 class="update-title">新版本 v{{ info.latestVersion }}</h2>
          <p class="update-sub">
            当前 v{{ info.currentVersion }}
            <template v-if="info.publishedAt"> · {{ formatDate(info.publishedAt) }}</template>
          </p>
        </div>
        <div class="update-head-actions">
          <a :href="info.releaseUrl || REPO_URL" target="_blank" rel="noopener" class="btn-ghost btn-sm">打开 Release</a>
        </div>
      </div>

      <pre v-if="info.releaseNotes" class="update-notes">{{ info.releaseNotes }}</pre>
      <p v-else class="update-notes-empty">暂无正文说明，可到 GitHub Release 查看。</p>

      <p class="update-install-line">
        本应用不提供应用内自动安装。请到<strong>飞牛应用中心 → 应用更新</strong>升级；或打开 Release 下载安装包，在应用中心「手动安装」选择该文件。
      </p>
    </section>

    <div class="about-connect">
      <section class="about-card card community-card">
        <div class="tip-head">
          <h2 class="section-title">交流反馈</h2>
          <span class="tip-badge">{{ communityName }}</span>
        </div>
        <div class="tip-body community-body">
          <div class="tip-info">
            <p class="tip-lead">加群反馈问题、交流用法，或获取安装与更新帮助。</p>
            <p class="tip-desc">扫码或复制群号加入即可，欢迎一起聊聊。</p>
          </div>
          <div
            v-for="g in qqGroups"
            :key="g.id"
            class="community-group"
          >
            <figure class="community-qr">
              <img
                :src="g.qrUrl"
                :alt="`${communityName} 二维码`"
                class="community-qr-img"
                width="220"
                height="220"
              />
              <figcaption>QQ 扫一扫加群</figcaption>
            </figure>
            <div class="community-id-row">
              <span class="community-id-label">群号</span>
              <code class="community-id">{{ g.id }}</code>
              <button type="button" class="btn-ghost btn-sm" @click="copyGroupId(g.id)">
                {{ copiedGroupId === g.id ? '已复制' : '复制' }}
              </button>
            </div>
            <a
              class="btn-primary btn-sm community-join"
              :href="qqJoinUrl(g.id)"
              target="_blank"
              rel="noopener noreferrer"
            >
              打开 QQ 加群
            </a>
          </div>
        </div>
      </section>

      <section class="about-card card tip-card">
        <div class="tip-head">
          <h2 class="section-title">支持开发</h2>
          <span class="tip-badge">自愿 · 无付费门槛</span>
        </div>
        <div class="tip-body">
          <div class="tip-info">
            <p class="tip-lead">如果柠檬音乐陪你听过好歌，请我喝杯咖啡吧。</p>
            <p class="tip-desc">功能照旧免费，赞赏纯属心意，微信扫码即可。</p>
          </div>
          <figure class="tip-qr">
            <button
              type="button"
              class="tip-qr-btn"
              title="放大查看赞赏码"
              @click="tipQrOpen = true"
            >
              <img :src="tipQrUrl" alt="微信赞赏码" class="tip-qr-img" width="240" height="300" />
            </button>
            <figcaption>微信扫一扫 · 点图可放大</figcaption>
          </figure>
          <p class="tip-foot">谢谢每一位愿意停下来听听歌的朋友。</p>
        </div>
      </section>

      <section class="about-card card ops-card">
        <div class="ops-head">
          <div class="ops-head-text">
            <h2 class="section-title">排查与日志</h2>
            <p class="log-path-desc">
              主日志一般为 <code>app.log</code>，依赖安装看 <code>npm-install.log</code>。
            </p>
          </div>
          <button
            v-if="isAdminUser"
            class="btn-ghost btn-sm"
            type="button"
            @click="loadServerHealth"
            :disabled="healthLoading"
          >
            {{ healthLoading ? '刷新中…' : '刷新状态' }}
          </button>
        </div>

        <div class="ops-path-grid">
          <div class="log-path-row">
            <span class="log-path-label">日志目录</span>
            <code class="log-path-value" :title="info?.logDir || ''">{{ info?.logDir || (loading ? '检测中…' : '暂不可用') }}</code>
            <button
              type="button"
              class="btn-ghost btn-sm"
              :disabled="!info?.logDir"
              @click="copyLogPath('dir')"
            >
              {{ logDirCopied ? '已复制' : '复制' }}
            </button>
          </div>
          <div class="log-path-row">
            <span class="log-path-label">主日志</span>
            <code class="log-path-value" :title="info?.appLogPath || ''">{{ info?.appLogPath || (loading ? '检测中…' : '暂不可用') }}</code>
            <button
              type="button"
              class="btn-ghost btn-sm"
              :disabled="!info?.appLogPath"
              @click="copyLogPath('app')"
            >
              {{ appLogCopied ? '已复制' : '复制' }}
            </button>
          </div>
        </div>
        <p v-if="info && info.logDirExists === false" class="log-path-hint">
          当前目录尚未创建（本地开发或未写入过日志时常见）。飞牛上启用后一般会出现在 <code>/vol*/@appdata/lemon-music/log</code>。
        </p>

        <template v-if="isAdminUser">
          <div class="ops-divider" />
          <div class="ops-health-block">
            <p v-if="serverHealth" class="ops-health-line">
              已运行 {{ formatUptime(serverHealth.uptime) }} ·
              内存约 {{ serverHealth.memory.rssMB }} MB ·
              扫描 {{ serverHealth.scan.running ? '进行中' : '空闲' }} ·
              下载 {{ serverHealth.downloads?.running || 0 }} 进行中 / {{ serverHealth.downloads?.pending || 0 }} 排队
            </p>
            <p v-else class="log-path-hint">无法获取服务状态，请确认服务已启动后点击刷新。</p>
            <details v-if="serverHealth?.memoryGuard" class="memory-details">
              <summary>
                内存缓存守护
                <span
                  class="memory-guard-badge"
                  :class="serverHealth.memoryGuard.nearLimit ? 'warn' : 'ok'"
                >
                  {{ serverHealth.memoryGuard.nearLimit ? '接近清理阈值' : '正常' }}
                </span>
              </summary>
              <dl class="health-meta-list">
                <div class="health-meta-row">
                  <dt>RSS / 软限制 / 硬限制</dt>
                  <dd>
                    {{ serverHealth.memoryGuard.rssMB }} / {{ serverHealth.memoryGuard.rssSoftLimitMB }} / {{ serverHealth.memoryGuard.rssHardLimitMB }} MB
                  </dd>
                </div>
                <div class="health-meta-row">
                  <dt>试听链接缓存</dt>
                  <dd>{{ formatCacheStat(serverHealth.memoryGuard.caches?.playUrl) }}</dd>
                </div>
                <div class="health-meta-row">
                  <dt>专辑详情缓存</dt>
                  <dd>{{ formatCacheStat(serverHealth.memoryGuard.caches?.album) }}</dd>
                </div>
                <div class="health-meta-row">
                  <dt>歌单解析缓存</dt>
                  <dd>{{ formatCacheStat(serverHealth.memoryGuard.caches?.playlist) }}</dd>
                </div>
                <div class="health-meta-row">
                  <dt>自动清理次数</dt>
                  <dd>{{ serverHealth.memoryGuard.trimCount || 0 }} 次</dd>
                </div>
                <div class="health-meta-row">
                  <dt>上次清理</dt>
                  <dd>{{ formatHealthTime(serverHealth.memoryGuard.lastTrimAt) }}</dd>
                </div>
                <div class="health-meta-row">
                  <dt>上次检查</dt>
                  <dd>{{ formatHealthTime(serverHealth.memoryGuard.lastCheckAt) }}</dd>
                </div>
                <div v-if="serverHealth.memoryGuard.lastTrimRssMB" class="health-meta-row">
                  <dt>上次清理时 RSS</dt>
                  <dd>约 {{ serverHealth.memoryGuard.lastTrimRssMB }} MB</dd>
                </div>
              </dl>
              <p class="memory-guard-tip">
                RSS 超过 {{ serverHealth.memoryGuard.rssSoftLimitMB }} MB 时会自动裁剪试听/专辑/歌单缓存；超过 {{ serverHealth.memoryGuard.rssHardLimitMB }} MB 时清空相关缓存。
              </p>
            </details>
          </div>
        </template>
      </section>
    </div>

    <section class="about-card card protocol-card">
      <h2 class="section-title">开放协议 · 可作为服务器</h2>
      <p class="protocol-intro">
        柠檬音乐不只是 Web 前端，本身也可作为服务端运行：第三方播放器可通过
        <b>Subsonic / OpenSubsonic</b> 连接曲库与播客；社区客户端可通过
        <b>柠檬开放 API</b> 对接完整能力。两者与本站 Web 并存，互不影响。
      </p>
      <div class="protocol-grid">
        <article class="protocol-item">
          <div class="protocol-item-head">
            <h3 class="protocol-name">Subsonic / OpenSubsonic</h3>
            <code class="protocol-path">/rest</code>
          </div>
          <p class="protocol-desc">
            兼容 Symfonium、Amperfy、Ultrasonic、Flacbox、箭头音乐等客户端。
            支持曲库浏览 / 搜索 / 流媒体、歌单收藏、播客（OpenSubsonic）、情绪地图扩展；
            鉴权可用登录密码、连接密码（Token）或 API Key，也可发放访客凭证。
          </p>
          <ul class="protocol-points">
            <li>服务根地址填本站主机即可，多数 App 会自动请求 <code>/rest</code></li>
            <li>连接信息在「设置 → 账号管理 → Subsonic 连接」复制</li>
          </ul>
          <div class="protocol-links">
            <a class="btn-ghost btn-sm" :href="subsonicDocUrl" target="_blank" rel="noopener">协议文档</a>
            <a class="btn-ghost btn-sm" :href="subsonicPodcastDocUrl" target="_blank" rel="noopener">播客接口</a>
            <RouterLink class="btn-primary btn-sm" to="/settings">去配置</RouterLink>
          </div>
        </article>

        <article class="protocol-item">
          <div class="protocol-item-head">
            <h3 class="protocol-name">柠檬开放 API</h3>
            <code class="protocol-path">/api/v1</code>
          </div>
          <p class="protocol-desc">
            柠檬自有协议，面向社区原生客户端与脚本（如 iOS / Android 客户端）。
            提供登录、曲库、搜索、播放票、下载、播客、网络电台等完整能力；请在请求中带
            <code>X-Lemon-Client</code> 便于统计区分各 App。
          </p>
          <ul class="protocol-points">
            <li>推荐前缀 <code>/api/v1</code>（与 Web 使用的 <code>/api</code> 同源）</li>
            <li>本机可直接打开交互式 Swagger 文档，无需额外部署</li>
            <li>网络电台（自建流 / Radio Browser）见文档链接</li>
          </ul>
          <div class="protocol-links">
            <a class="btn-primary btn-sm" :href="lemonApiDocsUrl" target="_blank" rel="noopener">交互文档</a>
            <a class="btn-ghost btn-sm" :href="radioDocUrl" target="_blank" rel="noopener">网络电台</a>
            <a class="btn-ghost btn-sm" :href="openApiDocUrl" target="_blank" rel="noopener">说明文档</a>
            <a class="btn-ghost btn-sm" :href="openApiSpecUrl" target="_blank" rel="noopener">OpenAPI</a>
          </div>
        </article>
      </div>
    </section>

    <section
      v-if="isAdminUser"
      class="about-card card account-recover-card"
      role="button"
      tabindex="0"
      @click="accountRecoverOpen = true"
      @keydown.enter.prevent="accountRecoverOpen = true"
      @keydown.space.prevent="accountRecoverOpen = true"
    >
      <div class="account-recover-head">
        <h2 class="section-title">账号恢复</h2>
        <span class="account-recover-cta">查看步骤</span>
      </div>
      <p class="account-recover-desc">
        忘记登录密码时，用命令行重置即可，<b>只改密码</b>，不会清空歌单、收藏或音乐文件。
        记得密码时去「设置 → 账号管理」。
      </p>
    </section>

    <p class="about-export-hint">
      本地播放失败或页面报错时，点下面按钮导出最近运行日志，发给开发者即可排查（不含登录密码）。
    </p>
    <div class="about-export-row">
      <button
        type="button"
        class="btn-ghost btn-sm"
        :disabled="exportingLogs"
        @click="exportRuntimeLogs"
      >
        {{ exportingLogs ? '导出中…' : exportedLogs ? '已导出' : '导出运行日志' }}
      </button>
    </div>
    <p class="about-footer">© {{ new Date().getFullYear() }} {{ APP_NAME }}</p>
  </div>

  <div
    v-if="tipQrOpen"
    class="notes-modal-mask tip-qr-mask"
    @click.self="tipQrOpen = false"
  >
    <div
      class="tip-qr-dialog"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tip-qr-title"
    >
      <div class="notes-modal-head">
        <h3 id="tip-qr-title">微信赞赏码</h3>
        <button type="button" class="btn-ghost btn-xs" @click="tipQrOpen = false">关闭</button>
      </div>
      <img :src="tipQrUrl" alt="微信赞赏码大图" class="tip-qr-dialog-img" />
      <p class="tip-qr-dialog-hint">打开微信「扫一扫」识别即可，金额随意。</p>
    </div>
  </div>

  <div
    v-if="accountRecoverOpen"
    class="notes-modal-mask"
    @click.self="accountRecoverOpen = false"
  >
    <div
      class="notes-modal account-recover-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="account-recover-title"
    >
      <div class="notes-modal-head">
        <h3 id="account-recover-title">账号恢复</h3>
        <button type="button" class="btn-ghost btn-xs" @click="accountRecoverOpen = false">关闭</button>
      </div>
      <div class="account-recover-modal-body">
        <p class="account-info-text">
          在命令行重置登录密码，<b>只改密码</b>，不会清空歌单、收藏或音乐文件。
          文件管理器改不了这个密码；记得密码时直接去「设置 → 账号管理」。
        </p>

        <div class="account-actions">
          <div class="account-action">
            <h4 class="action-title">飞牛 NAS</h4>
            <ol class="action-steps">
              <li>控制面板开启 SSH → 打开「终端」，用<b>飞牛系统账号</b>登录（也可用电脑 <code>ssh 飞牛用户名@NAS的IP</code>）。</li>
              <li>需已安装应用中心 <b>Node.js v22</b>。飞牛终端里<b>不要用 npm</b>（会报 command not found）。</li>
              <li>配置在 <code>@appdata</code>，不是 <code>@appconf</code>。不在 vol1 时把命令里的路径改成实际卷。</li>
            </ol>
            <div class="cmd-wrap">
              <div class="cmd-label-row">
                <span class="cmd-label">1. 列出柠檬音乐账号</span>
                <button type="button" class="btn-ghost btn-xs" @click.stop="copyCmd(CMD_NAS_LIST, 'nas-list')">
                  {{ copiedCmdKey === 'nas-list' ? '已复制' : '复制' }}
                </button>
              </div>
              <pre class="cmd-block">{{ CMD_NAS_LIST }}</pre>
            </div>
            <div class="cmd-wrap">
              <div class="cmd-label-row">
                <span class="cmd-label">2. 重置密码（换成你的用户名和新密码）</span>
                <button type="button" class="btn-ghost btn-xs" @click.stop="copyCmd(CMD_NAS_RESET, 'nas-reset')">
                  {{ copiedCmdKey === 'nas-reset' ? '已复制' : '复制' }}
                </button>
              </div>
              <pre class="cmd-block">{{ CMD_NAS_RESET }}</pre>
            </div>
          </div>

          <div class="account-action">
            <h4 class="action-title">本地测试端 / Docker</h4>
            <p class="action-desc">仅在本地测试端或 Docker 容器内使用；飞牛请用上面的命令。</p>
            <div class="cmd-wrap">
              <div class="cmd-label-row">
                <span class="cmd-label">本地测试端</span>
                <button type="button" class="btn-ghost btn-xs" @click.stop="copyCmd(CMD_LOCAL, 'local')">
                  {{ copiedCmdKey === 'local' ? '已复制' : '复制' }}
                </button>
              </div>
              <pre class="cmd-block">{{ CMD_LOCAL }}</pre>
            </div>
            <div class="cmd-wrap">
              <div class="cmd-label-row">
                <span class="cmd-label">Docker Compose</span>
                <button type="button" class="btn-ghost btn-xs" @click.stop="copyCmd(CMD_DOCKER, 'docker')">
                  {{ copiedCmdKey === 'docker' ? '已复制' : '复制' }}
                </button>
              </div>
              <pre class="cmd-block">{{ CMD_DOCKER }}</pre>
            </div>
          </div>
        </div>

        <div class="account-tip">
          <span class="account-tip-icon" aria-hidden="true">ℹ</span>
          <ul class="account-tip-list">
            <li>账号库：<code>lx-music.db</code>，飞牛默认 <code>/vol1/@appdata/lemon-music/config/</code>。</li>
            <li>提示「没有任何用户」时执行：<code>find /vol1 /vol2 -name "lx-music.db"</code>，把找到的目录填进 <code>CONFIG_PATH</code>。</li>
            <li>重置后刷新登录页；若仍自动登录，清除本站 Cookie 或改用无痕窗口。</li>
          </ul>
        </div>
      </div>
      <div class="notes-modal-foot">
        <button type="button" class="btn-primary btn-sm" @click="accountRecoverOpen = false">知道了</button>
      </div>
    </div>
  </div>

  <div v-if="toast" class="toast" :class="toast.type">{{ toast.text }}</div>
</template>

<script setup>
defineOptions({ name: 'About' })
import { ref, computed, onMounted, onUnmounted } from 'vue'
import { RouterLink } from 'vue-router'
import { api } from '../api.js'
import { checkForUpdate, hasUpdate } from '../composables/useUpdateCheck.js'
import { APP_NAME, APP_DISPLAY_NAME, APP_DESCRIPTION, APP_FEATURES, REPO_URL } from '../constants/app.js'
import { isAdmin as isAdminUser } from '../utils/auth.js'
import { copyToClipboard } from '../utils/clipboard.js'
import { APP_ICON_URL } from '../utils/appIcon.js'
import { theme } from '../utils/theme.js'
import { formatRuntimeLogText, downloadTextFile, logRuntime } from '../utils/runtimeLog.js'
import { withBase } from '../utils/appBase.js'

const subsonicDocUrl = `${REPO_URL}/blob/main/docs/subsonic.md`
const subsonicPodcastDocUrl = `${REPO_URL}/blob/main/docs/subsonic.md#podcast-api`
const openApiDocUrl = `${REPO_URL}/blob/main/docs/open-api.md`
const radioDocUrl = `${REPO_URL}/blob/main/docs/radio.md`
const lemonApiDocsUrl = withBase('/api/docs')
const openApiSpecUrl = withBase('/api/openapi.json')

/** 群号 / 二维码：服务端每天从 GitHub README 拉取一次，缺省再回落（站内图走 withBase，适配网关前缀） */
const CLOSED_QQ_GROUP_IDS = new Set(['1126326017'])
const FALLBACK_QQ_GROUPS = [
  { label: 'QQ群', id: '1104393408', qrUrl: withBase('/qq-group-qr.png'), hasQr: true },
]
const FALLBACK_QQ_GROUP_NAME = '飞牛柠檬🍋muisc'
const TIP_QR_LIGHT = withBase('/tip-qr-light.png')
const TIP_QR_DARK = withBase('/tip-qr-dark.png')

function resolveCommunityQrUrl(raw, groupId) {
  const fallback = `/api/about/community-qr?v=${encodeURIComponent(groupId || '')}`
  return withBase(String(raw || fallback).trim() || fallback)
}

function isOpenQqGroupId(id) {
  const s = String(id || '').trim()
  return Boolean(s) && !CLOSED_QQ_GROUP_IDS.has(s)
}

const communityName = computed(() => String(info.value?.community?.groupName || FALLBACK_QQ_GROUP_NAME))
const qqGroups = computed(() => {
  const list = info.value?.community?.groups
  if (Array.isArray(list) && list.length) {
    const open = list.filter((g) => isOpenQqGroupId(g?.id))
    return open.map((g, i) => ({
      label: String(open.length > 1 ? (g.label || `${i + 1}群`) : 'QQ群'),
      id: String(g.id),
      qrUrl: resolveCommunityQrUrl(g.qrUrl, g.id),
      hasQr: Boolean(g.hasQr ?? true),
    }))
  }
  const legacyId = String(info.value?.community?.groupId || '').trim()
  const legacyQr = String(info.value?.community?.qrUrl || '').trim()
  if (isOpenQqGroupId(legacyId)) {
    return [{
      label: 'QQ群',
      id: legacyId,
      qrUrl: resolveCommunityQrUrl(legacyQr, legacyId),
      hasQr: true,
    }]
  }
  return FALLBACK_QQ_GROUPS
})
function qqJoinUrl(id) {
  return `https://qm.qq.com/cgi-bin/qm/qr?_wv=1027&jump_from=webapi&noverify=0&group_code=${encodeURIComponent(id)}`
}
const tipQrUrl = computed(() => (theme.value === 'light' ? TIP_QR_LIGHT : TIP_QR_DARK))

const info = ref(null)
const loading = ref(false)
const updateCheckEnabled = computed(() => Boolean(info.value?.updateCheckEnabled))
const serverHealth = ref(null)
const copiedGroupId = ref('')
const logDirCopied = ref(false)
const appLogCopied = ref(false)
const exportingLogs = ref(false)
const exportedLogs = ref(false)
let groupCopyTimer = null
let logDirCopyTimer = null
let appLogCopyTimer = null

const toast = ref(null)
let toastTimer = null

const accountRecoverOpen = ref(false)
const tipQrOpen = ref(false)
const copiedCmdKey = ref('')
let copiedCmdTimer = null

const CMD_NAS_LIST = 'PATH=/var/apps/nodejs_v22/target/bin:$PATH CONFIG_PATH=/vol1/@appdata/lemon-music/config node /var/apps/lemon-music/target/scripts/reset-password.js --list'
const CMD_NAS_RESET = 'PATH=/var/apps/nodejs_v22/target/bin:$PATH CONFIG_PATH=/vol1/@appdata/lemon-music/config node /var/apps/lemon-music/target/scripts/reset-password.js 用户名 新密码'
const CMD_LOCAL = `npm run auth:reset-password -- --list
npm run auth:reset-password -- 用户名 新密码`
const CMD_DOCKER = `docker compose exec lemon-music node scripts/reset-password.js --list
docker compose exec lemon-music node scripts/reset-password.js 用户名 新密码`

async function copyCmd(text, key) {
  const ok = await copyToClipboard(text)
  if (!ok) return
  copiedCmdKey.value = key
  if (copiedCmdTimer) clearTimeout(copiedCmdTimer)
  copiedCmdTimer = setTimeout(() => { copiedCmdKey.value = '' }, 2000)
}

function showToast(text, type = 'info') {
  toast.value = { text, type }
  if (toastTimer) clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { toast.value = null }, 3200)
}

async function copyText(text, onOk) {
  const val = String(text || '').trim()
  if (!val) return
  const ok = await copyToClipboard(val)
  if (ok) onOk?.()
}

async function exportRuntimeLogs() {
  if (exportingLogs.value) return
  exportingLogs.value = true
  try {
    logRuntime('info', 'about', 'export runtime log')
    const sections = []
    try {
      const res = await api.about.diagnostics()
      const data = res?.data || res || {}
      const envLines = [
        `version: ${data.currentVersion || info.value?.currentVersion || ''}`,
        `node: ${data.node || ''}`,
        `platform: ${data.platform || ''}`,
        `uptimeSec: ${data.uptimeSec ?? ''}`,
        `logDir: ${data.logDir || ''}`,
        `generatedAt: ${data.generatedAt || ''}`,
      ]
      sections.push({ title: '--- 服务环境 ---', body: envLines.join('\n') })
      if (data.recentText) {
        sections.push({ title: '--- 服务端近期记录 ---', body: data.recentText })
      }
      for (const [name, text] of Object.entries(data.tails || {})) {
        sections.push({ title: `--- 服务日志 ${name} ---`, body: text })
      }
    } catch (e) {
      sections.push({ title: '--- 服务端日志 ---', body: `获取失败：${e?.message || e}` })
    }
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
    const ver = String(info.value?.currentVersion || '').replace(/[^\d.]+/g, '') || 'unknown'
    downloadTextFile(`lemon-music-log-v${ver}-${stamp}.txt`, formatRuntimeLogText(sections))
    exportedLogs.value = true
    showToast('已导出运行日志', 'success')
    window.setTimeout(() => { exportedLogs.value = false }, 2500)
  } catch (e) {
    showToast(e?.message || '导出失败', 'error')
  } finally {
    exportingLogs.value = false
  }
}

async function copyLogPath(kind) {
  if (kind === 'app') {
    await copyText(info.value?.appLogPath, () => {
      appLogCopied.value = true
      if (appLogCopyTimer) clearTimeout(appLogCopyTimer)
      appLogCopyTimer = setTimeout(() => { appLogCopied.value = false }, 2000)
    })
    return
  }
  await copyText(info.value?.logDir, () => {
    logDirCopied.value = true
    if (logDirCopyTimer) clearTimeout(logDirCopyTimer)
    logDirCopyTimer = setTimeout(() => { logDirCopied.value = false }, 2000)
  })
}

async function copyGroupId(id) {
  const value = String(id || '').trim()
  if (!value) return
  const ok = await copyToClipboard(value)
  if (!ok) return
  copiedGroupId.value = value
  if (groupCopyTimer) clearTimeout(groupCopyTimer)
  groupCopyTimer = setTimeout(() => { copiedGroupId.value = '' }, 2000)
}

const healthLoading = ref(false)

function onAboutKeydown(e) {
  if (e.key !== 'Escape') return
  if (tipQrOpen.value) {
    tipQrOpen.value = false
    return
  }
  if (accountRecoverOpen.value) {
    accountRecoverOpen.value = false
    return
  }
}

onMounted(() => {
  loadInfo()
  if (isAdminUser.value) loadServerHealth()
  window.addEventListener('keydown', onAboutKeydown)
})

onUnmounted(() => {
  window.removeEventListener('keydown', onAboutKeydown)
  if (groupCopyTimer) clearTimeout(groupCopyTimer)
  if (logDirCopyTimer) clearTimeout(logDirCopyTimer)
  if (appLogCopyTimer) clearTimeout(appLogCopyTimer)
  if (toastTimer) clearTimeout(toastTimer)
  if (copiedCmdTimer) clearTimeout(copiedCmdTimer)
})

async function loadServerHealth() {
  healthLoading.value = true
  try {
    serverHealth.value = await api.health()
  } catch {
    serverHealth.value = null
  } finally {
    healthLoading.value = false
  }
}

function formatCacheStat(cache) {
  if (!cache) return '—'
  const inflight = cache.inflight ? `，进行中 ${cache.inflight}` : ''
  return `${cache.size || 0} / ${cache.maxEntries || 0}${inflight}`
}

function formatHealthTime(iso) {
  if (!iso) return '尚未触发'
  return formatDate(iso)
}

function formatUptime(seconds = 0) {
  const s = Math.max(0, Number(seconds) || 0)
  if (s < 60) return `${s} 秒`
  if (s < 3600) return `${Math.floor(s / 60)} 分钟`
  if (s < 86400) return `${Math.floor(s / 3600)} 小时`
  return `${Math.floor(s / 86400)} 天`
}

async function loadInfo() {
  loading.value = true
  try {
    info.value = await checkForUpdate()
  } catch (e) {
    info.value = {
      currentVersion: '—',
      latestVersion: null,
      updateAvailable: false,
      checkError: e.message,
      repoUrl: REPO_URL,
    }
    hasUpdate.value = false
  } finally {
    loading.value = false
  }
}

function formatDate(iso) {
  if (!iso) return '—'
  try {
    return new Date(iso).toLocaleString('zh-CN')
  } catch {
    return iso
  }
}
</script>

<style scoped>
.about-page {
  width: 100%;
  max-width: none;
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: 14px;
  box-sizing: border-box;
}

/* 交流 + 打赏 + 排查：同一排铺满 */
.about-connect {
  display: grid;
  grid-template-columns: minmax(0, 1.15fr) minmax(260px, 0.85fr) minmax(0, 1.1fr);
  gap: 14px;
  align-items: stretch;
}

/* ── 顶部横条品牌区 ── */
.about-hero {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 12px 16px;
  padding: 16px 18px;
}

.hero-brand {
  display: flex;
  align-items: center;
  gap: 16px;
  min-width: 0;
  flex: 1;
}

.about-icon-wrap {
  width: 68px;
  height: 68px;
  border-radius: 16px;
  background: var(--lemon-gradient);
  display: flex;
  align-items: center;
  justify-content: center;
  box-shadow: var(--lemon-glow);
  flex-shrink: 0;
}

.about-icon {
  width: 42px;
  height: 42px;
  border-radius: 10px;
  object-fit: cover;
  filter: brightness(1.05);
}

.hero-text {
  min-width: 0;
}

.hero-title-row {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  margin-bottom: 4px;
}

.about-title {
  font-size: 20px;
  font-weight: 700;
  color: var(--text);
  margin: 0;
  line-height: 1.3;
}

.version-pill {
  font-size: 12px;
  font-weight: 500;
  color: var(--text-muted);
  background: var(--bg-input);
  border: 1px solid var(--border-light);
  padding: 2px 10px;
  border-radius: var(--radius-pill);
}

.about-privacy-hint {
  margin: 0.5rem 0 0;
  font-size: 0.8125rem;
  line-height: 1.5;
  color: var(--text-muted, #888);
  max-width: 36rem;
}
.about-desc {
  font-size: 13px;
  color: var(--text-secondary);
  line-height: 1.5;
  margin: 0;
  max-width: none;
}

.about-repo {
  font-size: 12px;
  color: var(--accent);
  word-break: break-all;
  transition: color 0.15s;
}
.about-repo:hover { color: var(--accent-hover); }

.hero-actions {
  display: flex;
  flex-direction: row;
  flex-wrap: wrap;
  gap: 8px;
  flex-shrink: 0;
}

.hero-foot {
  grid-column: 1 / -1;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding-top: 12px;
  border-top: 1px solid var(--border-light);
}

.feature-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  list-style: none;
  margin: 0;
  padding: 0;
}

.feature-chips li {
  font-size: 12px;
  line-height: 1.4;
  color: var(--text-secondary);
  background: var(--bg-input);
  border: 1px solid var(--border-light);
  padding: 4px 10px;
  border-radius: var(--radius-pill);
}

.hero-meta {
  margin: 0;
  font-size: 12px;
  color: var(--text-secondary);
  line-height: 1.5;
}

/* ── 更新卡片（应用内静默下载安装；不可用时回退手动保存） ── */
.update-card {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 16px 18px;
  background: var(--accent-muted);
  border-color: var(--brand-border);
}
.update-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}
.update-title {
  margin: 0;
  font-size: 15px;
  font-weight: 650;
  color: var(--accent);
}
.update-sub {
  margin: 4px 0 0;
  font-size: 12px;
  color: var(--text-secondary);
}
.update-head-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.notes-modal-mask {
  position: fixed;
  inset: 0;
  z-index: 260;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  background: rgba(0, 0, 0, 0.55);
}
.notes-modal {
  display: flex;
  flex-direction: column;
  width: min(640px, 100%);
  max-height: min(80vh, 640px);
  border-radius: 14px;
  background: var(--bg-elevated, #1c1f26);
  border: 1px solid rgba(255, 255, 255, 0.1);
  box-shadow: 0 18px 48px rgba(0, 0, 0, 0.45);
  overflow: hidden;
}
.notes-modal-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 14px 16px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.08);
}
.notes-modal-head h3 {
  margin: 0;
  font-size: 15px;
  font-weight: 650;
  color: var(--text);
}
.notes-modal-body {
  flex: 1;
  margin: 0;
  padding: 14px 16px;
  overflow: auto;
  white-space: pre-wrap;
  word-break: break-word;
  font-family: inherit;
  font-size: 13px;
  line-height: 1.65;
  color: var(--text-secondary);
}
.notes-modal-empty {
  flex: 1;
  margin: 0;
  padding: 14px 16px;
  font-size: 13px;
  color: var(--text-secondary);
}
.notes-modal-hint,
.notes-modal-warn {
  margin: 0;
  padding: 0 16px 12px;
  font-size: 12px;
  line-height: 1.5;
}
.notes-modal-hint {
  color: var(--text-secondary);
}
.notes-modal-warn {
  color: #f0a34a;
}
.notes-modal-foot {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 10px;
  padding: 12px 16px;
  border-top: 1px solid rgba(255, 255, 255, 0.08);
}
.auto-unavailable {
  color: var(--text-secondary);
}
.update-notes {
  margin: 0;
  padding: 10px 12px;
  max-height: 220px;
  overflow: auto;
  border-radius: 10px;
  background: var(--bg-secondary, rgba(255, 255, 255, 0.03));
  border: 1px solid var(--border-color, rgba(255, 255, 255, 0.08));
  white-space: pre-wrap;
  word-break: break-word;
  font-family: inherit;
  font-size: 12.5px;
  line-height: 1.65;
  color: var(--text-secondary);
}
.update-notes-empty {
  margin: 0;
  font-size: 12px;
  color: var(--text-secondary);
}
.update-install {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.update-install-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--text);
}
.update-install-line {
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--text-secondary);
}
.auto-update-box {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
  margin-bottom: 10px;
  padding: 10px 12px;
  border: 1px solid var(--border-color, rgba(255, 255, 255, 0.08));
  border-radius: 10px;
  background: var(--bg-secondary, rgba(255, 255, 255, 0.03));
}
.auto-update-box .fpk-mirror-hint {
  margin: 0;
}
.fpk-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.fpk-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  text-decoration: none;
}
.fpk-btn-strong {
  font-weight: 700;
  box-shadow: 0 0 0 1px rgba(255, 140, 0, 0.45), 0 4px 14px rgba(255, 140, 0, 0.28);
}
.fpk-btn:disabled {
  opacity: 0.65;
  cursor: wait;
}
.fpk-size {
  font-size: 11px;
  opacity: 0.75;
  font-weight: 500;
}
.fpk-mirror-hint {
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--accent, #f59e0b);
}
.fpk-progress-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px 12px;
  border-radius: 8px;
  background: color-mix(in srgb, var(--accent, #3b82f6) 10%, transparent);
  border: 1px solid color-mix(in srgb, var(--accent, #3b82f6) 28%, transparent);
}
.fpk-progress-head,
.fpk-progress-meta {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  color: var(--text-secondary);
}
.fpk-progress-head {
  font-weight: 600;
  color: var(--text);
}
.fpk-progress-track {
  height: 8px;
  border-radius: 999px;
  overflow: hidden;
  background: rgba(255, 255, 255, 0.08);
}
.fpk-progress-bar {
  height: 100%;
  border-radius: inherit;
  background: linear-gradient(90deg, var(--accent, #3b82f6), color-mix(in srgb, var(--accent, #3b82f6) 70%, #fff));
  transition: width 0.2s ease;
}
.fpk-progress-name {
  max-width: 55%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.fpk-save-path,
.fpk-saved-ok,
.fpk-error {
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}
.fpk-save-path {
  color: var(--text-secondary);
}
.fpk-save-path code,
.fpk-saved-ok code {
  font-size: 11px;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.fpk-saved-ok {
  color: var(--success, #16a34a);
}
.fpk-error {
  color: var(--danger, #dc2626);
}
.about-page .btn-xs {
  padding: 2px 8px;
  font-size: 11px;
  line-height: 1.4;
  flex-shrink: 0;
}
.fpk-tip {
  margin: 0;
  padding: 8px 10px;
  border-radius: 8px;
  font-size: 12px;
  line-height: 1.55;
  color: var(--text);
  background: rgba(255, 180, 60, 0.12);
  border: 1px solid rgba(255, 180, 60, 0.28);
}
.toast {
  position: fixed;
  bottom: 80px;
  right: 24px;
  padding: 10px 20px;
  border-radius: var(--radius, 8px);
  font-size: 14px;
  z-index: 1000;
  box-shadow: var(--shadow, 0 8px 24px rgba(0, 0, 0, 0.25));
  max-width: min(420px, calc(100vw - 24px));
}
.toast.success { background: var(--success, #16a34a); color: #fff; }
.toast.error { background: var(--error, #dc2626); color: #fff; }
.toast.info { background: var(--bg-card, #1f2937); border: 1px solid var(--border, #374151); color: var(--text, #fff); }
@media (max-width: 768px) {
  .toast {
    left: 12px;
    right: 12px;
    bottom: calc(var(--player-height, 72px) + var(--mobile-nav-height, 56px) + 16px);
  }
}

.about-meta {
  padding: 12px 16px;
}
.meta-compact {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 13px;
  color: var(--text-secondary);
}
.meta-error { margin: 6px 0 0; font-size: 12px; }

.about-brief {
  padding: 14px 18px;
  gap: 10px;
}
.feature-list.compact {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 0;
  padding-left: 1.1rem;
  font-size: 13px;
  line-height: 1.5;
  color: var(--text-secondary);
}

/* ── 双列内容区（旧样式保留兼容） ── */
.about-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;
  align-items: stretch;
}

.about-card {
  padding: 16px 18px;
  display: flex;
  flex-direction: column;
}

.log-path-card,
.ops-card {
  padding: 16px 18px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.ops-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 14px;
}
.ops-head-text {
  min-width: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.ops-head .section-title { margin: 0; }
.ops-path-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px 14px;
}
.ops-divider {
  height: 1px;
  background: var(--border-light);
  margin: 2px 0;
}
.ops-health-block {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.ops-health-line {
  margin: 0;
  font-size: 13px;
  line-height: 1.55;
  color: var(--text-secondary);
}
.memory-details {
  border-radius: 10px;
  border: 1px solid var(--border-light);
  background: var(--bg-input);
  padding: 0 12px 10px;
}
.memory-details summary {
  cursor: pointer;
  list-style: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 0;
  font-size: 13px;
  font-weight: 600;
  color: var(--text);
  user-select: none;
}
.memory-details summary::-webkit-details-marker { display: none; }
.log-path-desc {
  margin: 0;
  font-size: 13px;
  line-height: 1.5;
  color: var(--text-secondary);
}
.log-path-row {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}
.log-path-label {
  flex-shrink: 0;
  font-size: 12px;
  color: var(--text-muted);
  min-width: 3.5em;
}
.log-path-value {
  flex: 1;
  min-width: 0;
  font-size: 12px;
  line-height: 1.4;
  word-break: break-all;
  padding: 6px 10px;
  border-radius: 8px;
  background: var(--bg-input, rgba(0, 0, 0, 0.2));
  border: 1px solid var(--border-light);
  color: var(--text);
}
.log-path-hint {
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--text-muted);
}

/* 交流卡与赞赏卡同一套：标题栏 + 居中文案 + 大二维码 */
.community-card {
  padding: 18px 20px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.community-body {
  width: 100%;
}

.community-group {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  width: 100%;
  min-width: 0;
}

.community-id-row {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  flex-wrap: wrap;
  width: 100%;
}

.community-id-label {
  font-size: 12px;
  color: var(--text-muted);
}

.community-id {
  font-size: 14px;
  font-weight: 600;
  letter-spacing: 0.02em;
  color: var(--text);
  background: var(--bg-input);
  border: 1px solid var(--border-light);
  padding: 4px 10px;
  border-radius: 8px;
}

.community-join {
  width: min(240px, 100%);
  text-align: center;
  text-decoration: none;
}

.community-qr {
  margin: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
  width: 100%;
}

.community-qr-img {
  width: min(220px, 100%);
  min-width: 180px;
  height: auto;
  aspect-ratio: 1;
  object-fit: contain;
  border-radius: 14px;
  background: #fff;
  border: 1px solid var(--border-light);
  padding: 10px;
  box-sizing: border-box;
}

.community-qr figcaption {
  font-size: 12px;
  color: var(--text-muted);
}

.about-connect .community-card,
.about-connect .tip-card,
.about-connect .ops-card {
  min-width: 0;
  height: 100%;
}

/* 三列时排查卡较窄：路径上下排，避免挤成一行看不清 */
.about-connect .ops-path-grid {
  grid-template-columns: 1fr;
}

.about-connect .log-path-row {
  flex-wrap: wrap;
}

.about-connect .log-path-value {
  white-space: normal;
  word-break: break-all;
}

.tip-card {
  padding: 18px 20px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.tip-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}

.tip-head .section-title {
  margin: 0;
}

.tip-badge {
  flex-shrink: 0;
  font-size: 11px;
  font-weight: 600;
  line-height: 1;
  padding: 5px 10px;
  border-radius: var(--radius-pill, 999px);
  color: var(--text-secondary);
  background: var(--bg-input);
  border: 1px solid var(--border-light);
}

/* 文案在上、大图居中：二维码够大可扫，不左右拉开留白 */
.tip-body {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  gap: 12px;
  min-width: 0;
  flex: 1;
}

.tip-info {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-width: 22em;
}

.tip-lead {
  margin: 0;
  font-size: 14px;
  font-weight: 650;
  line-height: 1.5;
  color: var(--text);
}

.tip-desc {
  margin: 0;
  font-size: 13px;
  line-height: 1.5;
  color: var(--text-secondary);
}

.tip-qr {
  margin: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
  width: 100%;
}

.tip-qr-btn {
  display: block;
  padding: 0;
  margin: 0;
  border: none;
  background: transparent;
  cursor: zoom-in;
  border-radius: 14px;
  line-height: 0;
}

.tip-qr-btn:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 3px;
}

.tip-qr-img {
  width: min(240px, 100%);
  min-width: 200px;
  height: auto;
  aspect-ratio: 4 / 5;
  object-fit: cover;
  border-radius: 14px;
  border: 1px solid var(--border-light);
  box-sizing: border-box;
  background: var(--bg-elevated, var(--bg-card));
  image-rendering: auto;
  vertical-align: middle;
}

.tip-qr figcaption {
  font-size: 12px;
  color: var(--text-muted);
}

.tip-foot {
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--text-muted);
  max-width: 22em;
}

.tip-qr-dialog {
  width: min(420px, calc(100vw - 32px));
  max-height: min(92vh, 720px);
  overflow: auto;
  padding: 14px 16px 16px;
  border-radius: 16px;
  background: var(--bg-card, var(--bg-elevated, #fff));
  border: 1px solid var(--border-light);
  box-shadow: 0 18px 48px rgba(0, 0, 0, 0.18);
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.tip-qr-dialog-img {
  width: 100%;
  height: auto;
  display: block;
  border-radius: 12px;
  border: 1px solid var(--border-light);
  background: #fff;
}

.tip-qr-dialog-hint {
  margin: 0;
  text-align: center;
  font-size: 13px;
  line-height: 1.5;
  color: var(--text-secondary);
}

.section-title {
  margin: 0 0 4px;
  font-size: 15px;
  font-weight: 650;
  color: var(--text);
  letter-spacing: 0.01em;
}

.feature-list {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 12px;
  flex: 1;
}

.feature-item {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  font-size: 13px;
  line-height: 1.6;
  color: var(--text-secondary);
}

.feature-dot {
  width: 6px;
  height: 6px;
  margin-top: 7px;
  border-radius: 50%;
  background: var(--accent);
  flex-shrink: 0;
}

.meta-list {
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: 12px;
  flex: 1;
}

.meta-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--border-light);
}

.meta-row:last-child {
  padding-bottom: 0;
  border-bottom: none;
}

.meta-row dt {
  font-size: 12px;
  color: var(--text-muted);
  flex-shrink: 0;
}

.meta-row dd {
  margin: 0;
  font-size: 13px;
  text-align: right;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  flex-wrap: wrap;
}

.meta-row dd code {
  background: var(--bg-input);
  padding: 2px 8px;
  border-radius: 6px;
  font-size: 13px;
}

/* ── 开放协议卡片 ── */
.protocol-card {
  padding: 16px 18px;
  gap: 12px;
}
.protocol-intro {
  margin: 0;
  font-size: 13px;
  line-height: 1.6;
  color: var(--text-secondary);
}
.protocol-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}
.protocol-item {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
  padding: 14px 14px 12px;
  border-radius: 12px;
  border: 1px solid var(--border-light);
  background: var(--bg-input, rgba(255, 255, 255, 0.03));
}
.protocol-item-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
.protocol-name {
  margin: 0;
  font-size: 14px;
  font-weight: 650;
  color: var(--text);
}
.protocol-path {
  font-size: 12px;
  font-weight: 600;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--accent-muted, rgba(255, 180, 60, 0.12));
  color: var(--accent);
  border: 1px solid var(--brand-border, rgba(255, 180, 60, 0.28));
}
.protocol-desc {
  margin: 0;
  font-size: 13px;
  line-height: 1.55;
  color: var(--text-secondary);
}
.protocol-points {
  margin: 0;
  padding-left: 1.15em;
  font-size: 12px;
  line-height: 1.55;
  color: var(--text-muted);
}
.protocol-points li + li {
  margin-top: 4px;
}
.protocol-points code,
.protocol-desc code {
  font-size: 11px;
  padding: 1px 5px;
  border-radius: 4px;
  background: rgba(255, 255, 255, 0.06);
}
.protocol-links {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: auto;
  padding-top: 2px;
}
.protocol-links a {
  text-decoration: none;
}

/* ── 账号恢复卡片 ── */
.account-recover-card {
  padding: 16px 18px;
  gap: 8px;
  cursor: pointer;
  transition: border-color 0.15s, background 0.15s, box-shadow 0.15s;
  user-select: none;
}
.account-recover-card:hover,
.account-recover-card:focus-visible {
  border-color: var(--brand-border, rgba(255, 180, 60, 0.45));
  background: color-mix(in srgb, var(--accent, #f59e0b) 6%, var(--bg-card, transparent));
  outline: none;
}
.account-recover-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.account-recover-head .section-title {
  margin: 0;
}
.account-recover-cta {
  flex-shrink: 0;
  font-size: 12px;
  font-weight: 600;
  color: var(--accent);
}
.account-recover-desc {
  margin: 0;
  font-size: 13px;
  line-height: 1.55;
  color: var(--text-secondary);
}

.account-recover-modal {
  width: min(720px, 100%);
  max-height: min(86vh, 760px);
}
.account-recover-modal-body {
  flex: 1;
  overflow: auto;
  padding: 14px 16px 16px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.account-recover-modal-body .account-info-text {
  margin: 0;
  font-size: 13px;
  line-height: 1.6;
  color: var(--text-secondary);
}
.account-recover-modal-body .account-actions {
  display: grid;
  grid-template-columns: 1fr;
  gap: 12px;
}
.account-recover-modal-body .account-action {
  padding: 12px 14px;
  border-radius: 12px;
  border: 1px solid rgba(255, 255, 255, 0.08);
  background: rgba(255, 255, 255, 0.03);
  display: flex;
  flex-direction: column;
  gap: 0;
  min-width: 0;
}
.cmd-label-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.account-info-text {
  margin: 0 0 12px;
  font-size: 13px;
  line-height: 1.6;
  color: var(--text-secondary);
}

.health-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 8px;
}

.health-head .account-info-label {
  margin-bottom: 0;
}

.memory-guard-panel {
  margin-top: 4px;
  padding-top: 14px;
  border-top: 1px solid var(--border-light);
}

.memory-guard-title-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 12px;
}

.memory-guard-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--text);
}

.memory-guard-badge {
  font-size: 11px;
  padding: 2px 8px;
  border-radius: var(--radius-pill);
  border: 1px solid var(--border-light);
}
.memory-guard-badge.ok {
  color: var(--success);
  background: rgba(52, 199, 89, 0.1);
  border-color: rgba(52, 199, 89, 0.25);
}
.memory-guard-badge.warn {
  color: #d97706;
  background: rgba(245, 158, 11, 0.12);
  border-color: rgba(245, 158, 11, 0.3);
}

.health-meta-list {
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.health-meta-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  font-size: 13px;
}

.health-meta-row dt {
  color: var(--text-muted);
  flex-shrink: 0;
}

.health-meta-row dd {
  margin: 0;
  text-align: right;
  color: var(--text-secondary);
}

.memory-guard-tip {
  margin: 12px 0 0;
  font-size: 12px;
  line-height: 1.55;
  color: var(--text-muted);
}

.action-title {
  margin: 0 0 6px;
  font-size: 14px;
  font-weight: 600;
  color: var(--text);
}

.action-desc {
  margin: 0 0 10px;
  font-size: 13px;
  line-height: 1.5;
  color: var(--text-secondary);
}

.action-steps {
  margin: 0 0 12px;
  padding-left: 1.2em;
  font-size: 13px;
  line-height: 1.65;
  color: var(--text-secondary);
}

.action-steps li + li {
  margin-top: 6px;
}

.cmd-wrap {
  margin-top: 10px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
  max-width: 100%;
}

.cmd-wrap + .cmd-wrap {
  margin-top: 12px;
}

.cmd-label {
  font-size: 11px;
  font-weight: 500;
  color: var(--text-muted);
}

.account-recover-modal-body code {
  font-size: 12px;
  background: var(--bg-input);
  padding: 1px 6px;
  border-radius: 4px;
}

.cmd-block {
  margin: 0;
  padding: 10px 12px;
  border-radius: var(--radius);
  background: var(--bg-input);
  border: 1px solid var(--border-light);
  font-size: 12px;
  line-height: 1.5;
  max-width: 100%;
  overflow-x: auto;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  word-break: break-all;
  color: var(--text);
  font-family: ui-monospace, 'Cascadia Code', 'Consolas', monospace;
}

.account-tip {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  margin: 0;
  padding: 10px 14px;
  font-size: 12px;
  line-height: 1.55;
  color: var(--text-muted);
  background: var(--bg-input);
  border: 1px solid var(--border-light);
  border-radius: var(--radius);
}

.account-tip-icon {
  flex-shrink: 0;
  width: 16px;
  height: 16px;
  margin-top: 2px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 11px;
  border-radius: 50%;
  background: var(--accent-muted);
  color: var(--accent);
}

.account-tip-list {
  margin: 0;
  padding-left: 1.1em;
}

.account-tip-list li + li {
  margin-top: 4px;
}

.text-muted { color: var(--text-muted); font-size: 13px; }

.badge-new {
  font-size: 11px;
  padding: 2px 8px;
  border-radius: var(--radius-pill);
  background: var(--accent-muted);
  color: var(--accent);
  border: 1px solid var(--brand-border);
}

.badge-ok {
  font-size: 11px;
  padding: 2px 8px;
  border-radius: var(--radius-pill);
  background: rgba(52, 199, 89, 0.12);
  color: var(--success);
  border: 1px solid rgba(52, 199, 89, 0.3);
}

.about-export-hint {
  margin: 16px 0 8px;
  text-align: center;
  font-size: 12px;
  line-height: 1.55;
  color: var(--text-muted);
}
.about-export-row {
  display: flex;
  justify-content: center;
  margin-bottom: 8px;
}
.about-footer {
  margin-top: 4px;
  text-align: center;
  font-size: 12px;
  color: var(--text-muted);
}

@media (max-width: 1200px) {
  .about-connect {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .about-connect .ops-card {
    grid-column: 1 / -1;
  }

  .about-connect .ops-path-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 960px) {
  .about-connect {
    grid-template-columns: 1fr;
  }

  .about-connect .ops-card {
    grid-column: auto;
  }

  .about-connect .ops-path-grid,
  .ops-path-grid {
    grid-template-columns: 1fr;
  }

  .protocol-grid {
    grid-template-columns: 1fr;
  }

  .tip-body {
    flex-direction: column;
    text-align: center;
    align-items: center;
  }

  .tip-info {
    max-width: 22em;
    text-align: center;
  }

  .tip-qr-img {
    width: min(240px, 72vw);
    min-width: 200px;
  }
}

@media (max-width: 768px) {
  .about-page {
    gap: 14px;
  }

  .community-qr-img {
    width: min(220px, 72vw);
    min-width: 180px;
  }

  .tip-qr-img {
    width: min(240px, 78vw);
    min-width: 200px;
  }

  .ops-head {
    flex-direction: column;
    align-items: stretch;
  }

  .ops-head > .btn-ghost {
    align-self: flex-start;
  }

  .about-hero {
    grid-template-columns: 1fr;
  }

  .hero-foot {
    grid-column: auto;
  }

  .hero-actions {
    flex-direction: row;
    flex-wrap: wrap;
  }

  .hero-actions .btn-primary,
  .hero-actions .btn-ghost {
    flex: 1;
    min-width: 140px;
    text-align: center;
  }

  .about-grid {
    grid-template-columns: 1fr;
  }

  .update-banner {
    flex-direction: column;
    align-items: stretch;
  }

  .meta-row {
    flex-direction: column;
    align-items: flex-start;
    gap: 4px;
  }

  .meta-row dd {
    text-align: left;
    justify-content: flex-start;
  }
}
</style>
