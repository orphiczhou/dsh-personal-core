# 49 · 线上排查：浮窗「项目」列表活动颜色看不见（结论：无代码缺陷，旧进程观察 + 重启已生效）

> 日期：2026-12-27 · 报障：用户大成「参谋长浮窗（orb）项目列表里，活动颜色那块没有标识出来」（上个会话 docs/45 交付的「活动颜色点 + 活跃度徽标 + 最近活动时间」在真实浮窗看不见）。
> 排查结论：**数据、host 转发、helper 装载、CSS、渲染五层全部验证通过，未发现代码缺陷**；报障观察对应的应是 **15:47:46 重启前仍在运行的旧 host/helper**（docs/45 已注明需完整重启 DSH）。当前实例（端口 5122）已加载新代码，浮窗应可见；本次交付的是**可复用的真渲染回归探针**与一条端到端合同自检，防止此类「真浮窗看不见」报障再退化成纯文本自检盲区。

## 1. 根因定位（证据链）

按任务书要求的五个可疑层逐一排除：

| 层 | 结论 | 证据 |
|---|---|---|
| ① 数据侧 | ✅ 正常 | `C:\Users\sir_c\.dsh\personal-core\projects.json`（mtime 2026-12-27T07:28:37Z）26 个在册项目**全部**带 `activity.last_activity_at`（有效 ISO）；活动统计 loop 于 07:28:06Z 全量落盘。运行中宿主的 `assistant_project list` 实测返回每项目「动态：最近活动 … 统计于 12-27 15:28」行。 |
| ② host 转发 | ✅ 正常 | `dist/host/index.js:17` 引入 `normalizeStaffProjectActivity`；`parseProjectsFile`（L3055、L3064）把清洗后的 `activity` 并入 staff snapshot 项目项；`GET /.dsh-orb/staff/state`（L3570）→ `collectStaffStateCached` → `readProjects` → 同一解析。 |
| ③ helper 装载版本 | ✅ 新代码在跑 | profile `node_modules\@local\dsh-personal-core` 是指向 `D:\Codes\dsh-personal-core` 的 junction（`readlinkSync` 实测）；运行中宿主 "DeepSeek Harness.exe" PID 11132 **07:47:46Z 启动**（端口 11392→5122 即此重启），orb electron PID 18848 **07:48:08Z** 由其 spawn，命令行即 `D:\Codes\dsh-personal-core\dist\helper\lib\main.js`，renderer 子进程 07:48:09Z 创建、`--app-path=D:\Codes\dsh-personal-core\dist\helper\lib`——**全部晚于**最后代码写入（shell.js 05:57:51Z、floating.css 05:58:12Z、host/index.js 06:44:40Z）。注意：profile `package.json:48` 的 `link:DSH小插件/plugin-personal-core` 是陈旧 spec（该目录仅剩 node_modules 二进制残留），实际装载路径就是本仓库。 |
| ④ CSS | ✅ 正常 | `floating.css:50-53 / 70-73` 浅深两套 `--staff-activity-*` 变量齐备；`[data-activity]` 四级 dot/badge/time 规则（L2079-2197）齐备；`@media (max-width:520px)` 只隐藏 `.staff-row-status`，不影响新增的 `.staff-project-status`/徽标/时间。 |
| ⑤ 渲染 | ✅ 正常（真渲染实测） | 见 §2 render-probe：真实 floating.html + shell.js + preload.cjs 在 orb 自带 Electron 里渲染 26 行真实数据，dot/badge/time 的计算样式全部非隐藏、按级别配色正确。 |

**根因判定**：报障发生在 15:47:46 重启**之前**（用户按 docs/45 交付说明自行重启以生效，端口随即 11392→5122）。旧实例装载的是 docs/45 交付前的 host/helper——旧 orb 渲染项目行自然没有活动标识。这不是代码缺陷，docs/45 §3 的「需完整重启 DSH」判断成立；且**只重开浮窗窗口不够**（host 侧 staff snapshot 转发在宿主模块里，仅重启宿主才重载）——本条对 docs/45「或重开对应 helper 窗口」的表述做勘误。

**未直接实测项（如实说明）**：运行中宿主的 `/.dsh-orb/staff/state` HTTP 响应体未直接抓取（helper token 只存在于宿主→orb 的进程环境，子会话不可读、AGENTS.md 禁 9223 CDP 钩子）；以「装载文件=当前文件（mtime<进程启动）+ 实渲染探针 + live 工具返回」三证替代。cua 看真实浮窗也因委派会话无应用授权（`APP_APPROVAL_UNAVAILABLE`）不可用，改用本探针（等价强度：同一 Electron 运行时 + 同一页面 + 同一 preload + 真实数据，仅 stub 宿主 IPC）。

## 2. 本次改动（无产品代码修复；交付验证工具与回归合同）

1. **`devtools/render-probe.cjs`（新增）**：真渲染回归探针。`node devtools/render-probe.cjs` 即跑——以 node 启动时自动 spawn orb 自带 Electron（`DSH_ORB_ELECTRON` 可覆盖路径）加载**真实** `dist/helper/assets/floating.html`（带 `?selftest=staff`）+ 真实 `preload.cjs`（sandbox/contextIsolation 与生产一致），只为 preload 暴露的全部 82 个 `orb:*` IPC 通道做宿主侧 stub；快照项目集来自真实 `$DSH_HOME/personal-core/projects.json`（缺文件时回退合成四级数据）。产出 `tmp/render-probe/report-{real,synthetic}.json`（DOM + 计算样式：每行 level、dot 背景/尺寸/display、badge 文字/颜色、time 文本/颜色）与 `shot-*.png` 截图。**不开 9223 调试端口、独立 user-data-dir、不触碰运行中的 DSH/orb**。
2. **`selfcheck/staff-project-activity.test.mjs`（追加 1 项，共 7 项）**：「端到端合同：项目册样例经 host 转发形状 → 行视图级别/文字/排序」——把 projects.json 形状样例（正常/仅 scanned/activity:null/无 activity 四类）走 `normalizeStaffProjectActivity`（host 转发形状）→ `staffProjectActivity`（行视图）→ `sortStaffProjectsByActivity`（排序），断言每行级别+文字齐备、非 none 行必有相对时间、无活动组稳定垫底、敏感字段不外泄。锁死「数据→渲染」契约。
3. **bundle-v2 镜像**：本次未改 `dist/`、`lib/`，无需同步（parity 天然 `diff: []`）。

### 本机实测记录（2026-12-27，Windows，Node v24）

- render-probe `scene real`：26 行、图例 4 项；行级 `idle` dot `rgb(151,157,166)`/8px/`display:block`，badge「较早」着色，time「1 小时前」着色（此刻全部项目距最近活动 >1h，故整列灰——属预期分级，非缺失）。
- render-probe `scene synthetic`：四级别齐验——`active` dot/badge/time `rgb(85,201,143)`（绿）、`recent` `rgb(110,168,255)`（蓝）、`idle` `rgb(151,157,166)`（灰）、`none` 描边点 + 虚线徽章「暂无活动」。
- 证据文件：`tmp/render-probe/{probe-log.txt, report-real.json, report-synthetic.json, shot-real.png, shot-synthetic.png}`。

## 3. 验证命令（全过）

```text
npm.cmd run check                 → exit 0
npm.cmd run selfcheck             → tests 340 / pass 340 / fail 0（含本文件 7 项）
node devtools/verify-parity.mjs   → filesA=filesB、onlyA/onlyB/diff=[]、版本 0.9.33-p7.14.1 相等、hooks []、baks []
git diff --check                  → exit 0
node --check devtools/render-probe.cjs → exit 0
node devtools/render-probe.cjs    → 两场景报告+截图落盘 tmp/render-probe/
```

## 4. 生效条件与用户可执行步骤

- **当前实例已生效**：2026-12-27 15:47:46 重启后的 DSH（端口 5122）+ orb（15:48:08）已加载 docs/45 全部代码。用户只需**点开浮球 → 侧栏「项目」页**（每次打开都会拉取快照）。15:47 之前的观察均来自旧 helper，不作数。
- **预期观感**：颜色分级按 `last_activity_at` 距今判定——≤5 分钟绿「正在活跃」、≤1 小时蓝「近期活跃」、>1 小时灰「较早」、无记录「暂无活动」描边点；当前多数项目是灰「较早」属正常（最近活动多在 1 小时前）。要立刻看到绿/蓝，可对刚动过的项目执行 `assistant_project action=refresh_activity`（既有机制，本次未改）。
- **若用户在 15:47 重启后、重开「项目」页仍看不见**：与本页全部证据矛盾，请回报线索（截图/具体项目名），下一步排查方向是「所见浮窗是否属于另一宿主实例」（本次全盘扫描未发现第二个 host/orb 实例）或系统层高对比度主题覆盖。
- 后续任何 helper/host 改动：**完整重启 DSH 才生效**（勘误 docs/45「或重开 helper 窗口」——那只对纯 helper 资产生效，host 侧模块必须随宿主重载）。

## 5. 回滚

- 本次无产品代码/`dist`/`lib` 改动，无需运行时回滚。
- 撤销本交付：删 `devtools/render-probe.cjs`、删 `selfcheck/staff-project-activity.test.mjs` 中第 7 项测试、删本文件与 `tmp/render-probe/` 证据目录；不影响任何功能。
