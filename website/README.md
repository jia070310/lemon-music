# 柠檬音乐 · 产品介绍静态站

中英双语单页介绍站，无构建依赖。展示自托管本地曲库、播客 / 电台、Subsonic 与飞牛 / Docker 部署。

插件商店与规范入口在页面 **`#plugins`**，链到公开仓库 `docs/plugin-spec.md`、`docs/plugin-tutorial.md`、`docs/plugin-examples/`。

## 在线浏览

GitHub Pages（推送 `main` 且改动 `website/` 后自动部署）：

**https://jia070310.github.io/lemon-music/** · [插件章节](https://jia070310.github.io/lemon-music/#plugins)

> 仓库私有化后旧地址 `jia070310.github.io/lemon-muisc` 的 Pages 已不可用；介绍站改由公开仓 `lemon-music` 部署。

## 本地预览

```bash
# 任选其一
npx --yes serve website
# 或用任意静态服务器指向 website/
```

也可直接用浏览器打开 `website/index.html`（部分环境下 Google Fonts 需联网）。

## 结构

| 文件 | 说明 |
|------|------|
| `index.html` | 页面结构 |
| `styles.css` | 样式与动效 |
| `i18n.js` | 中英文字典与切换 |
| `main.js` | 语言初始化、菜单、滚动显现 |
| `assets/` | Logo、截图、赞赏码 |

语言默认跟随浏览器；点右上角 `EN` / `中文` 可切换，并写入 `localStorage`。

## GitHub Pages（可选）

将 Pages 源设为 `/website` 目录，或把本目录内容发布到任意静态托管即可。
