# 57 · Proma bot 的跨工作区调度：已有、缺口与最小建议

> 面向 Proma 开发者｜核对日期 2026-12-29｜只读源码与本机安装包，静态核对
>
> 只回答一个问题：**管理其它工作区/会话，Proma bot 已经做到哪一步？**

## 1. 一页看懂

**Proma 已经有“发现和指挥别的会话”的零件，但还没有“跨工作区调度”的闭环。** 本机 bot 的主会话能列出全部工作区的会话、读历史和上下文、跨工作区发消息、建会话、归档；它缺的不是工具数量，而是项目管理与治理层：**项目归哪个根会话、bot 以什么身份操作、异步任务完成后的回执记在哪里、谁验收、何时交棒。**

- **已有**：工作区/会话发现、历史与上下文读取、跨工作区发送、创建、归档；bot 内部已有任务、子 agent、Supervisor、例行计划。
- **部分**：`send_message` 有同步等回复（`wait=true`）和本地补丁的异步 `notify`，但 bot 主会话用不了 `notify`，异步没有持久任务状态；普通 agent 有归属校验，bot 主会话走“外部调用者”降级。
- **缺**：workspace → 根会话的权威绑定与路由守卫；bot 作为一等调用者的身份/授权/归属；任务化、可恢复的跨会话回执；独立验收；跨会话上下文水位与交棒。

**一句话**：session 工具是“会话 API 的代理”；参谋长式调度是“项目账本 + 任务回执 + 验收”。Proma 需要补的是后者，不是重写一套前端。

## 2. 版本与证据口径

| 对象 | 版本/位置 | 本次用它证明什么 |
|---|---|---|
| 本机安装包 | `D:\Proma-release\resources\app\package.json`：`@proma/electron` **0.25.62**；目录下四个 `Proma-*.exe` 文件版本同为 0.25.62 | 本机 bot 实际分发的能力 |
| 本机主进程 | `resources/app/dist/main.cjs`；bot 工具注入处为 `__proma_getPiSessionTools__` 调用；勾子来自同目录 `proma-dev-patches.cjs` | 只有 `purpose="main"` 的 bot 会话拿到会话工具 |
| 本机本地补丁 | `resources/app/dist/proma-dev-patches.cjs`（与安装包一起分发） | `mcp__session__*` / `mcp__remote-session__*` 实现、归属校验 R1–R7、白名单与预算 |
| 开源 upstream | `D:\Codes\Proma-upstream`，HEAD `be37fc23`（2026-12-16），`apps/electron` **0.19.59**；新增 `agent-session-command-tools.ts` | 开源 HEAD 的会话指挥工具设计；与安装版不是同一条构建线 |
| Proma-Easy fork | `D:\Codes\Proma-Easy-src` HEAD `1f88d166`，`apps/electron` 0.17.142 | 没有 `agent-session-command-tools.ts`；不作为最新实现证据 |

> 证据口径：路径 + 符号名，不写压缩包行号。安装包 `main.cjs` 是打包产物；本地补丁文件头自称 “Proma Dev Patches — Agent Session Management MCP Tools”。**不能把本机补丁能力当成开源 upstream 0.19.59 的原生能力**，反之亦然。

## 3. 现有能力盘点

### 3.1 bot 自身（本机 0.25.62）

| 能力 | 一条经核实事实 | 代码证据（文件 · 符号） |
|---|---|---|
| 触发/回合 | 用户聊天入口是 `startChat/runBotChat`；`registerBotIpc` 装配 bot store、任务存储、通知、routine 和 mainBotService；main service 用 `createTurnQueue` 串行回合 | `main.cjs` · `startChat` / `runBotChat` / `registerBotIpc` / `createMainBotService` / `createTurnQueue` |
| 角色 | 存在 `main`、`organizer`、`subagent`、`supervisor` 四种 purpose；session 工具只注入 `purpose="main"` | `main.cjs` · `purpose` 取值与 `__proma_getPiSessionTools__` 注入条件 |
| 任务与派工 | `TASK_STATUSES = queued,running,waiting,done,failed,stopped,interrupted`；任务/角色工具含 `start_task / send_to_task / spawn_subagent / finish_task`；任务模型有 `acceptance` | `main.cjs` · `TASK_STATUSES` / `TASK_TOOLS` / `spawn_subagent` / `finish_task` / `acceptance` |
| 监督与回执 | Organizer、Subagent、Supervisor 是不同角色；`taskReportMarker` 给报告写幂等标记；有 `deliverReport` | `main.cjs` · `organizerSystemPrompt` / `supervisorWake` / `taskReportMarker` / `deliverReport` |
| 定时/自动化 | `registerRoutineIpc` 与 `RoutineEngine` 存在；例行计划生成任务并回到 bot 回合 | `main.cjs` · `registerRoutineIpc` / `RoutineEngine` |

### 3.2 跨会话工具：本机补丁 vs 开源 HEAD

**本机 bot main 拿到哪些工具**：`proma-dev-patches.cjs · BOT_SESSION_TOOLS_ALLOW` 白名单包含 `list_channels`、`list_workspaces`、`list_sessions`、`get_session_info`、`get_session_context`、`list_messages`、`create_session`、`send_message`、`archive_session`、`discover_instances` 及对应 `remote_*`；**不包含** `fork_session`、`get_my_session_id`。`__proma_getPiSessionTools__` 还包了按操作计数的预算，并写 `bot-session-tools.jsonl` 审计（只记元数据）。

| 能力 | 本机安装版（bot main） | 开源 upstream HEAD | 证据 |
|---|---|---|---|
| 列工作区/列会话/读历史/读上下文 | 可用；`list_sessions` 省略 `workspace_id` 列全部工作区，读类工具不要求归属 | 同名读类工具；`list_sessions` 同样可跨工作区，读类不做 ownership 校验 | `proma-dev-patches.cjs` · `buildSessionTable` / `list_sessions` / `list_messages` / `get_session_context`；`agent-session-command-tools.ts` · `listSessionsPayload` / `listMessagesPayload` |
| `send_message` | bot main 可用；默认 `wait=true` 等目标结束，读最后一条 assistant 文本作 `reply`；目标忙返回 `status:"busy"`；`notify` 需要 `sourceSessionId`，bot main 没有，直接报错 | 默认 `wait=true` 返回 `completed + reply`；`wait=false` 立即返回 `started`；**没有 notify**；归属规则允许自己/祖先/后代/直接上下级，同父兄弟仅可 send | `proma-dev-patches.cjs` · `send_message` / `assertOwnership`；`agent-session-command-tools.ts` · `sendMessagePayload` / `evaluateSessionOwnership` |
| `create_session` | 普通 agent 调用者被锁在自己的 workspace（跨区返回 `E_WORKSPACE_FORBIDDEN`）；**bot main 没有 `sourceSessionId`，跳过此锁**，可指定其它合法 workspace；新会话不写 `parentSessionId`，写 `triggeredBy:"user"` | 只校验 workspace 存在；没有“必须留在调用者 workspace”的锁；新会话写 `parentSessionId=ctx.sessionId` 与 `delegationDepth` | `proma-dev-patches.cjs` · `create_session`；`agent-session-command-tools.ts` · `createSessionPayload` |
| `archive_session` | bot caller 允许归档/取消归档（`W2-bot-archive`，审计）；归档只改元数据 | 需要 ownership；归档只改元数据 | `proma-dev-patches.cjs` · `assertOwnership` R6 / W2、`archive_session`；`agent-session-command-tools.ts` · `archiveSessionPayload` |
| `fork_session` | bot 不可见（白名单排除）；普通 agent 需要 ownership 且跨 workspace 被拦 | 可用，需要 ownership；会挂血缘 | `proma-dev-patches.cjs` · `BOT_SESSION_TOOLS_ALLOW` / `fork_session`；`agent-session-command-tools.ts` · `forkSessionPayload` |
| 其他 Proma 实例 | `discover_instances` 发现本机 19876–19895 端口的实例；带 `remote_*` 工具（列表/读取/建/发/归档）；bot 同样可用 | 本次未在 upstream HEAD 找到对应工具 | `proma-dev-patches.cjs` · `discover_instances` / `buildRemoteSessionTable`；`agent-session-command-tools.ts` 工具表 |
| 注入范围 | 仅 `purpose="main"` 且未设 `PROMA_BOT_SESSION_TOOLS=0`；bot-installed 工具是“外部调用者”语义（不传 `ctx.sessionId`） | Pi runtime；`triggeredBy !== 'delegation'` 才注入；普通会话走 `ctx.sessionId` 归属校验 | `main.cjs` · `__proma_getPiSessionTools__`；`pi-builtin-tools.ts` · `buildPiSessionCommandTools` 挂载处 |

## 4. 跨工作区调度差距表

> 判定针对“bot 管理其它工作区/会话”；P0 = 不解决就不能可信地跨工作区调度；P1 = 日常工作流需要；P2 = 质量与治理。

| 参谋长式能力 | Proma 当前（代码事实） | 判定 | 优先级 |
|---|---|---|---|
| 项目册 + 根会话绑定 + 路由守卫 | 有 workspace 和 `session.workspaceId`；但**没有** workspace → 根会话绑定，也没有“项目工作必须派给根会话”的可执行守卫。建哪个会话、发给谁由调用方/model 每次决定 | 部分 | **P0** |
| 列会话 / 读历史 / 读上下文 | `list_workspaces`、`list_sessions`（可跨工作区）、`get_session_info`、`get_session_context`、`list_messages`；读类没有归属限制 | 已有 | — |
| 向已有会话发消息 | `send_message` 有同步 `wait` + `reply`；busy 返回 busy；上游有 ownership，本机 bot main 走 R6 external send；无持久任务对象 | 部分 | P1 |
| 跨工作区新建 / 归档 | 本机 bot main **能做**（跳过 workspace 锁、W2 允许 archive）；但创建后不写父会话，归档也只是裸元数据变更。普通 agent 被锁在原 workspace | 部分 | P1 |
| bot 调用身份 / 授权 / 归属 | 工具注入时**故意不传** `ctx.sessionId`，走 R6 外部降级；`send` 允许任意目标、`create` 不留血缘、`notify` 不可用。白名单/预算/审计存在，但无法按来源会话归因 | 部分 | **P0** |
| 异步回执 / 任务状态机 | `wait=true` 是调用返回里的 `reply`；`wait=false` 立即返回 `started`，之后的错误/结果不再自动回来；`notify` 只对带 `sourceSessionId` 的非外部调用有效。没有 `task_id`、状态查询、幂等、重试、超时、完成唤醒 | 部分 | **P0** |
| 派活 / 子会话 / 后台任务 | bot 内部已有 Organizer/Subagent/Supervisor、任务状态和 outbox；但 session 工具是另一条直接 `runAgentHeadless` 通路，静态看不到跨会话调用纳入 bot 任务账本；上游 delegation 子会话不注入 session 工具 | 部分 | P1 |
| 独立验收 / 红队 | 任务有 `acceptance` 字段，Organizer 负责 finish；Supervisor 根据 prompt 是执行者卡住时的监督/唤醒角色。未见独立验收角色或“缺证据不能完成”的硬门槛 | 部分 | P2 |
| 上下文水位 / 交棒 | `get_session_context` 能读 usage/usage_pct；运行时有 `autoCompaction`；但未见 50/65% 分级注入、跨会话交棒协议或预算驱动的派工限制 | 部分 | P2 |

## 5. 关键缺口

### 5.1 身份与归属：bot 能跨区做，但被当作“外部调用者”

- `main.cjs` 的注入调用是 `__proma_getPiSessionTools__(sdk, { assertActive, budgetKey })`，没有 `sessionId`；补丁注释明确写“调用方身份故意留空（ctx.sessionId 不传）→ assertOwnership 走 R6 外部降级”。
- 于是：R6 允许 `send`；`archive` 因 `callerKind="bot"` 走 W2 放行；`create_session` 里“普通 agent 必须留在自己 workspace”的锁被 `if (sourceSessionId)` 跳过；新建会话写 `triggeredBy:"user"`、不写 `parentSessionId`。
- 这不是匿名漏洞本身（外部形态是有意设计，且有白名单、预算、审计、prompt 约束），但它意味着**权限上像管理员，归属上像路人**：后续无法回答“这个跨区会话是谁、为哪个任务建的”，也不能用父子关系继续授权。

### 5.2 回执：同步返回值不等于可恢复的任务

- 上游 `sendMessagePayload`：`wait=false` 立刻返回 `started`，异步错误只交给 `onError`，没有后续通知；`wait=true` 阻塞到结束，返回 `completed + reply` 或 `error`。
- 本机 `send_message`：默认 `wait=true`，结束时取最后一条 assistant 文本；目标正忙直接 `status:"busy"`；`wait=false` 只有带 `sourceSessionId` 且显式 `notify:true` 才会在完成/出错时 `runAgentHeadless` 给 source 发系统通知——bot main 不满足条件。
- bot 自己已有 `TASK_STATUSES`、`taskReportMarker`、`deliverReport`、outbox 等任务回执机制；但跨会话 `send_message` 返回的是 `status`/`reply`，不是任务对象。**结果是：发出去以后，状态在调用返回里；bot 重启、窗口关闭或异步失败，调度方没有可查询、可恢复、可重试的账本。**

### 5.3 路由：没有“项目归哪个根会话”

- Proma 已有 workspace 和会话的 `workspaceId`，`list_workspaces/list_sessions` 也足以让 bot 发现跨区会话；但代码里没有 `root_session_id` 一类的权威绑定，也没有在 `create_session` / `send_message` 前先校验“这是哪个项目、该找哪个根会话”的路由守卫。
- 本机补丁的 prompt 指引说“先找现成会话；只给用户点名的会话发消息；IM/例行回合不要主动用”，这是**提示词边界**，不是可执行路由策略。

### 5.4 收尾：验收和上下文仍靠角色习惯

- Organizer 有 `acceptance` 和 `finish_task`；Supervisor 的 prompt 定位是“执行者可能卡住了”的监督者，不是独立验收人。
- `get_session_context` 能给出 `usage_pct`，运行时有 autoCompaction；未见按水位主动提醒交棒，也未见跨会话派工时按目标上下文余量决策。

## 6. 最小落地建议（4 条）

### 建议 1｜workspace 加一个“根会话”字段，路由变成可执行规则

- **数据**：workspace 元数据（或单独的绑定表）增加 `root_session_id`、`root_session_epoch`（根会话变更时递增）；不改 `agentSession` 主结构。
- **接口**：`list_workspaces` 返回 `root_session_id`；新增 `resolve_workspace_route(workspace_id)`（返回根会话、是否已绑定、兜底策略）。bot 派发入口先解析项目，再调用 `create_session` / `send_message`。
- **行为**：目标属于已登记 workspace 且调用者不是该根会话时，把项目工作派给 `root_session_id`，或返回明确错误（如 `E_ROUTE`）并附根会话 id；**禁止 model 每次自行挑一个会话**。
- **借鉴**：我们的 `projects.json`（`root_sessions` / `active_root_session_id`）和 `lib/tools/dispatch.js` 的 `assertChiefProjectRoute`。

### 建议 2｜让 bot 成为有名字、可授权的调用主体

- **数据**：定义 `principal = { kind: "bot", owner_id, bot_id, session_id? }`；bot 创建的会话写 `origin`（bot/owner/task）和/或 `parentSessionId`，不要一律记 `triggeredBy:"user"`。
- **接口**：给 `__proma_getPiSessionTools__` 传这个 principal；`assertOwnership` 增加 bot 分支（不再复用 R6 external）。读可以开放；`send` 限根会话/已授权工作区；`create`/`archive` 需要显式权限模式或用户确认。
- **行为**：保留现有预算与审计，但记录 principal、目标 workspace、task_id；高影响操作先给 dry-run/确认，不允许“匿名但万能”。
- **借鉴**：我们的来源标记 + 审计 + 同目标 60 秒 3 条限速 + `dry_run`/`session_send_confirm`；授权按用途而不是按“外部客户端”一刀切。

### 建议 3｜把跨会话异步派活做成任务，而不是一次工具返回

- **数据**：在现有 bot 任务账本中增加（或新建轻量 `session_runs`）：`task_id`、`origin_session_id`、`target_session_id`、`target_workspace_id`、`idempotency_key`、`status`、`attempts`、`deadline`、`result_ref`；复用 `TASK_STATUSES` 的语义。
- **接口**：保留 `send_message` 做低延迟同步；另加 `dispatch_session_task`（或 `send_message` 的 `task` 模式），立刻返回 `task_id`，提供 `get_task`；完成/失败/超时各产生一条回执事件。
- **行为**：目标消息写入幂等 marker；busy 时排队或返回 `E_BUSY` + 重试时间；超时可取消/重派；终态只回执一次，bot 重启后能从任务账本恢复。
- **借鉴**：我们 `assistant_session_send` 的回合结束自动回执（压缩一行、去重、显式回报清除、失败下回合重试），以及 `taskReportMarker` 这种“回执带任务/报告 id”的幂等做法。

### 建议 4｜补上验收与上下文刹车，否则前三条只会更快失守

- **数据**：任务/回执带 `acceptance`、`result_ref`（工件路径、命令输出或测试结果）；跨会话任务的上下文读数来自 `get_session_context`。
- **接口**：`finish_task`/回执完成前检查证据字段，没有则拒绝完成；可选一个 verifier 角色或独立复核工具，至少对跨工作区任务强制一次独立检查。
- **行为**：usage_pct 达阈值向会话注入提醒（例如 50% 提醒、65% 强制交棒）；超过预算停止新派工，先汇总/交棒。Supervisor 继续负责卡住恢复，不替代验收。
- **借鉴**：我们的六件套任务书、独立红队复审与基准证据；以及 `tokenMeter` 50/65% 自动护栏与 `session_handoff`。

## 7. 证据索引与边界

**主要证据（全部只读核对）**

- `D:\Proma-release\resources\app\package.json` — `@proma/electron` 0.25.62
- `D:\Proma-release\resources\app\dist\main.cjs` — `startChat`、`runBotChat`、`registerBotIpc`、`createMainBotService`、`createTurnQueue`、`createTaskStore`、`createTaskRuntime`、`TASK_STATUSES`、`TASK_TOOLS`、`purpose="main"/"organizer"/"subagent"/"supervisor"`、`organizerSystemPrompt`、`supervisorWake`、`taskReportMarker`、`deliverReport`、`registerRoutineIpc`、`RoutineEngine`、`__proma_getPiSessionTools__`
- `D:\Proma-release\resources\app\dist\proma-dev-patches.cjs` — `buildSessionTable`、`createToolHandlers`、`assertOwnership`（R1–R7、R6 external、W2 bot archive）、`create_session`、`fork_session`、`send_message`、`archive_session`、`buildRemoteSessionTable`、`BOT_SESSION_TOOLS_ALLOW`、`BOT_SESSION_BUDGET_KIND`、`checkBotSessionBudget`、`__proma_getPiSessionTools__`、`__proma_botSessionGuidance__`
- `D:\Codes\Proma-upstream\apps\electron\src\main\lib\agent-session-command-tools.ts` — `evaluateSessionOwnership`、`listSessionsPayload`、`createSessionPayload`、`forkSessionPayload`、`sendMessagePayload`、`archiveSessionPayload`、`buildPiSessionCommandTools`
- `D:\Codes\Proma-upstream\apps\electron\src\main\lib\adapters\pi-builtin-tools.ts` — `buildPiSessionCommandTools` 注入条件（`triggeredBy !== 'delegation'`）
- `D:\Codes\Proma-upstream\apps\electron\src\main\lib\agent-session-command-tools.test.ts` — 该功能的测试文件（随 `be37fc23` 新增）

**边界**

- 本次是**静态代码核对**；没有启动 Proma、没有调用真实会话，也没有验证运行时 UI/权限弹窗。
- “未见/没有”是对上述已读文件的判断，不等同于整个仓库绝对不存在；本机补丁不在开源 upstream 0.19.59 中，升级或重新打包后行为可能变化。
- 本页只讲机制，不含凭据、个人资料、真实会话内容或内部额度/渠道细节。
