# dsh-timeline-float

把官方 Timeline 的进度条做成**会话右上角的悬浮卡片**，和 `dsh-todo-float` 同一套观感，
两档形态可以在设置里切换。

官方那条「场景壁纸 R6 交付 ▓▓▓▓░░ 66.67%」默认贴在输入框上方（`conversation.input.dock`
里的 `.timeline-dock`）。本插件把它搬到右上角，点卡片头部可收起 / 展开；想换回原位，
设置里切一下即可，无需重启、无需刷新。

| 模式 | 表现 |
| --- | --- |
| **卡片模式**（默认） | 会话**右上角悬浮卡片**，收起态是一条「标题 + 进度条 + 百分比」的窄胶囊 |
| **列表模式** | 恢复 DSH 原样式：进度条回到输入框上方 |

切换位置：**设置 → 通用设置 →「任务进度显示位置」**，即时生效。
选择存 `localStorage["dsh-timeline-float:mode"]`，并镜像到
`<html data-timeline-float-mode="card|list">` 供 CSS 判定。

## 它做了什么

1. 往 `conversation.input.dock`（list / session scope）注册自己的条目 `timeline-float`，
   渲染一个 `position:fixed` 的卡片贴住会话列右上角；真正的卡片 portal 到 `<body>`，
   否则会被会话宽度把手（z-index 8）吃掉点击。
2. 卡模式下注入一行 CSS 把官方 `.timeline-dock` 隐藏；列表模式这条不生效，官方原样回来。
3. 数据取同一份投影 `useProjection("timeline")`。

## 为什么进度要在客户端算

`timeline` 投影的 wire 只暴露 `view`（`{ trees, annotations, activeTreeId, reports, error }`）——
**只有任务记录，没有预算好的进度**。官方的进度是在 `TaskDock` 里现算的：

```ts
measureAll(tree.tasks, segmented).get(null).progress
```

所以本插件移植了同一套加权算法（`lib/progress.mjs`，与官方 `src/tasks.ts` 逐字同构）：

- 权重 = 同级里 `timeShare` 相对最大者的比值，再按兄弟权重归一化；
- 组状态 = 全 done → done / 有 active → active / 有 blocked → blocked / 有 paused → paused / 否则 pending；
- 未全完成时进度钳到 `0.9999`（永远不到 100%）；
- `retired` 任务连父节点的 rows 都不进；
- 显示精度默认 2 位，且 `formatProgress` 对未完成值封顶（`decimals=0` 时是 99，不是 100）。

## 「打开任务树」入口

官方把入口做在 dock 的那枚 ↗ 按钮上。卡模式隐藏了 dock，所以卡片右上角补了同一枚按钮，
点击走官方右栏服务：

```js
ctx.get("sidebarRight").openTabIn(sessionId, "timeline")
```

（官方 `TaskDock` 的 `toggleSidebar` 打开分支走的就是这条路径，kind 为 `'timeline'`。）

## 与 dsh-todo-float 共存

两张卡都在右上角，本插件会读 `dsh-todo-float` 卡片的高度并**纵向让位**，
用 `MutationObserver` 盯它的 `data-collapsed` / `style` / `class`，不靠定时轮询。

## 视觉规范

所有量取自宿主，不自造档位：

- 卡片表面 = 与 todo-float 同一组官方 token（`--dsw-alias-bg-base` 打底 +
  `--dsw-specific-menu` 叠色 + `--dsw-menu-backdrop-filter`，描边走
  `--dsw-elevation-stroke-color` + `--dsw-elevation-prominent`）；
- 进度条 = 官方 `.timeline-progress[data-segmented]` 的分段 DOM 与配色
  （done 成功色 / active business / pending base / blocked 斜纹），只是尺寸按卡片调；
- 文案走官方 `timeline` 命名空间（`t("tasks")` =「任务树」、`t("progress")` =「进度」…）；
- 字号 `--dsw-font-xs-13` / `--dsw-font-xs-strong-13`；焦点环 `--dsw-focus-ring-*`；
- 动效 = 官方档位（120ms hover / 160ms 位移 + ease），并尊重 `prefers-reduced-motion`。

## 测试

```bash
cd ~/.dsh/local-plugins/dsh-timeline-float/lib

# 1) 进度算法与官方实现逐字段差分（389 断言）
node progress-test.mjs

# 2) 渲染链路冒烟（57 断言；含截图那张 R6 卡的 66.67% 与分段宽度）
node render-test.mjs
```

`progress-test.mjs` 的对照组是同目录的 `official-measure.mts` —— 从官方
`src/tasks.ts` 原样抽出的 `measureAll` / `emptyParts` / `remainderState`，
同一份夹具喂两边逐字段深比对。改动 `progress.mjs` 或 `official-measure.mts`
后**必须**重跑它。

升级 DSH 后如果官方算法变了，重新抽一次 `official-measure.mts`（从
`packages/experimental/timeline/src/tasks.ts` 取 `progressStates` 到
`measureAll` 结尾那段），再跑测试就知道移植版要不要跟。

## 安装

```bash
# 1. 让 profile 能解析到本地包（link: 依赖）
cd ~/.dsh/profiles/desktop
#   在 package.json 的 dependencies 里加：
#   "dsh-timeline-float": "link:../../local-plugins/dsh-timeline-float"
pnpm install

# 2. 在 dsh.profile.bundles 数组里加一项 "dsh-timeline-float"
#    （它自带的 cordis.patch.yml 会 insert id 为 timeline-float 的 loader 行）
```

装完**重启应用**生效（新装插件的 client bundle 需要刷新页面才加载）。

## 回滚

删掉 `dsh.profile.bundles` 里的 `dsh-timeline-float`（或 profile `cordis.patch.yml`
里 id 为 `timeline-float` 的 insert 行），重启应用 —— 官方那条 dock 立刻回来。

## 已知边界

- 进度精度与「分段进度」开关读的是官方默认值（2 位小数、分段开），不去读宿主
  Timeline 的 configForm（那是另一个插件的配置，跨插件读要额外依赖）。两处若不一致，
  卡片只是显示位数不同，进度语义完全一致。
- 窄屏（`max-width: 1023px`，与 `dsh-h5-adapter` / `dsh-pocket` 同档）固定走列表形态：
  右上角悬浮卡在小屏会压住 header 与消息区且无处可躲。设置值本身不被改写，
  回到宽屏立刻恢复用户的选择。
- License: MIT