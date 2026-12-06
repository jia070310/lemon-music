# 插件示例

完整规范与教程：

- [plugin-spec.md](../plugin-spec.md) — 能力清单、注册 API、权限与沙箱、**包目录约定**
- [plugin-tutorial.md](../plugin-tutorial.md) — 导入说明与编写指南（最小包 + 完整带页面包）

| 目录 | 形态 | 说明 |
|------|------|------|
| [hello-search/](./hello-search/) | 最小 | 仅 `lemon-plugin.json` + `index.js`，注册 `onlineSearch` |
| [hello-ui/](./hello-ui/) | 完整 | `package.json` + `lib/` + `web/`，HTTP + 侧栏页 |

### 完整包文件对照

```
hello-ui/
├── lemon-plugin.json
├── package.json          # "type": "module"
├── index.js              # activate：registerCapabilities / HttpRouter / Ui
├── lib/
│   └── routes.js         # Express Router
└── web/
    ├── page.js           # definePage(Vue, host)
    └── page.css
```

将示例目录打成 zip（根目录需直接含 `lemon-plugin.json`）后，在应用内 **插件商店 → 本地导入** 即可试用。
