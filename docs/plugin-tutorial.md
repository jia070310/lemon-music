# 柠檬音乐 · 插件教程

> 面向想导入或编写插件的用户与开发者。规范全文见 [plugin-spec.md](./plugin-spec.md)（`pluginApiVersion = 1`）。

---

## 1. 用户：导入与卸载

1. 打开左侧栏 **插件商店**。
2. 从 **在线目录** 安装（数据来自仓库 [`plugin-packs/catalog.json`](../plugin-packs/catalog.json)），或本地导入 `.zip`，或对预置项点「一键启用」。
3. 核心校验：
   - `engines.lemonPlugin === 1`
   - 清单字段完整
   - 权限与拟注册能力合法
4. 校验通过后执行 `activate` → **启用即开启**对应能力。
5. 停用 / 卸载 → **立即关闭**其全部能力（无包内半开开关）。

停用某插件后，其对应功能入口会一并隐藏。本地库、播放、标签等核心能力不受影响。

> 音源相关能力（搜索 / 发现 / 取链等）也由插件以 `online*` 等 capability 提供；启用后出现对应入口，停用后隐藏。细节见 [plugin-spec.md](./plugin-spec.md) 能力表，本文不展开。

---

## 2. 包结构一览

| 形态 | 必备 | 常见扩展 | 适用 |
| --- | --- | --- | --- |
| **最小能力包** | `lemon-plugin.json` + `index.js` | — | 只注册搜索 / 取链等 capability |
| **完整功能包** | 上表 + `package.json` | `lib/`（服务端逻辑）、`web/`（前端页与样式） | 自带页面、菜单、HTTP API |

带页面的完整包典型目录（与线上 MV 等第三方包同构）：

```
my-plugin/
├── lemon-plugin.json   # 清单（必填）
├── package.json        # 建议 "type": "module"
├── index.js            # activate / deactivate（必填，main 指向它）
├── lib/                # 服务端：路由、平台适配、工具
│   └── routes.js
└── web/                # 前端：页面入口、播放器、CSS
    ├── page.js         # export function definePage(Vue, host)
    └── page.css        # 可选；由页面按需加载或同目录引用
```

说明：

- **`lemon-plugin.json`**：id、版本、权限、拟注册 capabilities。
- **`package.json`**：插件内 ESM 用 `"type": "module"`；勿把宿主 `node_modules` 打进 zip。
- **`index.js`**：唯一入口；在 `activate(api)` 里 `registerCapabilities` / `registerHttpRouter` / `registerUi`。
- **`lib/`**：Express 路由与业务；可用宿主链接的 `express`、`needle`（见规范沙箱说明）。
- **`web/`**：`registerUi.routes[].entry` 指向的前端模块；由核心 `PluginPageHost` 加载，静态资源走 `/api/plugins/assets/<pluginId>/…`。

仓库示例：

| 目录 | 说明 |
| --- | --- |
| [plugin-examples/hello-search/](./plugin-examples/hello-search/) | 最小：只注册 `onlineSearch` |
| [plugin-examples/hello-ui/](./plugin-examples/hello-ui/) | 完整：`lib/` + `web/` + HTTP + 侧栏页 |

打包：将目录打成 `.zip`，**zip 根下直接是 `lemon-plugin.json`**（不要多包一层无清单的父目录）。

---

## 3. 开发者：最小 Hello 插件（只注册搜索）

目标：注册 `onlineSearch`，演示契约。示例：[hello-search](./plugin-examples/hello-search/)。

### 3.1 目录

```
hello-search/
├── lemon-plugin.json
└── index.js
```

### 3.2 `lemon-plugin.json`

```json
{
  "id": "com.example.hello-search",
  "name": "Hello 搜索示例",
  "version": "0.1.0",
  "description": "最小 onlineSearch 示例，勿用于生产",
  "engines": { "lemonPlugin": 1 },
  "main": "index.js",
  "permissions": ["net"],
  "contributes": {
    "capabilities": ["onlineSearch"]
  }
}
```

### 3.3 `index.js`（示意）

```js
export async function activate(api) {
  api.registerCapabilities({
    apiVersion: 1,
    capabilities: {
      onlineSearch: {
        async searchSongs(query, opts = {}) {
          const q = String(query || '').trim()
          if (!q) return { list: [], total: 0 }
          // 真实插件应经 api.http（需 permissions 含 net）访问后端或公开 API
          return {
            list: [
              {
                name: `示例：${q}`,
                singer: 'Plugin Demo',
                source: 'demo',
                songmid: 'demo-1',
              },
            ],
            total: 1,
          }
        },
        async searchAlbums() {
          return { list: [], total: 0 }
        },
        async searchPlaylists() {
          return { list: [], total: 0 }
        },
      },
    },
  })
}

export async function deactivate() {
  // 可选清理
}
```

### 3.4 注意

- 同一时刻同一 `capabilityId` 只能由一个插件持有；若该能力已被其它插件占用，需先停用对方，或改示例去注册其它未占用能力。
- 返回字段需与现有搜索前端对齐；示例仅表达形状。
- 不要在插件里直接 `import` 核心内部路径；只使用 `activate(api)` 注入的 API。

---

## 4. 开发者：完整带页面插件（推荐结构）

目标：侧栏入口 + 自有 HTTP + 前端页。示例：[hello-ui](./plugin-examples/hello-ui/)。

### 4.1 清单权限

至少声明：

- `routes` — `api.registerHttpRouter(...)`
- `ui.routes` — `api.registerUi({ nav, routes })`
- 若页面要访问外网，再加 `net`

### 4.2 `index.js` 接线

```js
export async function activate(api) {
  const { createRouter } = await import('./lib/routes.js')

  api.registerCapabilities({
    apiVersion: 1,
    capabilities: {
      helloUi: { kind: 'plugin-owned', label: 'Hello UI' },
    },
  })

  api.registerHttpRouter(createRouter())

  api.registerUi({
    nav: [
      {
        id: 'com.example.hello-ui',
        name: 'Hello UI',
        path: '/hello-ui',
        desc: '完整插件示例页',
        kind: 'plugin',
        order: 90,
      },
    ],
    routes: [
      {
        name: 'PluginHelloUi',
        path: '/hello-ui',
        entry: 'web/page.js',       // 相对插件根
        styleEntry: 'web/page.css', // 可选；不写则默认尝试 web/mv.css
        skeleton: 'default',
        order: 90,
      },
    ],
  })
}

export async function deactivate() {}
```

### 4.3 `lib/routes.js`

```js
import { Router } from 'express'

export function createRouter() {
  const r = Router()
  r.get('/ping', (_req, res) => {
    res.json({ ok: true, from: 'com.example.hello-ui' })
  })
  return r
}
```

- 服务端完整路径：`/api/plugins/<pluginId>/ping`
- 前端常用：`request('/plugins/ext/<pluginId>/ping')`（宿主会转到插件 API）

### 4.4 `web/page.js`

```js
export function definePage(Vue, host) {
  const { onMounted, ref } = Vue
  const { request, compile } = host
  const API = '/plugins/ext/com.example.hello-ui'

  return {
    name: 'PluginHelloUi',
    setup() {
      const ping = ref(null)
      onMounted(async () => {
        ping.value = await request(`${API}/ping`)
      })
      return { ping }
    },
    template: compile(`
      <div class="hello-ui-page">
        <h2>Hello UI</h2>
        <pre>{{ ping }}</pre>
      </div>
    `),
  }
}
```

约定：

- 必须 `export function definePage(Vue, host)`。
- `host` 提供 `request`、`route`、`router`、`compile` 等；复杂页还可拿到 `CoverArt`、`ListPager` 等（见现有第三方页实现）。
- 样式：在 `routes[].styleEntry` 声明（如 `web/page.css`）；宿主会挂 `<link>` 加载。不写时默认找 `web/mv.css`（兼容旧 MV 包）。

### 4.5 业务拆分建议

| 放 `lib/` | 放 `web/` |
| --- | --- |
| Express 路由、鉴权、外站请求、数据整形 | 列表/播放器页、交互、样式 |
| 可多文件：`platforms.js`、`xxxApi.js` | 多路由多 `entry`：`web/list.js`、`web/player.js` |

能力只注册在 `index.js`；`lib` / `web` 不要反向依赖核心源码路径。

---

## 5. 权限怎么选

| 你想做的事 | 至少声明 |
| --- | --- |
| 访问外网搜歌 / 取链 | `net` |
| 增加自己的 HTTP API | `routes` |
| 增加前端页面 / 菜单 | `ui.routes` |
| 读曲库元数据做匹配 | `library.read` |
| 读写插件自己的设置 | `settings.read` / `settings.write` |

未声明的权限会在运行时被拒绝。完整表见 [plugin-spec.md §5](./plugin-spec.md#5-权限列表)。

---

## 6. 版本不匹配

若提示「请升级应用 / 插件」：

- 插件 `engines.lemonPlugin` 必须等于核心 `pluginApiVersion`（当前为 **1**）。
- 核心升级到 2 后，旧插件需发布新版并改清单，否则无法加载——这是刻意行为，避免半残状态。

---

## 7. 安全建议（写插件时）

1. 最小权限：能不用 `library.write` 就不要声明。
2. 不要执行远程下发的任意字符串代码。
3. 出站只走核心注入的 HTTP / 宿主链接的 `needle`，便于日后审计与限流。
4. `activate` 内做好 try/catch；抛错会导致本插件加载失败，不应拖垮主程序（由核心隔离）。
