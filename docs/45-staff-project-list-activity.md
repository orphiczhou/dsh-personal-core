# 45 · 浮窗侧栏「项目」页：最新活动时间、倒序排序与活跃度颜色

> 日期：2026-12-27 · 需求来源：用户要求浮窗项目列表显示最新活动时间并按时间倒序，最近活跃项目一眼可见并按活跃程度配色。
> 数据源：`projects.json` 项目上的 `activity.last_activity_at`（定义见 docs/40 §3）；**不新增任何扫描/会话/文件读取**，host staff snapshot 只转发缓存字段，helper 纯展示。

## 1. 改动

### 1.1 纯视图逻辑（根 `lib/project-activity-view.js`）
- `staffProjectLastActivityAt(project)`：从 `project.activity.last_activity_at` 解析毫秒时间；缺失/`null`/非法字符串一律返回 `null`（不抛）。
- `sortStaffProjectsByActivity(projects)`：返回新数组、不改输入。按有效活动时间倒序；无活动/坏值排最后；**相同时间戳**与**无活动组**保持输入相对次序（稳定排序兜底）。
- `formatStaffProjectActivityTime(value, now, lang)`：
  - <1 分钟：`刚刚` / `just now`
  - <1 小时：`N 分钟前` / `Nm ago`
  - <24 小时：`N 小时前` / `Nh ago`
  - ≥24 小时：本地日期时间 `YYYY-MM-DD HH:mm`（固定格式，超一天给日期时间）
  - 无有效活动：`暂无活动` / `No activity yet`
- `classifyStaffActivity(timestamp, now)` 与 `staffProjectActivity(project, now, lang)`：
  - `active`（≤5 分钟）：`正在活跃` / `Active now`（绿）
  - `recent`（>5 分钟且 ≤1 小时）：`近期活跃` / `Recently active`（蓝）
  - `idle`（>1 小时）：`较早` / `Earlier`（灰）
  - `none`（无活动/坏数据）：`暂无活动` / `No activity`（浅灰描边点）
  - 视图对象含 `level/label/hint/relative/absolute/timestamp`，供角标文字、tooltip 与图例共用；不单靠颜色传意。
- `normalizeStaffProjectActivity(value)`：host 转发前仅保留并规范化 `last_activity_at` / `scanned_at` 两个 ISO 时间字段，不带 `recent_file`/`recent_session` 等可能敏感的路径/标题；旧项目无 `activity` 或坏数据 → 不输出该字段。
- `staffActivityLegend(lang)` / `staffActivityUiText(lang)`：中英文图例文字与 tooltip 前缀。

### 1.2 host staff snapshot（`dist/host/index.js`）
- `readProjects()` → `parseProjectsFile(text)` 原样读 `projects.json`；每项新增经 `normalizeStaffProjectActivity(record?.activity)` 清洗后的 `activity` 字段（有效时）。
- 不改变会话分组、`projectsError`、缓存 TTL；浮窗每次 snapshot 仍只读现有 `projects.json`，活动统计仍由后台 `activity_refresh_sec` 或 `assistant_project action=refresh_activity` 写入。

### 1.3 helper 浮窗渲染（`dist/helper/assets/shell.js`）
- 引入 `../../../lib/project-activity-view.js`（与 voice-gesture 相同的跨目录模块方式）。
- `renderStaff()`：
  - 先 `sortStaffProjectsByActivity(state.projects)` 再逐项渲染（最新活动在最上，无活动垫底）。
  - 列表上方显示「活跃度图例 · 按最近活动排序，最新在上」；四个图例项均带 `data-activity` 颜色点 + 可见文字（`正在活跃/近期活跃/较早/暂无活动`），tooltip 含阈值解释。
- `appendStaffProject(list, project, now, lang)`：
  - 每项改为两层：标题行（活动颜色点 + 项目名）；元信息行（活跃度文字徽标 + 已有 `status` 文本 + 最新活动相对/日期时间文本）。
  - 项目名/路径/状态/活动级别均有 `title` tooltip：包含完整绝对时间（含秒）与级别说明；活动时间为空显示「暂无活动」。
  - 项目状态使用独立 `.staff-project-status` 芯片，**不再受**窄面板 `#sidebar .staff-row-status { display:none }` 隐藏；既有会话列表样式不受影响。

### 1.4 配色与主题（`dist/helper/assets/floating.css`）
- 新增语义变量，浅色/深色各一组；规则全部经 `var(...)` 引用，不破坏主题：
  - `--staff-activity-active`：浅色 `#178a55` / 深色 `#55c98f`
  - `--staff-activity-recent`：浅色 `var(--agent-c0)` / 深色 `#6ea8ff`
  - `--staff-activity-idle`：浅色 `var(--pin)` / 深色 `rgb(151,157,166)`
  - `--staff-activity-none`：浅色 `var(--border)` / 深色 `rgba(255,255,255,.22)`
- 颜色点/徽标/相对时间文字按 `[data-activity="active|recent|idle|none"]` 着色；徽标背景用 `color-mix` 与 token 混合；`none` 使用空心描边与虚线徽标区分「没活动记录」。文字徽标始终显示，暗色/亮色下均可读。

## 2. 测试

新增 `selfcheck/staff-project-activity.test.mjs`（6 项）：
1. 时间格式：刚刚/分钟/小时/≥24h 日期时间/未来时间/英文/无效值降级；
2. 颜色分级边界：≤5 分钟 active、≤1 小时 recent、>1 小时 idle、无活动 none；
3. 项目视图与 tooltip 数据：label/hint/relative/absolute；旧项目无 `activity`、`activity:null`、坏对象、缺/坏 `last_activity_at` 均降级 `none`；
4. 排序：倒序、无活动/坏值垫底、同时间稳定、无活动组稳定、不修改输入数组、非数组安全；
5. host 清洗转发：只保留时间字段、不泄露多余字段、坏数据丢弃、host 接线断言；
6. shell/CSS 接线：排序调用、行 data-activity、活动徽标/时间/状态、tooltip、浅深色变量与四级规则、图例文字可见。

验证命令：
- `npm.cmd run check` → exit 0
- `npm.cmd run selfcheck` → **325/325**（原 319 + 新增 6）
- `node devtools/verify-parity.mjs` → `diff: []`、版本一致（新模块与双树同步）
- `git diff --check` → exit 0

## 3. 回滚与注意
- 回滚：撤回 `lib/project-activity-view.js`、host `parseProjectsFile` 中 activity 转发、shell 的 import/renderStaff/appendStaffProject 改动与 CSS 新增块，并同步 `bundle-v2/` 对应文件；`projects.json` 格式未改，无数据迁移。
- 浮窗 helper 页面与 host 快照由 DSH 启动时装载；改动后需完整重启 DSH（或重开对应 helper 窗口）才能在真实浮窗看到新列表，仅刷新主窗口不够。
- 活动时间来自缓存，刷新频率仍由 `activity_refresh_sec`（默认 3600s）决定；要立即看到最新项目活动可先 `assistant_project action=refresh_activity`（既有机制，本次未改）。
