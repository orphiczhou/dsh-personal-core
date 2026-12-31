# dsh-personal-core 项目地图

> generated_at: 2026-12-24T20:12:00+08:00 · repo: `D:\Codes\dsh-personal-core` · branch: `main`
> git HEAD: `6d35f04b5446e2738ff61eae5488a06d4949483d`（2026-12-21，工作树有未提交改动）
> 包: `@local/dsh-personal-core@0.9.32-p7.13.1` · Node `>=20` · DSH `>=0.3.0-rc.2 <0.4.0-0`
> 覆盖：当前工作树源码、关键文档、20 个 selfcheck 文件、dist/host 与 helper 入口、bundle-v2 对比；未使用 AOCI（仓内未发现 `aoci*`/`.aoci` 索引）。
> 边界：本图是导航，不是契约或验收凭证；冲突时以用户 > `AGENTS.md` > `package.json`/源码与实测为准。**未做真机装载、设置页、helper 401 或浏览器 E2E 验证。**

## 1. 一句话定位

面向 DeepSeek Harness 的「冷静参谋长」单 bundle：向 DSH 注入参谋长人格/工作规则/项目聚焦/已确认记忆/技能索引，并提供**项目册、目标、受控派发、长期记忆、专属技能、只读值守、跨会话桥、局域网调度**。核心源码是 host 插件；同一个包还挂着既有 orb 融合运行面（`orb-host`、浮球 helper、语音、设置页分区）。它不是独立进程式应用，也不自己调用模型——工具和子会话都由 DSH 宿主提供。

## 2. 当前快照

- `git status --short`（生成本图前）：4 个已修改（`docs/research/.../README.md`、`index.js`、`lib/assistant-scope.js`、`selfcheck/bridge-scope.test.mjs`）+ 4 个未跟踪（`AGENTS.md`、`docs/33/34/35-*.md`）；本图生成后新增 1 个未跟踪的 `docs/PROJECT_MAP.md`。
- 最关键的未提交改动：`docs/35` 的 P0-A「跨会话桥 root-only」已落入工作树——`lib/assistant-scope.js:105-107` 新增 `canUseBridgeTools(agent)`，`index.js:172-173` 的 `dialogWhen` 改为只按它判定；`selfcheck/bridge-scope.test.mjs` 补了 4 条断言。**以下涉及桥门禁的描述按当前工作树写，不按 HEAD。**
- 实测（2026-12-24）：
  - `npm.cmd run check` → **exit 0**（`node --check` 全清单通过）。
  - `npm.cmd run selfcheck` → **272 tests / 272 pass / 0 fail**（约 19.3s，`node:test` + mock/temp 目录）。
  - `node devtools/verify-parity.mjs` → `filesA=121, filesB=121, onlyA=[], onlyB=[], diff=["helper/assets/floating.css"]`；版本 `0.9.32-p7.13.1` 相同、`dsh` 配置相同、`hooks=[]`、`baks=[]`。**严格双树校验当前不通过**（详见 §10）。
- 额外哈希对比：`bundle-v2/index.js`、`bundle-v2/lib/assistant-scope.js` 与根树相比也不同（该脚本只比较 `dist/`，不比较这两处源码镜像）。`bundle-v2` 自 2026-12-16 起未同步。

## 3. 系统边界与运行形态

- **宿主契约**（`package.json:8-17, 27-60`）：Node `>=20`，DSH `>=0.3.0-rc.2 <0.4.0-0`；`main=index.js`；导出 `.`、`./host`→`dist/host/index.js`、`./client`→`client.js`、`./cordis.patch.yml`。`files` 只打包 `index.js / lib/ / persona/ / dist/ / client.js / cordis.patch.yml`。
- **bundle 装配**（`cordis.patch.yml:4-60`）：一次插入三行：
  1. `personal-core`（全局，`@local/dsh-personal-core`）：提供设置命名空间、systemPrompt 变量/段、条件工具、guard、store；
  2. `preset-chief`（`@deepseek-ai/dsh-agent-preset`，id `chief`）：文件读写、搜索、技能文件、web、todo、ask-user 等基础工具——**没有** shell、subagent、subagent-control 插件；
  3. `orb-host`（`@local/dsh-personal-core/host`，`autoStart: true`）：已有 orb 融合宿主，负责 `/.dsh-orb/*` 路由、helper 生命周期、浮球/托盘/语音等。
- **口径区分**：`AGENTS.md:16-18` 所谓「P2.1 纯 host 内核、不得恢复 UI」指旧的独立浮窗/聊天/`assistant_ui` 已被删；**不是**说包内没有界面运行面。`client.js` 是唯一的 core 会话外界面（设置页分区），`dist/host` + `dist/helper` 是既有 orb 融合兼容面，改动前要核契约与双树一致性。当前没有 `assistant_ui` 工具。
- **安装形态**（README，未在本轮复验）：以 junction 装到 `C:\Users\sir_c\.dsh\profiles\desktop\node_modules\@local\dsh-personal-core`，由 desktop profile 的 bundle patch 挂载；运行数据不属于仓库。

## 4. 仓库地图

| 路径 | 职责 | 关键入口 / 备注 |
|---|---|---|
| `index.js`（644 行） | 插件入口与全部接线：`name`/`inject`/`Config`/`apply`；5 组 systemPrompt 变量+段；工具工厂与门控；fs/exec guard；工具开关同步；设置变更热应用 | `index.js:19-59` 导出/inject；`:204-251` prompt；`:266-326` 核心+技能；`:328-408` 跨会话/值守/LAN；`:411-507` registry+guards；`:572-641` restrict/设置刷新 |
| `lib/` | 可单测的纯逻辑：`config-schema.js`（Config）、`config-value.js`（volatile 解包）、`paths.js`（DSH_HOME 与原子写）、`projects.js`、`memory.js`、`persona.js`、`assistant-scope.js`、`fs-guard.js`、`format.js` | `lib/config-schema.js:16-181`；`lib/paths.js:13-99` |
| `lib/tools/` | 核心 8 工具与跨会话/局域网工具实现 | `project.js`、`goal.js`、`dispatch.js`、`run.js`、`memory.js`、`brief.js`、`dialog.js`、`lan.js` |
| `lib/skills/` | 专属技能存储/索引、管理工具、脚本执行门、prompt 索引 | `store.js`、`tools.js`、`run.js`、`prompt.js` |
| `lib/watch/` | 只读值守：状态机、6 种 check、60s runner、watch 工具 | `state.js`、`checks.js`、`runner.js`、`tools.js` |
| `lib/voice/` | 语音手势/注入器辅助（供 orb helper 复用） | `dist/helper/lib/main.js:6` 反向 import `lib/voice/voice-gesture.js` |
| `client.js`（923 行） | DSH 设置页「参谋长」分区（浏览器半，`window.__ModuleLoader__.load`，`settings.section` slot，order 19）；读 `remote.settings.describe`、写 `mutate('personal-core', ops, revision)`，冲突重拉 | 只编辑设置子集，不展示密钥；`exports.apply/inject/__pc`；`client.js:891-921` |
| `cordis.patch.yml` | 吸收后的单 bundle 声明：`personal-core` + `preset-chief` + `orb-host` | `:7-12` 全局配置（`ui_enabled:false`、`identity_scope:assistant`、`fs_guard_writes:true`） |
| `persona/` | 默认人设三文件 + `OPERATING.md`；`persona/m0/` 是导入存档，内部 `AGENTS.md` 不是本项目规则 | 首次缺失才从 `persona/` 模板复制到 `$DSH_HOME` |
| `dist/host/index.js`（41,695 行） | 吸收的 `orb-host` bundle（compiled；导出 `apply/inject/name`）；`/.dsh-orb` HTTP 路由、权限/auth、Electron helper 管理、设置/模型/会话状态、选区/Computer Use 等 | `:3341-3418` 路由与 auth；`:3459+` 具体路由；`:41558-41658` inject/apply；`:41695` 导出 |
| `dist/helper/`、`dist/voice/`、`dist/native-selection/`、`dist/computer-use/` | 既有 orb helper（Electron 球/托盘/选区/语音等）与原生运行资产；`dist/helper/assets/floating.css` 等 | `dist/helper/lib/main.js` 为 Electron main；`dist/` 磁盘上 121 文件，但 git 只跟踪其中 5 个 helper 文件（其余被 `.gitignore` 的 `**/dist/` 忽略） |
| `bundle-v2/` | 吸收迁移期的打包/兼容副本（含自己的 `package.json`、`lib/`、`dist/`、`persona/`、`node_modules`） | 不是当前源码正源；对根源码有漂移（见 §2/§10），发布前必须同步/校验 |
| `lib/lib/` | 旧目录布局的重复副本（17 个受跟踪文件） | 当前源码未找到 `lib/lib` 的显式 import；但 `files:["lib/"]` 会把它打进包，属清理风险，勿当现行模块修改 |
| `selfcheck/`（20 个 `*.test.mjs`） | `node:test` 回归：scope、dialog、dispatch、fs-guard、memory、persona、项目、schema、skills、watch、LAN、voice、voice-send、bridge-scope 等 | 共 272 例；主要用 mock ctx 与 temp 目录 |
| `devtools/` | 独立试验/验收脚本：`verify-parity.mjs`（双树/版本/hooks/baks 检查）、CDP/voice/inventory/absorption 脚本 | 非生产依赖；大部分是历史本地工具 |
| `docs/`（43 个 md + 子目录） | 设计、阶段验收、审计与外部调研；`00` 是 P0 设计、`32` 是 helper 401 安全基线、`33/34/35` 是 2026-12-21 的后续调研与路线 | `docs/33`–`35` 与 `AGENTS.md` 目前未跟踪；`docs/research/` 外部路径/上游资料只读 |
| `tmp/`、`node_modules/`、`bundle-v2/node_modules/` | 本地临时/依赖，已忽略，不入库 | `tmp` 约 42.8 MB，含历史探针和产出，不作事实源 |

## 5. 启动与调用链

```
DSH 0.3.x host
 ├─ personal-core（全局，index.js）
 │   ├─ systemPrompt：variable/section 各 5 组（identity/focus/operating/memory/skills）
 │   ├─ AgentToolRegistry（@deepseek-ai/dsh-tools/pipeline）→ ctx.tools.include → agent 维度 set(gate)
 │   ├─ tools.guard：fs 写 guard（仅参谋长区域）、exec/内置工具开关
 │   ├─ ctx.tools.restrict：设置页关闭的工具 / 未授权执行类
 │   └─ stores：$DSH_HOME/personal-core/*
 ├─ preset-chief（指挥官）：DSH 基础工具 + 上面的 assistant_* 工具可见性
 └─ orb-host（dist/host，apply）
     ├─ ctx.webServer.register(prefix=/.dsh-orb, auth=helperAuthPolicy)
     ├─ ProfileStore / OrbRuntime：状态、会话、设置、模型、附件、更新、历史
     └─ 按 autoStart + ball-enabled 启停 Electron helper（dist/helper）
          ↔ helper HTTP（x-dsh-orb-helper token；缺 token 走宿主登录态）
```

- `personal-core` 的 `inject` 服务：`systemPrompt`、`tools`、`workspaceRegistry`、`subagents`、`agents`、`sessionController`、`sessions`（`index.js:50-58`）。代码大量用 `ctx.get(...)`/可选链做缺席降级：变量/段、工具注册、guard、store 各自 try/catch，单点失败不连坐其它（`index.js:196-259, 266-295, 457-507`）。
- prompt 5 段/变量与顺序：identity 8900、focus 8950、operating 8960、memory 8970、skills 8990（`index.js:63-64, 204-251`）。变量回调**必须同步**返回（`lib/assistant-scope.js:3-5` 等注释与 `lib/persona.js:390-452`）；非参谋长会话返回 `''`，宿主丢弃空段。
- 工具可见性不是注册时按会话 destroy，而是：注册到 `AgentToolRegistry`；`ctx.tools.include(toolRegistry)` 挂入全局；`toolRegistry.set(agent, names)` 把满足 gate 的名字写进该 agent 的 scope（`index.js:71-77, 411-455`）；`agent/created`、`agent-preset/selected`、`settings/document-updated` 时重放（`:605-626`）。
- 运行时初始化顺序（`index.js:66-125`）：`ensureDirs`/`ensurePersonaFiles` → 人格漂移核验（只告警）→ ProjectStore/MemoryStore → 后台 `promoteDaily` → 可选自动创建工作区 → prompt → 工具注册 → guard → 同步工具集合。`allow_exec` 默认 false，`watch.enabled` 默认 false。

## 6. 工具面（16 个定义，watch 默认关闭时实挂 15 个）

| 组 | 工具 | 默认可见条件 | 实现 / 要点 |
|---|---|---|---|
| 核心 · 8 | `assistant_project`、`assistant_goal`、`assistant_dispatch`、`assistant_run`、`assistant_continue`、`assistant_remember`、`assistant_recall`、`assistant_brief` | `chiefWhen`：`agentPreset==='chief'` 且不在 `disabled_tools` | `index.js:266-299`；`lib/tools/*` |
| 专属技能 · 3 | `assistant_skill`、`assistant_skill_index`、`assistant_skill_run` | `chiefWhen`；`skills_enabled=false` 时前两个不注册，`skill_run` 仍注册但执行期拒绝 | `index.js:300-326`；`lib/skills/{tools,run}.js` |
| 跨会话桥 · 3 | `assistant_session_read`、`assistant_session_send`、`assistant_session_list` | `dialogWhen`：**`canUseBridgeTools(agent)`＝无 `header.parentSession` 的第一层 root**（不要求 chief，也不再白名单）；且不禁用 | 工作树新口径 `index.js:172-173`；`lib/assistant-scope.js:92-107`；`lib/tools/dialog.js:439,493,763` |
| 值守 · 1 | `assistant_watch` | `chiefWhen` 且 `watch.enabled===true`；默认 false → 不注册 | `index.js:348-377`；`lib/watch/tools.js` |
| 局域网 · 1 | `assistant_lan` | `chiefWhen`；初始导入失败/形状不对会 warn 并跳过 | `index.js:379-409`；`lib/tools/lan.js` |

- **计数漂移**：实际定义 16 个、watch 关时实挂 15 个（`docs/33:47-60` 已记录）。`README.md:14` 仍写「十三个工具」，`index.js:5-6` 的头注释仍写「15 个…跨会话 2」，均落后于代码；以 `index.js:264-409` 为准。
- 工具既有统一输出契约（多数 `output.schema` 为 string，`assistant_dispatch` 为 object 并 JSON render；schema 里 required 放顶层而非属性内，见 selfcheck）。工具定义全在各自 `create*` 工厂；`index.js` 只做接线与门控。
- 从 chief 派出的子会话固定 `agentPreset:'chief'`（`lib/tools/dispatch.js:385`），因此会通过 `chiefWhen` 看见核心/技能/LAN 工具；受 cwd 限制的 guard/开关不生效于项目 cwd（`isAssistantRegion` 仅认参谋长工作区）。工作树 root-only 门禁后，子会话拿不到 `assistant_session_*`。

## 7. 关键机制

### 7.1 身份、区域与提示词

- 三个容易混淆的判定：
  - `isAssistantSession(context, config, workingDirectory)`：有效 cwd 规范化等于 `assistant_workspace`（默认 `D:\DSH助理`）才注入 prompt；`identity_scope='all'` 时所有 Agent 都注入（`lib/assistant-scope.js:50-62`，`lib/persona.js:390-452`）。
  - `isChiefPresetAgent(agent)`：只看 `agent.session.header.agentPreset==='chief'`，用于**工具可见性**（`lib/assistant-scope.js:65-67`，`index.js:161`）。
  - `isAssistantRegion(agent, config, workingDirectory)`：只按**有效 cwd == assistant_workspace**，用于 fs 写 guard、执行类开关、内置工具开关、工具 restrict；cwd 不可解析则视为非区域（`lib/assistant-scope.js:77-83`，`index.js:163-166, 457-507`）。因此「别的工作区的 chief 会话」能看到 `assistant_*`，但不会被参谋长区域 guard 限制；这是 2026-12-10 裁决，不是漏洞本身。
- 有效 cwd 取 `ctx.workingDirectory.get(session)` 投影；不可用时回退 `header.cwd`（`lib/assistant-scope.js:25-36`）。子会话的 `header.cwd` 可能是父目录，不能拿它判区域。
- 人格文件：默认三文件 `SOUL.md`/`IDENTITY.md`/`RELATIONSHIP.md`；`OPERATING.md` 独立、不参与 hash 基线；首次缺失才复制/写默认，之后只读并在 `persona/hash.json` 留基线；启动 `verifyPersona` 只告警漂移，不重写、不阻断（`lib/persona.js:339-367, 302-333`）。`memory` boot 段按 sessionId 做内存缓存（`index.js:195-218`，`lib/persona.js:433-452`）。
- **已核实缺陷**：`buildFocusBlock` 用 `active.name`（`lib/persona.js:426`），但 `ProjectStore` 的字段是 `title`（`lib/projects.js:75-86`；同文件 448 行及 `lib/tools/project.js:92` 也用 `title`）。有激活项目时 prompt 的「当前聚焦」会把项目名渲染成 `undefined`；当前 selfcheck 未断言此字段，未修。旧 `lib/lib/persona.js:106` 反而是 `active.title`。

### 7.2 项目册与目标

- `ProjectStore` 存 `$DSH_HOME/personal-core/projects.json`：`{version:1, active_project_id, projects:[...]}`；项目字段 `id/path/title/goal/next/status/last_session_id/last_child_name/last_run_at/created_at/updated_at`；`status ∈ active|paused|done|blocked`；`path` 必须绝对；重复 path 返回已有；`add` 只登记并 `mkdir`（由 tool 层做），不创建宿主工作区（`lib/projects.js:13-130`；`index.js` tool 工厂负责 workspace 兼容）。写盘走 `paths.js` 的 tmp+rename；坏 JSON 改名 `.corrupt-<ts>` 后回落空册并告警（`lib/paths.js:64-99`，`lib/projects.js:25-45`）。
- `assistant_project` 支持 `list/add/focus/update/remove`，`list` 可与 `ctx.workspaceRegistry.list()` 合并；`remove` 只从册删除，不删目录/工作区/会话。`assistant_goal` 只改项目册里的 `goal/next`，**不写宿主 `ctx.goals`**（`lib/tools/project.js`，`lib/tools/goal.js`；docs/00:84-90）。

### 7.3 记忆

- 默认 `memory.jsonl` 是**逐条 append-only**；`remember` 默认 `status=candidate`，`confirm=true` 才 `verified`；`(scope, project_id, text)` 完全一致去重；`scope=user|project`，kind `fact|preference|decision|stance`（`lib/memory.js:22-43, 413-442`）。
- 检索 `recall`：默认 hybrid = `0.7×字符3-gram哈希向量余弦(128维) + 0.3×BM25关键词`，再乘状态权重（verified 1.0 / candidate 0.6）和 30 天半衰；纯向量命中需 cosine≥0.3 且至少共享 1 字符；`mode:'keyword'` 可退回旧行为；`why` 返回分量（`lib/memory.js:25-36, 253-340, 473-543`）。持久倒排索引 `memory-index.json` 是缓存，digest 变化会重建（`:278-315`）。
- `boot` 只注入 verified 且 scope 为 user 或当前项目，pinned 优先，截 `memory_boot_chars`（默认 2000）；`remember` 同时写每日日志 `memory/daily/YYYY-MM-DD.md`（单日 ≤64KB）；`promoteDaily` 对近 7 天出现 ≥2 次的日记条目升级为 candidate（不自动 confirmed）；容量默认 2000 条，超出按保留分搬入 `memory-archive.jsonl`，只搬不删（`lib/memory.js:33-36, 452-464, 578-650`，`index.js:113-125`，`lib/tools/memory.js`）。
- 注意：注释顶部仍写默认 500（`lib/memory.js:10`），实际常量是 2000（`:33-34`）；以常量/代码为准。

### 7.4 派发与续聊

- `assistant_dispatch`：`prompt` 必填（≤20000）；可选 `provider/model`（必须成对）、`reasoning_effort ∈ off|low|high|max`、`cwd`、`output_schema`（根须 object）、`max_depth 1..3`、`timeout_sec 60..3600`、`name`。路由/白名单/cwd/默认值校验在 `lib/tools/dispatch.js:93-232, 289-327`；`dispatch.enabled` 可总关；`require_description` 可选强制描述。
- `startChild` 调 `ctx.subagents.startActivation({provider:'spawn', parent, cwd, delivery:'parent', agentPreset:'chief', prompt, ...})`（`:374-389`）；权限上限=父会话权限，**无 per-call 降权参数**。返回的 `activation.result` Promise 只挂 `then(clearTimer)`/`catch`，**绝不 await**（`:397-421`）；超时 `dispose` 只是尽力清理，不改变已返回成功。没有 wait、dispatch_id、幂等键或持久派发台账（docs/33 P0-3 / docs/35 §6 P0-C 仍是候选）。
- `assistant_run` 用同一 `startChild`，但 `applyDefaults:false`（不传即继承父路由），任务书自动带项目目标/下一步/工作纪律；成功后只更新项目的 `last_session_id/last_child_name/last_run_at`（`lib/tools/run.js:164-223`）。
- `assistant_continue` 用 `ctx.subagents.sendMessage` 对同树 `last_session_id` 投递；若 `UNAUTHORIZED/AGENT_NOT_FOUND/...` 等跨树错误，降级为 `ctx.agents.resume/get` 取回持久化会话，再用 `target.followup` 或 `target.steer` 投递（`lib/tools/run.js:88-128, 247-271`）。只投递，不等待完成。
- 已知路由条件：`assistant_dispatch` 配置默认路由/白名单只在传入 `provider/model` 或 config 默认完整时生效；`assistant_run` 的 `applyDefaults:false` 是刻意保持旧行为。`allowed_models` 空=不限；`allow_cwd_roots` 空=参谋长工作区+项目册目录（`lib/tools/dispatch.js:58-92, 205-232, 289-327`）。

### 7.5 跨会话桥（P7-G1，当前工作树）

- 三个工具：`assistant_session_read`（读最近消息，默认 10、上限 30、单条截 2000 字；支持 `parent_session_id` 显式 durable parent 地址）、`assistant_session_send`（给指定 `session_id` 投递，≤8000 字，限流 60s/3 条/目标）、`assistant_session_list`（列可见会话，过滤归档，按 workspace/pattern/limit；默认 50、上限 200）（`lib/tools/dialog.js:32-42, 439-520, 701-850`）。
- 默认是真投递：`dry_run` 缺省 false，只有显式 `dry_run:true` 才仅预览；`session_send_confirm` schema 默认 false，只有开启为 true 才要求 `confirmed_by_user:true`（`lib/config-schema.js:85-88`，`lib/tools/dialog.js:538, 580-586`）。目标**全局可见**、不再做工作区白名单（`:7-9, 536`）；投递文本首行强制 `【来自…，代用户转达，非用户本人输入】`（`:75-78, 551`）；`queue`/`steer` 依据目标 `running`/`pendingInput` 选择（`:601-635`）。
- 审计文件 `$DSH_HOME/personal-core/audit/session-send.jsonl`，只记 `source/target/cwd/mode/text_sha256/text_len` 等，不记正文（`:651-669`）。
- 当前工作树 `dialogWhen` 只对 `canUseBridgeTools(agent)`＝root 会话开放；`docs/35:194-205` 记录 P0-A 的根因是子会话继承 `agentPreset:'chief'` 且有 `parentSession`，旧门禁 `isChief || isRoot` 会放行子会话。**真机派子会话验证仍未做**（`docs/35:205`）。root-only 修复带来的新行为对 `watch` 的投递无影响（watch 走 `subagents.sendMessage`/`sessionController`，不走 dialog，docs/35:127）。
- 文档漂移：`docs/27` 仍写 `dry_run` 默认 true/`session_send_confirm` 默认 true；以 `config-schema.js` + `dialog.js` 为准。`client.js:45` 的 `DEFAULTS.session_send_confirm` 仍写 `true`（表单兜底常量），与 host schema 的 `false` 不一致；host 是权威。

### 7.6 专属技能

- 目录：`$DSH_HOME/personal-core/skills/<name>/SKILL.md` + `scripts/` + 元数据；回收站 `skills-trash/<name>-<ts>/`。名称 `[a-z0-9][a-z0-9-]{1,40}`，最多 200 个；单文件 ≤256KB；允许脚本扩展名 `.js/.mjs/.ps1/.py/.md`；写入用原子写（`lib/skills/store.js:28-62, 292-370`）。
- 状态机：新建/修改任何正文、脚本、描述、标签 → `pending`（已 confirmed 的会记 `reverted_from`）；`confirm` 才进入 confirmed/可执行；外部改写 `SKILL.md` 使 hash 漂移，确认失效；`delete` 移入 trash 不真删；`reject` 拒信（`lib/skills/tools.js:93-190`，selfcheck `skills.test`）。
- `assistant_skill_run` 执行门全部 fail-closed：`skills_enabled !== false`、技能 `confirmed`、显式 `confirm:true`、`script` 经解析/realpath 必须在技能目录内、只 `spawn(process.execPath, [script,...args])` 且 `shell:false`、超时 5–120s（默认 60s，超时 kill 并标 `timed_out`）、stdout/stderr 各 8000 字符、每次追加 `skills/runs.jsonl` 审计（`lib/skills/run.js:1-13, 91-190`）。`assistant_skill_index` 可列全部（含 pending），但只有 confirmed 进入 prompt 索引（`lib/skills/prompt.js`）。

### 7.7 值守

- `watch.enabled` 默认 **false**（opt-in）；开启才注册 `assistant_watch` 并启动 60s 心跳（`index.js:348-377`，`config-schema.js:145-173`）。`runner.js:1-17` 纪律：自动路径**只读**（不写文件/配置、不对外发送、不花钱、不批 gate）。
- 6 种 check：`fs-changed`、`git-dirty`、`job-failed`、`subagent-pending`、`goal-stale`、`schedule-due`；每次 5s 超时，返回 `{hit, fingerprint, summary, evidence}`，不向宿主抛错（`lib/watch/checks.js:21-32`）。
- 命中后的顺序：静默时段 → fingerprint 冷却 → 单 watcher 日上限 → 每日唤醒预算（默认 20）→ 投递到专用值守会话；预算耗尽降级 `inject`（不唤醒）；失败退避 60→120→300→900s，第 5 次自动禁用（`lib/watch/runner.js:1-17, 32-35, 493-594`）。消息 `source.kind='personal-core-watch'`，不伪装用户消息（`:74-86`）。
- 持久面：`$DSH_HOME/personal-core/watch/{watchers.json, events.jsonl, budget.json}`；`events.jsonl` 超 `max_events_bytes`（默认 2MB）轮转 `.1`（`lib/watch/state.js:1-12, 20-62`）。值守会话优先 `watch.session_id`/标题复用，无则新建顶层会话（默认 chief），`parent_session_id` 指向的会话不存在时跳过、不会回落首个 agent（`docs/33:85-86`，selfcheck）。
- 没有自动回写项目目标/参谋长主会话的通道；无自动执行写操作/对外发送/花钱的路径。

### 7.8 局域网调度（LAN）

- `assistant_lan` ops：`status | tasks | nodes | submit | watch | cancel | …`（完整 enum 见 `lib/tools/lan.js:716-720`）；默认 `lan.enabled:true`、`allow_write:false`——只读 status/tasks/nodes 走 3091 状态面板；写口（submit/cancel）走 3093 需显式 `allow_write=true` 且有 token（`lib/config-schema.js:104-138`，`lib/tools/lan.js:1-27, 528`）。
- 安全：只接受私网 IPv4 字面量 base URL（`isPrivateHost`/`normalizeBaseUrl`）；`token_ref` 经 `ctx.credentials` 解析优先，明文 `token` 仅 deprecated 回落且返回 `token_source:"plaintext"` 警告；token 只进 `x-lan-token` 头，不进日志/输出；写口还需通过本地门控；`watch` 每 8s 轮询并处理 429 退避（selfcheck、`lib/tools/lan.js` 注释/异常表）。节点 a/b/c/d 由内置或设置 `nodes` 定义。

### 7.9 orb-host / helper / 鉴权

- `dist/host/index.js` 是编译后的既有 `orb-host` 插件：`inject` 7 个宿主服务（`webServer`、`connection`、`sessionController`、`workspaceController`、`sessions`、`agentDefaultModel`、`remoteAccess`，`:41558-41568`）；`apply` 里建 `ProfileStore` / `OrbRuntime` / 设置历史 / 路由 / `UpdateChecker`，按 `autoStart` + `ballEnabled` 启停 helper（`:41575-41658`，Linux 不启动 helper，`:41571` 注释）。
- `/.dsh-orb` 前缀路由（`:3341-3418, 3444-3520`）包含：`GET /settings`、`/models`、`/tcc`、`/staff/state`、`/usage`、`/update`，`POST /staff/session`、`/voice/start|stop`，以及 helper token 保护的 `/avatar`、`/attachment` 等。不要把这些路由当作 core 的 `assistant_*` 工具 HTTP API——它们是 orb 融合壳的控制面。
- **鉴权基线**（docs/32，2026-12-16）：`helperAuthPolicy(deps)` 仅当 `helperTokenOk`（header）或 `helperQueryTokenOk`（`?token=`）命中才返回 `anonymous`，否则 `required`（宿主登录态）；`handle()` 内对 helper 路由还会再次校验 token（`dist/host/index.js:3387-3417, 3444-3452`）。`AGENTS.md:47` 明令不得放宽；docs/32 记录无 token→401、带 token→200 的当时真机结果，并移除过 `--remote-debugging-port=9223` 临时钩子；`verify-parity` 当前 `hooks=[]`。
- `dist/helper/lib/main.js` 是 Electron helper（球/托盘/选区/语音/附件等）；其 `import { createTapDetector } from "../../../lib/voice/voice-gesture.js"` 说明 helper 直接复用根 `lib/voice/voice-gesture.js`；`dist/voice` 与 `dist/native-selection`、`dist/computer-use` 同属此融合运行面。`dist/host` 只展示上层路由与入口，未逐段审计 4 万行 compiled bundle。
- 设置页 `client.js` 只做 `settings.section` 的 UI；不是聊天/浮球 UI，不直接读 host HTTP（避免桌面端 origin `dsh-app://app` 打不到宿主）。`client.js:19-32, 891-913` 可证。

## 8. 持久化与配置

**`$DSH_HOME/personal-core/`（DSH_HOME 缺省 `~/.dsh`）——运行数据不在仓库、不在 git：**

| 路径 | 写入者/用途 | 关键约束 |
|---|---|---|
| `persona/{SOUL,IDENTITY,RELATIONSHIP}.md`、`OPERATING.md`、`hash.json` | 首次缺失写默认/模板；用户可改；hash 基线用于漂移告警 | `ensurePersonaFiles` 只补缺；`OPERATING.md` 不参与 hash；verify 只告警 |
| `projects.json` | ProjectStore：项目册、激活项、last_* 指针 | 原子写；坏 JSON 备份 `.corrupt-<ts>` |
| `memory.jsonl` | 长期记忆，逐行 JSON | append-only；坏行跳过计数；容量治理只搬不删到 `memory-archive.jsonl` |
| `memory-archive.jsonl` | 超容量迁移的旧记忆 | 只追加/重写为更长，永不删除历史 |
| `memory-index.json` | BM25 倒排索引缓存 | digest 过期即重建，可删；写失败不影响检索 |
| `memory/daily/YYYY-MM-DD.md` | `remember` 的每日日志；`promoteDaily` 读取 | 单日 ≤64KB；重复出现的条目升级为 candidate |
| `skills/<name>/`、`skills/runs.jsonl`、`skills-trash/` | 技能内容/脚本/执行审计/回收站 | 技能变更→pending；run 需 confirmed+confirm:true+realpath 校验 |
| `watch/{watchers.json, events.jsonl, budget.json}` | 值守定义、审计、每日预算 | 状态原子写；events 轮转；损坏备份 `.corrupt-*` |
| `audit/session-send.jsonl` | 跨会话真投递审计 | 只记 hash/长度等，不记正文；不可删审计 |
| `state.json`、`chat-session.json` | `lib/paths.js:33-41` 仍导出路径 helper | 当前源码未找到调用者（历史残留）；不要把它们当现行契约 |

**配置（`lib/config-schema.js:16-181`，命名空间 `personal-core`）**：所有设置字段均通过 `.volatile()` 暴露；数组元素内不加 volatile（注释与 schema 纪律）。分组：
- 顶层：`assistant_workspace`（`D:\DSH助理`）、`auto_create_assistant_workspace`（true）、`identity_scope`（`assistant|all`，缺省 assistant）、`memory_boot_chars`（2000）、`max_recall`（8）、`disabled_tools`（[]）、`tools_catalog`/`tools_catalog_at`、`fs_guard_writes`（true）、`allow_exec`（false）、`skills_enabled`（true）、`session_send_enabled`（true）、`session_send_confirm`（false）、`ui_*` 旧字段（仍在 schema 以兼容，但 P2.1 后不是活动 UI 功能）。
- `dispatch`：`enabled`（true）、`default_provider/model`（空，空=继承父路由）、`default_reasoning_effort`（high）、`allowed_models`（[]=不限）、`max_depth`（2，1..3）、`timeout_sec`（900，60..3600）、`allow_cwd_roots`（[]=参谋长工作区+项目目录）、`require_description`（false）——对象整体 volatile。
- `lan`：`enabled`（true）、`allow_write`（false）、`token`（deprecated 明文）、`token_ref`（凭据名）、`base_url`（`http://192.168.3.23:3091`）、`write_base_url`、超时、`nodes`。
- `watch`：`enabled`（false）、`interval_sec`（60，60..3600）、`daily_budget`（20）、`quiet_hours`、`session_id`、`parent_session_id`、`target_preset`（chief）、`title`、`cwd`、`name`、`max_events_bytes`（2MB）。
- `session_send_allow_workspaces` 与 `session_bridge_peers` 已 deprecated，仅保留解析兼容，不再限制（`config-schema.js:89-98`）。`ui_enabled` 等旧字段仍声明（`:174-180`），但 `cordis.patch.yml` 默认 `ui_enabled:false`。

## 9. 构建、运行、测试

```powershell
cd D:\Codes\dsh-personal-core
npm.cmd run check                 # node --check 全部脚本，当前 exit 0
npm.cmd run selfcheck            # node --test selfcheck/*.test.mjs，当前 272/272 pass
node devtools/verify-parity.mjs  # 当前 diff=[helper/assets/floating.css]，故未达 diff:[]
```

- 没有独立的 build 脚本或 TypeScript/打包器；`dist/` 是吸收 orb 运行面的**现成构建产物**，与 `bundle-v2/dist/` 镜像靠 `verify-parity` 手工比对。改 `dist/` 或 `bundle-v2/` 后必须让 `verify-parity` 的 `diff:[]`、版本/dsh 一致、`hooks:[]`、`baks:[]`；改源码至少 `check`，改源码/测试再 `selfcheck`（AGENTS §3）。
- 约定：`npm.cmd run check` 只覆盖脚本清单（`package.json:71-74`），不覆盖 `bundle-v2` 的旧源码，也不做运行时加载。`selfcheck` 是纯 Node/mock/temp 环境，不等于 DSH 真机装载/设置页/helper 401/浏览器 E2E（AGENTS:41）。
- `package.json` 有 `files` 白名单：`selfcheck/`、`devtools/`、`docs/`、`tmp/` 不进发布；`lib/` 会递归带上 `lib/lib` 遗留副本；`dist/` 包含原生与 helper 资产。依赖含原生模块（`koffi`、`node-cpal`、`sherpa-onnx-node`、`pinyin-pro`），README 说明语音原生依赖缺席时核心路径仍可加载，但本轮未验证安装/缺失路径。
- `node devtools/verify-parity.mjs` 的实际输出摘要（2026-12-24）：`filesA=121 filesB=121 onlyA=[] onlyB=[] diff=["helper/assets/floating.css"] pkg versions 0.9.32-p7.13.1 dsh equal true hooks=[] baks=[]`。这意味着**当前不能宣称双树一致**；该文件差异在 `dist` vs `bundle-v2/dist`，不是 `index.js` 的源码差异。

## 10. 约束、风险与已验证的漂移

**硬约束（`AGENTS.md:14-52`，摘要）**
- 不恢复旧 UI：不得恢复浮窗/浮球/托盘/聊天/`assistant_ui` 或新增对外发送面；`client.js`/`dist/helper`/`dist/host`/`bundle-v2` 是融合兼容面，改前核契约。
- 凭据：不读/输出/复制/提交令牌、API key、私有数据；只走 `ctx.credentials`/`token_ref`；LAN token 不进日志/回显，`allow_write` 默认 false。
- helper 鉴权：保留 `helperAuthPolicy`，只给有效 helper token 匿名通行，其余仍要求登录；禁 `--remote-debugging-port`/9223 等钩子；改后跑 parity。
- 跨会话桥：仅第一层 root（`canUseBridgeTools`，无 `parentSession`）；保持来源会话+「代用户转达」标记、审计、限流 60s/3、≤8000 字；`session_send_confirm` 开启时须用户确认（`confirmed_by_user=true`）。AGENTS 还要求「cwd 缺失 fail-closed」，但现行代码/测试允许 cwd 缺失，见 §10 第 7 条（未静默择一）。
- fs guard：默认 true，只在参谋长区域拦写类工具；允许根=参谋长工作区+`$DSH_HOME/personal-core`+项目册路径+`dispatch.allow_cwd_roots`；不得放宽/绕规范化。`allow_exec` 默认 false，未明确开启不得放开执行类。watch 默认关、自动巡检只读。
- 设置/数据：`personal-core` 命名空间；内存 append-only、归档只搬不删；人设只补缺不覆盖；技能变更→pending，须人工 confirm；skill_run 仅 confirmed、node、realpath 目录内、5–120s、审计。
- 历史与写域：不改写旧 docs/证据（修订追加注记）；不删文件、不改工作区外文件；不 git commit/push/reset/clean（Lead 收口）；核心逻辑改动先补 selfcheck 负例/回归。
- 契约：保持 `name`/`inject`/`Config`/`apply` 导出与可选服务缺席可激活；`systemPrompt` 变量同步返回；工具独立注册不连坐；不破坏 DSH 0.3.0 兼容。

**当前漂移/缺口（可直接当下一轮入口）**
1. **双树 parity 红**：`helper/assets/floating.css` 在 `dist` 与 `bundle-v2/dist` 不同；`bundle-v2/index.js`、`bundle-v2/lib/assistant-scope.js` 也没同步当前工作树（P0-A 改动只在根树）。在修好并复跑 parity 前，不应把 `bundle-v2` 当可发布镜像。
2. **P0-A 根门禁只到工作树**：`canUseBridgeTools` 及 4 条新增测试未 commit，真机“派子会话尝试调用桥工具”未验证（docs/35:205）；`docs/33` §2.4–2.5 的旧推断与 HEAD 的行为可能误导。
3. **文档计数过时**：README 仍 13 工具/247 测试、宿主 0.2.2-rc.5+；实际 16 定义/15 默认、272 pass、DSH 范围以 package.json 为准。`index.js:5-6` 头注释也少算 1 个 `assistant_session_list`。`lib/memory.js:10` 注释默认 500 而常量 2000。`client.js:45` 兜底 default `session_send_confirm:true` 与 host schema false 不一致。
4. **聚焦提示词项目名缺陷**：`lib/persona.js:426` 用 `active.name`；ProjectStore 只有 `title`（`lib/projects.js:75-86`）。激活项目存在时该行会输出 `undefined`。建议补一条 `buildFocusBlock` 标题断言并修（本轮只调研，未改源码/测试）。
5. **历史重复源码**：`lib/lib/` 17 个受跟踪文件不被当前源码 import，却可能随 `package.json files:["lib/"]` 发布；`paths.js` 的 `state.json`/`chat-session.json` 路径 helper 也没有调用者。清理前先确认真实打包物是否带它们。
6. **生产性缺口（docs/33、docs/35 记录，未修）**：派发没有 wait / 幂等键 / dispatch ledger；收到完成通知≠验收通过（P0-B 只提“验收契约+结构化回执”）；记忆无周期整合/合并/过期确认；watch 无“结果回流项目/参谋长主会话”的通道，也没有活动时间字段的已完成验证。P1 候选：`assistant_wait`（宿主有 `activation.result`、`wait_agent`，但 chief preset 未挂 `dsh-tool-subagent-control`）、派发停滞检测等。
7. **规则冲突（跨会话 cwd）**：`AGENTS.md:48` 要求跨会话桥「cwd 校验（缺失 fail-closed）」；现行 `lib/tools/dialog.js:405-425` 的 `resolveTarget` 不校验 cwd，`selfcheck/dialog.test.mjs:348-353` 明确断言「目标会话缺少 cwd 也可投递（全局可见）」，代码注释（`dialog.js:6-9`）也写目标全局可见、不做白名单。本图按现行代码/测试描述，未修改任一侧；需 Lead 拍板补门还是改规则。
8. **环境未验证**：自检未覆盖 DSH 真机加载、设置页 UI、helper 401/路由、浏览器 E2E；本轮也没有改 profile、运行数据或任何仓库文件（除本 `docs/PROJECT_MAP.md`）。

## 11. 推荐阅读顺序与来源

1. 本图 → `AGENTS.md`（工作规则/红线）→ `package.json`（版本/宿主/导出/脚本）。
2. 运行装配：`cordis.patch.yml` → `index.js`（装配/门控/prompt）→ `lib/config-schema.js`。
3. 设计边界：`docs/00-design.md`；安全基线：`docs/32-p7.13.1-helper-auth-401.md`；最新后续：`docs/35-followup-audit.md`（背景 `docs/33/34`、`docs/27`）。
4. orb 融合：`docs/09-orb-fusion-plan.md`、`docs/32`、`dist/host/index.js:3341-3520, 41558-41695`、`dist/helper/lib/main.js`、`client.js`。
5. 子系统：`lib/projects.js` / `lib/memory.js` / `lib/tools/{dispatch,run,dialog}.js` / `lib/skills/*` / `lib/watch/*` / `lib/tools/lan.js`；对应测试在 `selfcheck/*.test.mjs`。

**本轮实测命令与结果（2026-12-24）**：`git status --short`（见 §2）；`npm.cmd run check` exit 0；`npm.cmd run selfcheck` 272 pass / 0 fail；`node devtools/verify-parity.mjs`（见 §9）；`git diff` 确认 P0-A 只存在工作树。**未使用 AOCI 索引**（空），本图是普通工程文档，不是 AOCI 认知收据。
