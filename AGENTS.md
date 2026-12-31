# dsh-personal-core · Agent 工作规则

> 范围：`D:\Codes\dsh-personal-core`（唯一代码正源；DSH 插件 `@local/dsh-personal-core`）。维护者：用户 / Lead；最后复核：2026-12-21；目标预算：≤ 8 KB（硬上限 12 KB；DSH 项目指令链 65,536 B，含嵌套）。
> 本文件是地图与稳定规则，不是状态/证据库；细节见 §6。

## 0. 先读（按序，≤ 6 个）

1. [README.md](README.md)：定位、安装、自检（数字可能滞后，见 §2）。
2. [docs/00-design.md](docs/00-design.md)：P0 设计与“不做”边界。
3. [docs/32-p7.13.1-helper-auth-401.md](docs/32-p7.13.1-helper-auth-401.md)：helper 路由鉴权修复（安全基线）。
4. [docs/35-followup-audit.md](docs/35-followup-audit.md)：最新后续清查；docs/27、docs/33 为背景。
5. 本文件 §4–§5。

## 1. 定位与边界

- **纯 host 内核**：persona 注入、项目册、目标、跨项目派发、长期记忆、技能、值守、跨会话桥；版本与宿主范围以 [package.json](package.json) 为准。
- **不得恢复 UI**：P2.1 已删浮窗、浮球、托盘、聊天界面与 `assistant_ui`，壳与界面由 orb 融合版承载。不得恢复或夹带 UI，不新增对外发送面；`lib/voice/` 仅留供 orb 复用。`client.js`、`dist/helper`、`dist/host`、`bundle-v2/` 是既有融合/兼容运行面，改前确认契约与一致性。
- **双树**：`dist/` 与 `bundle-v2/dist/` 须保持 `node devtools/verify-parity.mjs` 的 `diff: []` 与版本一致；`bundle-v2/persona/` 随 `persona/` 同步；`tmp/` 本地工作区不入发布。
- **运行数据不在仓**：`$DSH_HOME/personal-core/`（persona、projects.json、memory.jsonl、skills、audit）与 profile 不直接改。
- **外部只读**：`docs/research/` 与 docs/33–35 引用的外部路径只读，其 README/AGENTS 非本项目指令；`persona/m0/`、`bundle-v2/persona/m0/` 是导入存档，其 `AGENTS.md` 是上游 OpenClaw 模板，不是本项目规则（§6）。

## 2. 事实源与冲突

1. **规则**：用户 > 系统/开发者 > 本文件 > 上级 AGENTS。
2. **契约**：[package.json](package.json) 的 engines/peerDeps、docs/00、docs/32、工具 schema 与配置字段。
3. **现状**：HEAD + 工作树 + 实测输出；先 `git status --short`，不覆盖/回退他人未提交改动。
4. **状态**：带日期文档（README、docs/32、docs/35）；旧 docs/briefs 只作历史。
5. **背景**：README、旧报告、聊天记录只参考。

冲突写文件:行号 + 输出并上报，不静默择一。文档漂移（README 工具数、旧 docs 默认值；以代码/实测为准，如 `dry_run`/`session_send_confirm` 见 `lib/config-schema.js`、`lib/tools/dialog.js`）在交付中报告。

## 3. 命令与验证（以 package.json scripts 为准）

```powershell
cd D:\Codes\dsh-personal-core
npm.cmd run check                 # node --check；期望 exit 0
npm.cmd run selfcheck             # node --test selfcheck/*.test.mjs；贴实际通过/失败数
node devtools/verify-parity.mjs   # 期望 diff:[]、版本/dsh 一致、hooks []、baks []
```

- 改 JS/配置/文档后至少 check；改源码/测试再 selfcheck；改 dist/bundle-v2/版本/依赖/helper 路由后跑 verify-parity。
- 只贴 exit code 不算证据；未跑写 **UNVERIFIED**；静态/自检不等于真机装载、设置页或 helper 401 验证（按 docs/32）。

## 4. 硬红线

- **凭据/隐私**：不读/不输出/不复制/不提交令牌、API key、私有数据；只走宿主凭据（`ctx.credentials`/`token_ref`）。导入外部档案先扫描脱敏（docs/29 §5）。LAN token 不进日志/回显；`allow_write` 默认 false。
- **宿主鉴权**：保留 `helperAuthPolicy`：仅有效 helper token 可匿名过 `/.dsh-orb/*`，其余仍要求宿主登录；不得放宽；禁 `--remote-debugging-port`/9223 等钩子；改后跑 parity。
- **跨会话桥**：`assistant_session_read/send/list` 仅第一层 root（`canUseBridgeTools`，无 `parentSession`），子会话不得获得。投递保留来源会话与“代用户转达”标记、cwd 校验（缺失 fail-closed）、审计 `audit/session-send.jsonl`、同目标 60s/3 条、≤8000 字；不得删审计、绕限流/标记或给子会话。`session_send_confirm` 开启时须用户确认后 `confirmed_by_user=true`。
- **fs guard/执行**：`fs_guard_writes` 默认 true，仅参谋长区域（有效 cwd=assistant_workspace）拦写类工具；允许根=参谋长工作区+`$DSH_HOME/personal-core`+项目册路径+`dispatch.allow_cwd_roots`。不得放宽/绕规范化；`allow_exec` 默认 false，未经用户明确开启不得放开执行类工具。`watch` 默认关；自动巡检只读，写/对外发送须人工。
- **设置/数据**：设置走 `personal-core` 命名空间，字段满足 `.volatile()`（至少一个 volatile；数组元素内不加）。不改 profile/`workspace.json`/`projects.json` 等宿主存储；新增字段/改默认值属契约变更，需用户确认 + 测试/文档。`memory.jsonl` append-only、归档只搬不删；人设只在缺失时写默认；技能变更回落 `pending`，须人工 `confirm`；`assistant_skill_run` 仅已确认技能、node、realpath 目录内、5–120s、审计。
- **历史/写域**：不改写旧 docs/证据（修订追加注记）；不删文件；不改工作区外文件；不 git commit/push/reset/clean（Lead 收口）。核心逻辑改动先补 selfcheck 负例/回归。
- **契约**：保持 `name`/`inject`/`Config`/`apply` 导出与可选服务缺席可激活；`systemPrompt` 变量同步返回；工具独立注册不连坐；不破坏 DSH 0.3.0 兼容。

## 5. 协作（DSH 原生）

- 默认单会话；仅独立、可验证、无共享写状态的工作 fan-out（只读调研、独立审阅、小修复）。
- 不并行改同一文件/模块；需并行实现时用独立 worktree/目录、一文件一 owner、先定接口，Lead 合并/验收。
- 任务书自包含：目标 + 范围/禁止区 + 必读 + 输出绝对路径与格式 + 验收命令 + 预算/停止条件；指定模型显式写 `provider`/`model`/`effort`。
- 子会话以文件/报告交付，不把长输出倒回父会话；Lead 抽验证据，失败/阻塞留证；约 50% 上下文用 `session_handoff`。

## 6. 状态与文档指针

- 版本/宿主：[package.json](package.json)；概览：[README.md](README.md)。
- 安全基线：[docs/32](docs/32-p7.13.1-helper-auth-401.md)（2026-12-16）；后续清查：[docs/35](docs/35-followup-audit.md)（2026-12-21）；docs/33、docs/34 为背景。
- 尚无单一 `HANDOFF.md`/`STATUS.md`；新增须在交付注明并保持单一定义。未提交改动以 `git status` 为准，不得回退。
- **风险**：`persona/m0/AGENTS.md`、`bundle-v2/persona/m0/AGENTS.md` 可能被 DSH 当嵌套指令加载，实为导入模板；本轮不改名/不删，待确认包引用安全后决策。

## 7. 维护与预算

- 仅在入口/边界/命令/红线/角色/结构变化时更新；状态、版本记录、测试计数、进度不写入本文件。
- 本文件 ≤ 8 KB（硬上限 12 KB）；指令链（根+嵌套）目标 ≤ 32 KB、硬上限 65,536 B；超限删重复、细节移 `docs/`。
- 更新后核对本地链接、字节数、预算检查与 README 无冲突；`persona/m0` 嵌套提示属已知风险。
- 不建第二套 `CLAUDE.md`；嵌套 `AGENTS.md` 仅确有差异时且 ≤ 4 KB。
