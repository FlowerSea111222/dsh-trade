# dsh-trading-panel · 交易工作台

把 [dsh-trading](https://github.com/zhu1090093659/dsh-trading) 的三栏交易界面，做成 **DeepSeek Harness 客户端左侧导航行 + 全页面板**。

点左侧栏「交易工作台」，整页打开：左列自选（分组 / 市场页签 / 行内迷你走势）、中栏行情（日K / 分时 / 盘口 / 信号 / 事件 / 区间统计 / 技术指标 / 策略 / 知识库）、右列盯盘报告，最右侧 44px 竖条切换面板（定时任务 / 快讯 / 宏观 / 文件 / 盯盘报告 / 预测市场 / 回到对话）。

![面板](docs/screenshot-panel.png)

## 特性

- **左栏全球指数条**：上证/深成/创业板/沪深300/科创50/恒指/恒生科技/道指/纳指/标普500/纳指100/日经225/富时100/DAX，20 秒刷新，带「交易中/盘前/午间休市/已收盘」标签；点任意一行 → 中栏直接切到该指数的 K 线。齿轮里勾选要显示的条目（存 localStorage）。
- **K 线画图**：行情工具栏「画图」开关，支持直线与自由笔画，默认红色；6 色调色板、撤销、清除；锚点存「逻辑下标 + 价格」，平移/缩放/换周期不跑位，按「标的:周期」分别持久化。

- **一个插件、一个入口**：9 个上游 bundle（base / bot-api / cn / us / hk / futures / global / gui / …）的 55 行 patch 合并进本包的 `cordis.patch.yml`，插件列表里只留 `dsh-trading-panel` 一行。
- **导航行 + main 面板**：`sidebar.panellist` 注册入口图标，`main` 注册整页；不占用 `shell.overlay`，与宿主侧栏、宿主自己的面板互不重叠。
- **三列可拖宽**：左栏 200–560px、右列 260–860px，拖手柄实时预览，中栏保底 380px；宽度记 `localStorage`，双击手柄复位。
- **当日分时图**：1m 数据按市场本地交易日切片，面积线（涨红跌绿）+ 成交额加权均价线 + 昨收虚线，5s 轮询，legend 显示现价/涨跌幅/均价/昨收/实时。
- **盯盘报告**：右列默认自动打开工作区 `reports/watch/` 下的最新报告；报告按**标的文件夹**分组（`reports/watch/黄金/2026-11-28.md`），文件夹可折叠，每条以日期为名。
- **报告可绑定工作区**：标题旁的下拉列出 DSH 登记过的所有工作区（带报告份数），选一个即持久化到 `$DSH_HOME/dsh-trading-panel/settings.json`；选「自动检测」则按「谁真有最新 reports/watch」自己挑。给别人用时不用改环境变量。
- **文件面板**：宿主半提供 `/dshtrading-panel/api/files`（列目录 / 读文本 / 列报告），root 取 `DSH_TRADING_FILES_ROOT` → 最近更新的 DSH 工作区 → cwd。
- **大盘云图**：中栏「行情」旁的第三个页签，A 股按流通市值排布的 treemap（面积=流通市值、颜色=涨跌幅十档），顶部 legend 给出上涨/下跌/平盘家数与中位数，60s 刷新；点任意一块直接跳到该标的行情图。
- **美股靠本地代理**：Yahoo 对国内直连返回 403，宿主半启动时探活本地代理（`DSHTRADING_PROXY` / `HTTPS_PROXY` / 默认 `http://127.0.0.1:12450`），可达则把**外网** fetch 交给 `undici` 的 `ProxyAgent`，回环地址仍直连。

![美股](docs/screenshot-us.png)

![大盘云图](docs/screenshot-heatmap.png)

## 安装

前提：DeepSeek Harness 桌面端（0.2.2-rc.3 起），`@dshtrading/*` 走公开 npm 的 **0.7.1**（0.8.0 要 dsh ≥ 0.2.2-rc.5，会被版本闸门拦住）。

```bash
# 1. 装上游运行时包（连接器 / 账本 / 桥）
DSH_HOME=~/.dsh dsh plugin --profile desktop add \
  @dshtrading/base@0.7.1 @dshtrading/bot-api@0.7.1 @dshtrading/cn@0.7.1 \
  @dshtrading/us@0.7.1 @dshtrading/hk@0.7.1 @dshtrading/futures@0.7.1 \
  @dshtrading/global@0.7.1 @dshtrading/gui@0.7.1

# 2. 装本插件（仓库里带构建产物 lib/，装完即可用）
git clone https://github.com/FlowerSea111222/dsh-trading-panel.git
DSH_HOME=~/.dsh dsh plugin --profile desktop add "file:$PWD/dsh-trading-panel"
```

顺序很重要：`bundles` 数组里本插件必须排在 `@dshtrading/gui` **之后**（patch 按行 id 整行替换 GUI 的壳行）。装完重启 DeepSeek Harness，左侧栏「交易工作台」在「插件」与「自动化任务」之间。

卸载：从 `~/.dsh/profiles/desktop/package.json` 的 `dsh.profile.bundles` 删掉这些行即可。

## 从源码构建

```bash
pnpm install
pnpm build                 # tsdown：src/index.ts → lib/index.mjs；src/client/index.tsx → lib/client.js
node scripts/deploy.mjs    # 构建 + 同步 lib/ 到 ~/.dsh/profiles/desktop/node_modules/dsh-trading-panel/lib
node scripts/deploy.mjs --profile=trading-desktop   # 另一个 profile
```

profile 里是**实目录拷贝**（不是软链），改完必须同步再重启宿主——客户端 bundle 只在宿主启动时装配，刷新页面不生效。

## 目录结构

```
src/
  index.ts             宿主半：文件/报告 API、工作区绑定、外网代理引导（installProxyFetch）
  watch-root.ts        「读哪个工作区」的唯一判定点（env → 绑定 → 报告最新 → 最近工作区 → cwd）
  watch-parse.ts       盯盘报告 markdown 解析（分区/条目/表格）
  client/              浏览器半：TradingPage（三列壳）、TradingRow（导航行图标）、
                       FilesPanel、ReportsPanel、LeftPositions
  trading/             上游 0.7.1 客户端源码（22k 行，见「许可」）
    MarketSidebar.tsx  左列自选（新增 belowList 插槽）
    QuoteStage.tsx     中栏行情（新增分时周期、去掉下单台）
    IntradayChart.tsx  当日分时图
    …
scripts/deploy.mjs     构建 + 同步 + 字节校验
cordis.patch.yml       55 行上游 patch + 1 行壳行替换
```

## 报告工作区绑定

右列「盯盘报告」标题右侧是工作区选择器：

- 选项来自 `$DSH_HOME/storages/workspace.json` 登记的工作区，括号里的数字是各自 `reports/watch/*.md` 的份数，没有报告的工作区不带数字。
- 选中即写入 `$DSH_HOME/dsh-trading-panel/settings.json` 的 `{ "watchRoot": "..." }`，重启、换会话都保持；选「自动检测（跟随工作区）」清空绑定。
- 目录约定：`reports/watch/<标的>/<YYYY-MM-DD>.md`，一天一份（同日重跑覆盖）。平铺的旧文件也认，分组名从报告标题推断。
- 判定顺序（`src/watch-root.ts`）：`DSH_TRADING_WATCH_ROOT` / `DSH_TRADING_FILES_ROOT` 环境变量 → 面板绑定 → 报告最新的工作区 → 登记表最近更新 → 进程 cwd。
- 绑定到一个还没有报告的工作区时，面板显示「这个工作区还没有 reports/watch 报告」并给出目录路径，不会静默空白。

![报告分组](docs/screenshot-report-folders.png)

![绑定工作区](docs/screenshot-report-bind.png)

![绑定后无报告](docs/screenshot-report-bind-empty.png)

## 大盘云图

中栏页签「行情 | 大盘云图 | 策略 | 知识库」中的第二项，是一张按**流通市值**排布的 A 股 treemap：

- **面积 = 流通市值**：squarified treemap（自写，无 d3 依赖），块面积严格正比于市值，600 块排满可视区，窗口缩放自动重排。
- **颜色 = 涨跌幅**：十档色阶（≥+9% 深红 … 0 灰 … ≤-9% 深绿），A 股习惯红涨绿跌；顶部 legend 同时给出**上涨 / 下跌 / 平盘家数**与**涨跌幅中位数**——一眼看出今天是普涨还是结构性行情。
- **点选跳转**：点任一块 → 选中该标的并切回「行情」页签看它的 K 线。
- **数据面**：宿主半 `/dshtrading-panel/api/heatmap?pages=16&limit=600`，取腾讯行情排行（16 页 × 200 只 ≈ 3200 只活跃标的）后按流通市值取前 600，60s 缓存；上游不可用时返回 502 `HEATMAP_UPSTREAM`，前端显示「云图数据不可用」而不是空白。

取的是「活跃度前 3200 只里市值最大的 600 只」，不是全市场 5000+ 只——treemap 的块数再多就看不清了；如需完整覆盖，可把 `pages` 调到上限 16、`limit` 调到 1200。

## 指数条与画图

- 指数数据由宿主半 `src/indices.ts` 直连腾讯 `qt.gtimg.cn`（GBK，需 `Referer: gu.qq.com`）与新浪 `hq.sinajs.cn`（补日经/DAX），路由 `/dshtrading-panel/api/indices`，20s 缓存；交易状态按各市场本地时段表判定（`MARKET_TZ` + `SESSIONS`），周末一律「已收盘」。
- 可点的指数映射在 `src/client/GlobalIndexBar.tsx` 的 `SELECTABLE`：A 股/港股/美股指数走连接器（美股需代理），日经/DAX/富时暂无连接器市场，只展示不可点。
- 截图：`docs/screenshot-index-click.png`（点指数切 K 线）、`docs/screenshot-draw.png`（画图）。
- 画图覆盖层 `src/trading/ChartDrawLayer.tsx` 读 `TvChart` 挂在容器上的 `__dshtradingChart = { chart, series }`，用 `coordinateToLogical/coordinateToPrice` 存点、`logicalToCoordinate/priceToCoordinate` 回绘；数据存 `dshtrading.panel.draw.v1.<market>:<symbol>:<interval>`。

## 与上游的差异

| 上游 | 这里 |
| --- | --- |
| `shell.overlay` 接管宿主栅格（左停靠 + 中栏 + 右缘竖条） | `sidebar.panellist` + `main` 整页面板，普通流布局，不与宿主侧栏重叠 |
| 14 个 bundle 分别安装 | 合并成 1 个，55 行 patch 内联 |
| 含加密货币（binance/okx/bybit/ccxt） | 已移除（`merge_patch.py` 的 ORDER 去掉 crypto） |
| 含持仓 / 下单台 | 已移除（持有 `paperTradingStore` 的组件被 tree-shake，client.js 2.06MB → 1.20MB） |
| Yahoo 直连 | 外网走本地代理（可关：不设代理时行为不变） |

## 已知限制

- **美股需要本地代理**（Yahoo 地域封锁）；A 股 / 港股 / 期货走腾讯、同花顺等国内源，不需要。
- **金十 MCP Token** 缺失时「宏观」「快讯」显示数据源不可用（BYOK：设置中心 `dshtrading.credentials.jin10.token` 或环境变量 `JIN10_MCP_TOKEN`）。
- **美股自选列表为空**：Yahoo 无代码表，`/symbols?market=us` 返回空数组，需在输入框手动敲代码（如 `AAPL`）。
- 面板模式没有宿主对话列——宿主 `renderSlot('main', {…}, { entryKey: panelId ?? 'conversation' })` 的语义决定，选中全局面板时对话整体不挂载。

- **大盘云图只覆盖大市值**：见上节，样本是活跃股排行里市值最大的 600 只。

## 许可

- 本仓库的胶水代码（`src/index.ts`、`src/client/`、`scripts/`、`cordis.patch.yml`）：MIT。
- `src/trading/` 与 `lib/` 中的上游派生代码来自 [zhu1090093659/dsh-trading](https://github.com/zhu1090093659/dsh-trading) v0.7.1，遵循 **PolyForm Noncommercial License 1.0.0**（仅限非商业用途），原文见 [LICENSE.upstream](LICENSE.upstream)。二次分发请保留该许可与署名。
- 行情数据版权归各数据源（腾讯 / Yahoo / 同花顺 / 金十 / Polymarket）所有，本项目只做本地展示，不再分发。
