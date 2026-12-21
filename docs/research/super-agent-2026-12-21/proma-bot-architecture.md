# Proma Bot / Super Agent 架构解析（第一轮）

> 时间：2026-12-21　范围：本地可读源码 + 文章《Proma Bot，关于 Bot/Super Agent 的架构设计》
> 证据分级：**[代码]** = 本机源码可复核；**[文章]** = 仅作者文章描述；**[推断]** = 基于两者的合并判断，非事实
> 纪律：没找到就写没找到；未检出的 git ref 不当作已读。

---

## 0. 结论摘要

1. **Bot/Super Agent 的实现代码：本地未找到。** `Proma-upstream`（分支 `feat/session-command-tools` @ `be37fc23`，2026-12-16）与 `Proma-Easy`（分支 `win-port` @ `981be891`，2026-11-07）都早于 Bot 发布（文章 2026-12-20 15:53），全仓检索无 `Organizer` / Bot 语义的 `Researcher` / `Super Agent` / Bot 模式代码；`Bot` 命中全部是飞书/钉钉/Slack IM bot。
2. **能核实的是底座**：协作子会话委派（`delegate_agent*` 等 11 个工具）、跨会话指挥（`mcp__session__*` 11 个工具，最新提交）、定时任务（Automation，新建/复用子会话 + 通知）、记忆刷新提示（3 天节奏、用户邀请制）、以及一份 2026-05 的 Proactive 设计稿（未落地）。
3. **对 DSH 最有价值的不是「Bot 这个词」，而是 4 个机制**：任务关系判断与任务台账、独立验收（Organizer）、子 Agent 类型化（Researcher/Worker）、委派的可收敛与边界（wait 屏障 / 归属校验 / 幂等）。其余见 §7。
4. **时间线**：upstream 最新提交 2026-12-16（会话指挥工具）→ 文章 2026-12-20 发布 Bot → 本地无后续代码。Bot 若要在开源仓出现，需等 12-20 之后的提交；本机 refs 里也没有。

---

## 1. 核实过的代码版本与来源

### 1.1 代码版本表

| 对象 | 分支 / HEAD | 时间 | 版本 | 证据 |
|---|---|---|---|---|
| `D:\Codes\Proma-upstream` | `feat/session-command-tools` @ `be37fc23a38aa1a10deb5ae288bdaf11acf731e7` | 2026-12-16（提交 amend，epoch 1797396337，见 `.git/logs/HEAD:26`） | `0.19.59` | `.git/HEAD:1`；`.git/refs/heads/feat/session-command-tools:1`；`.git/logs/HEAD:25-26`；`D:\Codes\Proma-upstream\apps\electron\package.json:3` |
| `D:\Codes\Proma-Easy` | `win-port` @ `981be891f387c3d591d717f63f0f60bd2347731f` | 2026-11-07（epoch 1793990177） | `0.17.139` | `.git/HEAD:1`；`.git/logs/HEAD:8`；`D:\Codes\Proma-Easy\apps\electron\package.json:3` |
| 商业版安装目录 | — | — | — | 未找到（见 §1.3） |

补充指针（**未检出，未读取内容**）：

- upstream 本地 `main` = `79327978`（`.git/packed-refs:2`）；`origin/main` = `d04598e`（`:29`）；`upstream/main` = `86d9dfb`（`:221`）；`v0.19.62` = `4e96c5e`（`:307`）。工作树是 `feat/session-command-tools`，所以这些更新 ref 的代码内容本轮**没有读到**。
- 分支名列表中没有任何 bot/super-agent 命名；与「主动/协作/通知/子会话」相关的有：`feat/proactive-collaboration-trigger`、`agent-scheduled-task-prompt`（`:36`）、`feat-automation-collab-create`（`:123`）、`fix-delegation-completion-notify`（`:206`）、`move-agent-child-sessions`（`:74`）、`docs/session-management-tools`（`:16`）。**只登记，不据此推断实现**。
- Proma-Easy：`origin/main` = `33d4b0d`（`.git/packed-refs:3`）；本地 `win-port` 比它晚。该 fork 的定制主要在 nanju（如 `nanju-router-gate.ts`、`nanju-delegate-guard.ts`），不是 Bot。

### 1.2 核查方法与原始结果

| 检索 | 范围 | 结果 |
|---|---|---|
| `Organizer\|organizer`、`Researcher\|researcher`、`Super Agent\|SuperAgent\|Bot 模式` | `Proma-upstream`（`*.md/*.ts/*.tsx/*.json`） | **0 命中** |
| `Organizer\|Researcher` | `Proma-upstream/apps/electron/src`（`*.ts`） | **0 命中** |
| `buildBuiltinAgents\|subagent_type` | `Proma-upstream`（`*.ts`） | **0 命中**（检索不到 SDK 内置 SubAgent 的定义入口） |
| `*bot*` 文件名 | `Proma-upstream/apps/electron/src/**` | 仅 `main/lib/dingtalk-bot-identity.ts`（钉钉身份，IM 用） |
| `Bot` 文本 | `Proma-upstream/apps/electron/src/**/*.ts` | 1029 处，集中在 `preload/index.ts:1117`（飞书多 Bot API）、`main/ipc.ts:4932-5306`（飞书/钉钉/Slack bot 配置与启停）等 |
| `proactive` | `Proma-upstream/apps/electron/src/**/*.ts` | 1 处无关命中（`chat-tools/agent-recommend-tool.ts:77`），Proactive 设计稿未落地 |
| Bot 语义 | `Proma-Easy/apps/electron/src/**` | 同类结论：`*bot*` 文件仅钉钉；`Researcher` 只出现在 docs/默认 skills（SDK 时代的 code-reviewer/explorer/researcher），见 §3.8 |

> 说明：以上为 `grep`/`glob` 工具在 2026-12-21 的实际返回；未使用 shell（本会话无 bash/terminal 权限），git 信息从 `.git/` 元数据文件读取。

### 1.3 「未找到」的排查清单

1. **开源仓**：`D:\Codes\Proma-upstream` 工作树与 refs（上表）；`D:\Codes\Proma-Easy` 工作树。
2. **其他本地仓**：`D:\Codes\RSI\docs\env-evo\inventory.md` 的 30 个 `D:\Codes` 目录用途表（`:44-78`）中没有 Bot 仓；`multi-agent-collab-platform`、`nanju-dsh`、`dsh-tree-harness` 为 DSH 侧或 nanju 项目，不是 Bot。**未做 `D:\Codes` 全量目录遍历**（glob 超时 30s），只按清单与已知名排查。
3. **商业版安装目录**（均不存在）：`C:\Users\sir_c\AppData\Local\Programs\Proma`、`…\AppData\Roaming\Proma`、`C:\Program Files\Proma`、`C:\Program Files\PromaBot`、`C:\Users\sir_c\AppData\Local\Programs\PromaBot`、`D:\Program Files\Proma`、`D:\Apps`。
4. **数据目录**：`C:\Users\sir_c\.proma` 存在（10,822 个文件：`agent-workspaces/`、`default-skills/`、`attachments/`、`conversations/*.jsonl` 等），**只有数据，没有应用代码/`app.asar`**；说明本机用过 Proma，但不能提供 Bot 实现。
5. **文章提到的「接下来」**：记忆整合适配 Bot、手机端、RSI 扩展——文章自述为未来 1–2 周或更远（`wx_proma_bot.txt:26`、`:28`），无代码可查。

**结论**：Bot 的代码级实现（模块划分、prompt、调度算法）本轮**不可得**；本报告 §3–§5 的代码事实全部是「Bot 之前」的底座。

---

## 2. Bot 在文章里是什么（[文章]，无代码验证）

### 2.1 一句话

持续在线的 Bot 作为唯一交互入口；用户不等任务完成就继续发；Bot 判断任务关系，决定「在独立上下文派 Subagent」还是「追加到已开始的任务」；完成后由 Organizer 验收并交付；定时任务结果回流同一个 Bot（`wx_proma_bot.txt:20-24`）。

### 2.2 主流程（文章原意 + 行号）

```
用户（持续发消息）
  │
  ▼
Bot（常驻入口） ── 判断任务关系 ──► 新任务：独立上下文派生 Subagent（并行/串行）
  │                                        │
  │                                        ▼
  │                                  Subagent（Researcher 定 Goal / Worker 干活）
  │                                        │
  │◄──────────── 结果 ─────────────────────┘
  │
  ▼
Organizer（验收）─► 交付物给用户
  │
  └─ 定时任务（由 Bot 创建）：到点执行 → 结果回流同一个 Bot（支持基于过往定时任务做信息迭代）
```

依据：`wx_proma_bot.txt:20`（判断任务关系、新任务/追加）、`:21`（Organizer 验收交付）、`:22`（定时任务创建 + 结果回流 + 信息迭代）、`:23`（Bot 与组织者共同决定派生多少 Subagent）、`:24`（「三层架构」）。

### 2.3 文章给出的角色边界

| 角色 | 职责（文章口径） | 证据 |
|---|---|---|
| Bot | 唯一常驻入口；判断新消息与已开始任务的关系；决定新建任务还是追加；组织 Agent 运行方案；与 Organizer 一起决定派生数量 | `:20`、`:23` |
| Organizer | 任务完成后验收；把最终交付物交付用户 | `:21` |
| Subagent — Researcher | 把不完整的用户对话 + 现有上下文补成更好的目标（Goal） | `:27` |
| Subagent — Worker | 「正常的 Worker 类型」，执行具体工作 | `:27` |

文章说明这套 Bot 的灵感来自 Grok Bot，并称可继续丰富 Worker 类型、测试 Organizer 的调度能力（`:27`）；作者明确把「更复杂的记忆、Skills，甚至只针对用户自己场景的 RSI」列为可扩展方向（`:28`）。

### 2.4 文章明确「尚在计划」的部分

- Bot 形态的记忆整合与整理（预计 1–2 周，`:26`）——因此即便拿到商业版代码，也可能**还没有** Bot 记忆模块。
- Agent 模式识别 Bot 场景、一键切换 Bot 模式（`:26`）。
- 手机端远程操作电脑端 Bot（`:26`）。
- RSI 扩展、用户本地小模型（`:28`）。

### 2.5 文章没有给的（不能编）

- Bot/Organizer 的 prompt、模型选择、状态机、存储结构；
- 任务关系判断是规则还是 LLM；
- Subagent 的隔离实现（进程/会话/上下文）；
- 定时任务「回流同一 Bot」的数据结构（是消息、摘要还是卡片）；
- 验收标准与失败重试策略。

---

## 3. 本地可核实的代码底座（[代码]）

### 3.0 模块地图（`D:\Codes\Proma-upstream\apps\electron\src\main\` 为主）

| 模块 | 关键文件（绝对路径:行号） | 作用 |
|---|---|---|
| 会话主链路 | `D:\Codes\Proma-upstream\apps\electron\src\main\ipc.ts:3534-3552`；`…\lib\agent-service.ts:269-297`；`…\lib\agent-orchestrator.ts:1-15` | IPC 收到消息 → `runAgent` → orchestrator 执行一次会话 run |
| Headless 运行 | `…\lib\agent-service.ts:392-424` | automation / delegation / 外部 Bridge 统一走 headless，`triggeredBy` 区分来源 |
| 会话元数据 | `…\lib\agent-session-manager.ts:613` | 会话带 `parentSessionId/rootSessionId/sourceDelegationId/delegationRole/delegationStatus/delegationDepth/delegationGoal/sourceAutomationId` 等血缘与来源字段 |
| 协作子会话（委派） | `…\lib\agent-collaboration-tools.ts:1-6,58-76,843-1123`；`…\lib\agent-collaboration-utils.ts:20-24,33-56,107-135`；`D:\Codes\Proma-upstream\packages\shared\src\types\agent.ts:831` | `mcp__collaboration__*` 11 个工具：委派/批量/等待/列举/结果/停止/答问/续聊/列模型 |
| 跨会话指挥 | `…\lib\agent-session-command-tools.ts:1-19,40,109-115,540-675` | `mcp__session__*` 11 个工具：列渠道/工作区/会话、读详情与消息、新建/分叉/发消息/归档；归属校验 + 深度上限 |
| 定时任务 | `…\lib\automation-manager.ts:1-8`；`…\lib\automation-scheduler.ts:1-15,116,170-173,192-194,215-226`；`…\lib\adapters\pi-builtin-tools.ts:337-567,1580-1582` | 持久化任务定义；30s tick；新建/复用子会话；`mcp__automation__*` 工具让 Agent 自建/改/跑 |
| 定时任务通知 | `…\lib\automation-notification-service.ts:19-44`；`…\lib\automation-notification-format.ts:19-64` | 跑完发飞书卡片（按 success/error/always 过滤） |
| IM Bot 桥（同名不同物） | `…\apps\electron\src\preload\index.ts:1117-1120`；`…\main\ipc.ts:4932-5306`；`…\lib\feishu-bridge.ts:1728-1786`；`…\lib\slack-bridge.ts:312` | 飞书/钉钉/Slack 多 Bot 配置与消息桥：IM 消息 → `runAgentHeadless` → 会话；**不是 Bot/Super Agent** |
| 记忆 | `…\lib\agent-memory-refresh-service.ts:8-10,19-33`；`…\lib\agent-orchestrator.ts:1530-1552` | 工作区记忆刷新机会（3 天节奏，用户邀请，不自动扫描）；memory guidance 注入 |
| 提示词 | `…\lib\agent-prompt-builder.ts:98-100` | 告诉 Agent「持续/延迟的无人值守工作先读 automation Skill；纯提醒不建 Automation」 |
| 被否决的 Proactive 设计 | `D:\Codes\Proma-upstream\docs\proactive-scheduler-monitor-design.md:7-19,43-49,51-88,91-140` | 2026-05 的主动协作设计（Schedule/Monitor/Routine/TaskRun/Approval/Recommendation）；§2.3 把「云端 always-on agent」列为一期非目标；未落地 |

### 3.1 会话主链路

- IPC 入口：`AGENT_IPC_CHANNELS.SEND_MESSAGE` → 读会话 meta、启动飞书镜像流、剥离 `runGeneration` → `runAgent(publicInput, event.sender)`（`ipc.ts:3534-3552`）。
- 执行：`runAgent` 里有一个值得 Bot 借鉴的细节——**用户手动发消息会把「自动任务会话」标记为已毕业**（`automationGraduated`），此后调度器不再注入新运行（`agent-service.ts:281-295`）。这是「Bot 的定时任务」与「用户接管」的边界处理。
- 统一编排：`orchestrator.sendMessage`（`agent-service.ts:297`；类头说明见 `agent-orchestrator.ts:1-15`）。
- Headless 来源判定：`callbacks.source === 'delegation'` → `triggeredBy='delegation'`，否则 `'external'`；不允许伪造运行身份（`agent-service.ts:409-419`）。

### 3.2 协作子会话（delegation）= 最接近「Subagent」的实现

- 工具面（`mcp__collaboration__*`，`agent-collaboration-tools.ts:843-1123`）：
  `list_available_agent_models`（:843）、`delegate_agent`（:852）、`delegate_agents`（:885，最多 50 项，:890）、`wait_for_delegations`（:947）、`list_delegations`（:990）、`get_delegation_results`（:1010）、`set_delegation_thinking_level`（:1024）、`stop_delegation`（:1045）、`stop_delegations`（:1057）、`answer_delegation_question`（:1071）、`continue_delegation`（:1123）。
- 角色类型：`AgentDelegationRole = 'explore' | 'research' | 'implement' | 'review' | 'custom'`（`packages\shared\src\types\agent.ts:831`）；`delegate_agent` 的 `role` 参数直接进 prompt 的「子任务角色」段（`agent-collaboration-utils.ts:107-135` 的 `buildDelegationPrompt`，:124-126）。**「Researcher/Worker」在底座里的前身就是 `research` / `implement` 这两个 role。**
- 配置的硬边界：
  - 每父会话最多 50 个并发委派（`agent-collaboration-utils.ts:20`）；
  - 默认等待 1 小时、显式上限 2 小时（`:22-24`）；
  - 委派子会话权限固定 `bypassPermissions`（`:72-78`，注释说明 Pi 子会话目前固定直接执行）；
  - 幂等缓存：`toolCallId + parentSessionId`，最多 512 条（`:26-56`），防 Pi provider 重放导致重复建会话。
- 子 Agent 约束写在 prompt 里（`buildDelegationPrompt`，`agent-collaboration-utils.ts:115-134`）：「只处理下面的子任务」「不要创建新的协作子会话」「信息不足列出缺口，不要编造」——**递归扩张只在提示词层约束 + 运行时最大深度/并发**；真正的硬约束见 §3.3 的深度上限。
- 收敛设计：`delegate_agent` 的返回 note 明确要求「若本轮回复/决策/交付依赖它，必须在回复前调用 wait_for_delegations」（`agent-collaboration-tools.ts:880`）；wait 支持 `mode=all|any`、`minCompleted`、`timeoutSeconds`（:949-955）。
- 阻塞事件上浮：子会话的 `ask_user_request` / `permission` 事件通过 EventBus 进入父会话的 blocked 机制（`agent-collaboration-tools.ts:89-140` 及其后），父会话可 `answer_delegation_question`（:1071）。
- 恢复语义：重启后磁盘里残留 `running` 的委派按 `interrupted` 处理（`agent-collaboration-utils.ts:86-92`）。

### 3.3 跨会话指挥（`mcp__session__*`，最新提交 = 2026-12-16）

`agent-session-command-tools.ts` 头注释把定位说得很清楚（`:1-19`）：

- 与 collaboration 互补：collaboration 负责「新建一次性子会话并等结果」，本组负责对已有会话做发现/读取/续写/归档（`:8-9`）。
- 安全边界（`:11-18`）：
  - 写操作（send_message / fork_session / archive_session）校验 caller ownership：只允许自己、祖先/后代（沿 `parentSessionId` 链）、自己直接创建的下级会话，以及同父兄弟的 send；
  - 委派子会话（`triggeredBy==='delegation'`）**不注入本工具组**，防递归扩张；
  - `create_session` 把新会话挂在调用方名下（`parentSessionId` + `delegationDepth`），因此调用方可以继续指挥它；
  - 所有工具返回 JSON 文本，失败 `{ok:false,error:{code,msg}}`，不抛异常。
- 深度上限：`MAX_SESSION_COMMAND_DEPTH = 10`（`:40`）。
- 工具：`get_my_session_id`（:540）、`list_channels`（:549）、`list_workspaces`（:558）、`list_sessions`（:567）、`get_session_info`（:580）、`get_session_context`（:592）、`list_messages`（:604）、`create_session`（:618）、`fork_session`（:637）、`send_message`（:658，默认 `wait=true`）、`archive_session`（:675）。
- `create_session` 描述写明「会成为你的下级会话：parentSessionId=你」（:620）；`send_message` 默认等待其完成并返回 reply（:660）。

### 3.4 定时任务（Automation）

- 数据与调度分离：`automation-manager.ts` 只做数据（索引 `~/.proma/automations.json`，`automation-manager.ts:2-8`）；调度在 `automation-scheduler.ts`。
- 调度设计（`automation-scheduler.ts:1-15`）：
  - 「下次触发时间戳 + 30s tick 轮询」抗休眠漂移（`:39-40` 的 `TICK_INTERVAL_MS`）；
  - **子会话归属**：`daily`（默认）同一天复用同一子会话、跨日新建；同一天若上下文占用 ≥ `DAILY_CONTEXT_ROLLOVER_THRESHOLD=0.7`（`:46-50`）也新建；`reuse` 始终复用；
  - 强制 `bypassPermissions`（否则无人值守会卡权限弹窗）；
  - 源/目标会话忙时跳过本轮、不排队；
  - 连续失败达上限自动暂停（`:195-205`）；
  - 重启后把过期 `nextRunAt` 顺延，避免雪崩（`:13-14`）。
- 执行路径：`runAutomation`（`:116`）→ 复用或 `createAgentSession`（`:170`）→ `updateAgentSessionMeta({sourceAutomationId})`（`:171`）→ `runAgentHeadless`（`:215-226`），注入 `automationContext`（`:219`，明确「这本身就是定时任务，不要建议用户再创建定时任务」）；结束写 `AutomationRun` + 广播 + 通知（`:183-194`）；单次上限 2 小时（`:42-43`、`:210-213`）。
- Agent 自己管任务：`mcp__automation__list_workspaces/list_automations/get_automation/create_automation/update_automation/delete_automation/run_automation_now`（`pi-builtin-tools.ts:340-567`）；触发来源为 automation/delegation 时还禁了若干工具（如 `:133-139`、`:1358`、`:1383`）。
- **与 Bot 的差别**：upstream 的定时结果是「在专属子会话里跑完 + 通知（飞书卡片）」；文章说的是「结果回流同一个 Bot」（`wx_proma_bot.txt:22`）。**「回流同一 Bot」在当前代码里没有对应实现**。

### 3.5 IM Bot 桥 = 名字像、架构不是

- `D:\Codes\Proma-upstream\apps\electron\src\preload\index.ts:1117-1120` 的「多 Bot v2 API」是飞书 bot 配置（`getFeishuMultiConfig / saveFeishuBotConfig / …`）；`ipc.ts:4932-5306` 是飞书/钉钉/Slack 多 bot 的 IPC；`feishu-bridge.ts:1767-1786` 把 IM 消息转 `runAgentHeadless` 并在同一个绑定会话里跑。
- 这是「把会话入口搬到 IM」，没有任务拆分/Organizer/Researcher；不要把它当 Bot/Super Agent 实现。

### 3.6 记忆与提示词

- 工作区记忆刷新是**机会式、邀请式**：`WORKSPACE_MEMORY_REVIEW_INTERVAL_DAYS = 3`（`agent-memory-refresh-service.ts:8-10`）；`claimWorkspaceMemoryRefreshOpportunity` 在 foreground run 时懒检查，统计「记忆更新后新增的会话」（`:19-39`），注释强调「用户被邀请，不自动扫描」（`:9`）。
- 提示词侧只把「持续/延迟的无人值守工作 → automation Skill」写进系统提示（`agent-prompt-builder.ts:98-100`），bounded by「纯提醒不创建 Automation」。

### 3.7 Proactive 设计稿（2026-05-18，Draft 1，未落地）

- 背景：把「用户发起一次对话」推进到「委托 Proma 长期关注/定期整理/持续跟进」（`:7-19`）。
- 概念模型：Schedule（`:91`）、Monitor（`:101`）、Routine（`:112`）、TaskRun（`:124`）、Approval（`:128`）、Recommendation（`:140`）。
- 原则：Natural language first（`:53`）、Visible automation（`:65`）、Least agency（`:77`）、Approval before durable behavior（`:81`）、Local-first and auditable（`:85`）。
- 一期非目标含「云端 always-on agent」（`:46`）与「跨设备常驻执行」（`:49`）——这正是后来 Bot 的方向，说明产品判断在 2026-05→2026-12 之间发生了变化。
- **落地状态**：源码中 `proactive` 仅一处无关命中（`agent-recommend-tool.ts:77`），未见 Proactive Center 的实现。

### 3.8 Proma-Easy 的差异（nanju 化）

- `D:\Codes\Proma-Easy` 在 collaboration 工具上加了 slot/内部身份、`inline: true` 子 Agent、委派门禁（`nanju-router-gate.ts:40-48` 列出允许的 collaboration 工具）、阶段化 prompt（`nanju-phase-gate.ts:232-277` 等）。这说明 **Proma 的子会话体系可以被上层「角色编排」复用**；但这是项目定制，不是 Bot。
- `Proma-Easy` 的 docs 仍保留了 Claude SDK 时代的内置 SubAgent 记录（`docs\DesignDoc\03_ARCHITECTURE\exploration\task-pkg-a1-proma-source\a1.3-agent-mechanism.md:40-66`：code-reviewer / explorer / researcher），以及 `tutorial.md:386` 说「不再使用旧的团队收件箱和自动续跑机制」。当前 upstream 的 `*.ts` 检索不到这些内置 SubAgent 的定义入口（§1.2：`buildBuiltinAgents/subagent_type` 均 0 命中）。**历史文档只能当概念前身，不能当现状。**

---

## 4. 主数据流

### 4.1 文章里的 Bot 流（[文章]，无代码）

```
用户消息（可连续、不等结果）
   │
   ▼
Bot ──► 任务关系判断 ──┬─► 新任务：独立上下文 → Subagent 执行 ─┐
   ▲                  └─► 相关任务：追加到已开始的任务 ────────┤
   │                                                          ▼
   │                                                   Organizer 验收
   │                                                          │
   │◄──────────────── 交付物 ─────────────────────────────────┘
   │
   └─► 定时任务：到点执行 → 结果回流 Bot（并据此迭代）
```

### 4.2 代码核实过的实际流（[代码]）

```
[UI] renderer ──IPC send──► ipc.ts:3534 ──► agent-service.ts:269 runAgent
                                                   │
                                                   ▼
                                       agent-orchestrator.ts:1  sendMessage
                                                   │
                              ┌────────────────────┼─────────────────────┐
                              ▼                    ▼                     ▼
                    普通会话（用户上下文）   委派子会话           automation 子会话
                                          delegate_agent*      runAutomation
                                          (collab tools)       (scheduler)
                              │                    │                     │
                              │                    ├─ wait_for_delegations（收敛）
                              │                    ├─ 阻塞事件上浮（ask/permission）
                              │                    └─ 会话指挥（mcp__session__*，仅非委派会话注入）
                              │
                              └─ IM Bridge（飞书/Slack）──► runAgentHeadless ──► 同一绑定会话
```

关键点：

- 委派子会话是**真实、可见的 Proma 会话**（工具描述原文「创建一个真实可见的 Proma 协作子 Agent 会话」`agent-collaboration-tools.ts:854`），不是隐式子调用。
- 「等待」是可选的（`delegate_agent` 立即返回、`wait_for_delegations` 收敛），不是自动 join。
- automation 的结果不写回父会话，只写 `AutomationRun` + 通知（`automation-scheduler.ts:183-194`）。
- 无 Bot → Organizer 的任何代码路径；无"任务关系判断"。

---

## 5. 角色 → 最近似代码接口

| 文章角色 | 本地最近似实现 | 实际接口/字段 | 差距 |
|---|---|---|---|
| Bot（常驻入口） | 无 | 会话入口（桌面会话 / IM 绑定会话）；`mcp__session__*` 可读/写其它会话（`agent-session-command-tools.ts:540-675`） | 没有跨任务的常驻入口；没有任务表；没有「追加到已有任务」的判定 |
| Organizer（验收/交付） | 无 | 父会话自己验收；树 harness 的 `tree_verify`（`D:\Codes\dsh-tree-harness\README.md:22`）；upstream 无验收角色 | 没有独立验收会话/裁决结构 |
| Researcher（补全 Goal） | `delegate_agent` 的 `role='research'`（`packages\shared\src\types\agent.ts:831`）；prompt 的「子任务角色」段（`agent-collaboration-utils.ts:124-126`） | 仅一个 role 入参 + prompt 注入；没有「占位目标→完整 Goal」的输出契约 | 不是专门角色，没有目标补全协议/验证 |
| Worker（执行） | `delegate_agent`（`role='implement'`）/ `delegate_agents` | task/expectedOutput/modelId/thinkingLevel（`agent-collaboration-tools.ts:855-861`） | 已有；缺「按角色给不同工具集/验收标准」 |
| 定时任务 | Automation | `mcp__automation__*` + `runAgentHeadless` + 通知（§3.4） | 结果不回流同一入口；是子会话而不是 Bot 内部任务 |

---

## 6. 与 DSH「参谋长 + 子会话 + assistant_*」对照

> DSH 侧事实源：`D:\Codes\DSH小插件\plugin-personal-core\README.md:16-30`（13 个工具）、`docs\00-design.md:13-14,32-33,271,384`（设计）、`D:\DSH助理\reports\2026-12-21-人格记忆助手会话调研.md:24-28`（能力底账），以及本会话 system prompt 的工具面（`assistant_*` / `tree_*` / `assistant_session_*` / `assistant_watch` 等）。

| 机制 | Proma（代码/文章） | DSH 现状 | 差距判断 |
|---|---|---|---|
| 常驻 Bot 入口 | 文章有；代码无 | 参谋长会话 + 项目册（`assistant_project`）+ 活动项目（`assistant_project focus`） | **缺**：会话是用户/参谋长新建的单元，不是「一个 Bot 接收所有任务」的语义 |
| 任务拆分/追加判断 | 文章 `:20`；代码无 | `assistant_run`（新建）/`assistant_continue`（续聊）/`assistant_dispatch`（受控派发）由调用者显式选 | **缺**：没有任务台账/关系判断；重复建会话或错续会话的风险靠模型自觉 |
| 子会话运行隔离 | collaboration：真实会话 + 权限固定 bypass + `delegationDepth`、`parentSessionId` | `assistant_run`（spawn，cwd=项目）/`assistant_dispatch`（可指模型/effort/权限上限）/`tree_dispatch` | **已有**（形态不同）：DSH 的子会话也是真实会话；`assistant_*` 有模型路由与权限上限，Proma 有血缘与幂等 |
| 子 Agent 类型化 | `role: explore/research/implement/review/custom`；Prompt 里注入角色（`agent-collaboration-utils.ts:107-135`） | `assistant_run/dispatch` 只有 prompt；`tree_node taskType`（research/question/doc/code-change/default）管验证策略 | **部分缺**：缺「Researcher 专门产出 Goal」这种标准角色与契约 |
| 收敛屏障 | `wait_for_delegations(mode=all|any, timeout)`（`agent-collaboration-tools.ts:949-955`）；note 强制「依赖它就必须 wait」（:880） | `assistant_run` 是异步、完成通知自动回父；`tree_verify`/`tree_status` 有状态 | **缺**：没有统一「未收敛不得宣称完成」的协议；靠 prompt 纪律 |
| 阻塞事件上浮 | ask_user / permission 事件冒泡到父会话（`agent-collaboration-tools.ts:89-140`） | 子会话可向用户提问（各自会话）；`assistant_watch` 有 `subagent-pending` 检查 | **部分缺**：「子会话卡在提问」缺少结构化上浮与代答通道（`assistant_session_send` 可发文本，但不是 ask/answer 协议） |
| 停止/续聊/结果读取 | `stop_delegation`（:1045）、`continue_delegation`（:1123）、`get_delegation_results`（:1010）、`list_delegations`（:990） | `assistant_continue`；`tree_dispatch` cancel；`assistant_session_send` | **部分缺**：缺「委派记录/结果摘要」的结构化读面；`assistant_dispatch` 无显式 cancel/wait |
| 独立验收（Organizer） | 文章 `:21`；代码无 | 参谋长自己验收；`tree_verify`（self-report/artifact/command/llm-judge/composite） | **缺**：缺「独立验收会话 + 交付物验收结论」这一角色与产物格式 |
| 跨会话指挥 | `mcp__session__*` 11 工具 + ownership 校验 + depth=10 + 委派子会话不注入（`agent-session-command-tools.ts:11-18,40,109-115`） | `assistant_session_list/read/send`（目标全局可见、无工作区限制；send 有来源标记与限流） | **缺**：DSH 侧缺少 ownership/血缘边界；对一个「自动运行的 Bot」这是必要护栏 |
| 定时任务 | Automation：30s tick、daily/reuse、70% 上下文换新、失败暂停、2h 上限、通知（§3.4） | `assistant_watch`（只读巡检：fs-changed/git-dirty/job-failed/subagent-pending/goal-stale/schedule-due；投递到专用值守会话；静默/日预算） | **形态相近**：都有定时+去重+限额；差异是 DSH 值守是「只读巡检」，Proma 定时任务会**执行写操作** |
| 定时结果回流同一入口 | 文章 `:22`；代码是子会话 + 通知（§3.4） | 值守会话投递；项目内结果不自动回到参谋长 | **缺**：需要「结果入口」设计（直接投递参谋长？写项目 inbox？）；否则用户要在多处看 |
| 记忆整合 | 文章 `:26`（规划中）；代码是 3 天邀请制刷新（`agent-memory-refresh-service.ts:8-10`） | `assistant_remember/recall` + 每日 daily + 启动注入；容量 2000（调研 `:26`） | **缺**：DSH 有记忆写入与检索，无「周期整合/压缩/去重」的固定机制；`assistant_watch` 可做触发器 |
| 来源/角色/血缘元数据 | 会话 meta：`parentSessionId/rootSessionId/delegationRole/Depth/Goal/sourceAutomationId`（`agent-session-manager.ts:613`）；`triggeredBy` 贯穿工具注入（如 `pi-builtin-tools.ts:133-139`） | 子会话树有 parent；`tree_node` 有 role/依赖；参谋长有项目册 | **部分缺**：DSH 没有统一 record 把「来源(用户/值守/委派) + 角色 + 目标 + 会话」结构化，会影响 RSI/A-B 统计口径 |
| 幂等 | toolCallId + parent 的幂等缓存（`agent-collaboration-utils.ts:33-56`） | 未见同等机制（`assistant_run`/`assistant_dispatch` 重复调用会重复起会话） | **缺**：自动/重试场景下值得借鉴 |
| 隔离/递归上限 | `MAX_SESSION_COMMAND_DEPTH=10`；委派子会话不注入 session 工具（`agent-session-command-tools.ts:15,40`）；每父 50 并发 | `dispatch.max_depth`（配置）、`assistant_session_send` 无归属校验 | **部分缺**：上限有，边界语义不同；DSH 的跨会话 send 范围更宽 |

补充（DSH 已有、Proma 代码界面没有明确对应的）：

- **模型路由/额度门**：DSH 侧的 mroute/advisory 排名（`D:\Codes\DSH小插件\README.md:3-9,42-50`、`mroute_dispatch_plan` 工具面）；Proma 是用「渠道/模型 + thinkingLevel」手工指定（`delegate_agent` 参数 `modelId`/`thinkingLevel`）。**DSH 在「调度成本」上更成熟**。
- **树形任务结构**：`tree_plan/tree_node/tree_dispatch/tree_verify/tree_status`（`dsh-tree-harness/README.md:22-24`），Proma 的会话血缘由 `parentSessionId` 表达但没有任务依赖 DAG。**DSH 在「结构化分解」上更强**。
- **人格/立场注入**：`personal-core` 的 conditional persona（`README.md:34`）；Proma 无。

---

## 7. 可借鉴点候选（供自我改进/RSI 讨论）

> 每条：机制 / 为什么有用 / DSH 落点 / 证据等级 / 建议优先级。
> 证据等级：**A** = 两边都有代码可核；**B** = 仅文章描述（Proma 侧无代码）；**C** = 依本报告推导。
> 优先级：P0 = 与「Bot 形态」直接相关且 DSH 缺口明确；P1 = 明显收益但需设计；P2 = 更长期。

### C1 任务台账 + 任务关系判断（P0，B/C）
- **机制**：用户每条消息先与「进行中任务」匹配：相关则追加到已有任务（复用其子会话/上下文），否则在独立上下文新建 Subagent（文章 `:20`、`:23`）。
- **为什么有用**：DSH 目前 `assistant_run` 与 `assistant_continue` 的选择权在调用方，没有任务级账本；同一件事容易开多个子会话，上下文和验收都碎。
- **DSH 落点**：`personal-core` 增加项目级 `tasks.jsonl`（{taskId, title, rootSessionId, role, status, lastActiveAt, goal}）；在 `assistant_run/continue` 之前插入一个「匹配/新建」决策；`assistant_brief` 展示 active tasks；`assistant_goal` 可关联任务。**先做规则匹配 + 模型确认，不自动改写会话**。

### C2 独立 Organizer 验收环节（P0，B + DSH 侧现成件）
- **机制**：任务完成后由独立角色验收，再向用户交付（文章 `:21`）；验收与执行分离，验收者不写实现。
- **为什么有用**：执行者自评偏差；DSH 目前验收靠参谋长/父会话或 `tree_verify`，没有「交付物验收结论」的标准产物，RSI 统计也缺这一环。
- **DSH 落点**：`personal-core` 在 `assistant_run` 完成后可选触发 organizer 子会话：输入 = 任务书 + DoD + 产物路径，输出 = {verdict, evidence, residual}；或直接复用 `tree_verify`（artifact/llm-judge）由参谋长调用。**只采集结论，不自动回滚产物**。

### C3 Researcher：先补 Goal 再派工（P0，A 的部分 + B）
- **机制**：把不完整对话补成更好的 Goal，再交 Worker（文章 `:27`）；Proma 底座里有 `role='research'`（`agent.ts:831`）但无目标契约。
- **为什么有用**：参谋长派活的质量受「用户原话 → 任务书」这一步限制；让专门子会话补全目标、约束、验收，可显著减少返工（尤其模糊需求）。
- **DSH 落点**：`assistant_dispatch` 增加「先 research」流程：researcher 子会话产出 `goal.md`（目标/范围/非目标/验收/风险），写回项目 `goal` 或任务台账；参谋长复核后才 `assistant_run`。产出路径固定，便于 A/B。

### C4 跨会话指挥的归属校验 + 递归封口（P0，A）
- **机制**：`mcp__session__*` 写操作只允许自己/祖先后代/直接下级/同父兄弟；委派子会话不注入 session 工具；深度上限 10（`agent-session-command-tools.ts:11-18,40`）。
- **为什么有用**：DSH 的 `assistant_session_send/read` 目标全局可见、无工作区限制（工具契约明示）；当 Bot/值守自动运行时，需要「只能操作自己那一树」的护栏，否则可能向无关会话注入消息。
- **DSH 落点**：`personal-core` 的跨会话工具（`assistant_session_send`、值守投递）加 ownership 检查：要求「参谋长树内 或 同项目 或 显式授权」；对自动化触发的子会话禁用这些工具。**这是一条安全改造，不依赖 Bot 代码**。

### C5 等待/收敛协议 + 幂等（P0，A）
- **机制**：`delegate_agent` 立即返回；`wait_for_delegations(mode=all|any, minCompleted, timeout)` 收敛（`agent-collaboration-tools.ts:947-987`）；toolCallId 幂等缓存（`agent-collaboration-utils.ts:33-56`）。
- **为什么有用**：DSH 模型容易「派了就算完成」；重复 tool call 也会重复起子会话。给一个结构化 wait + 幂等，能减少误报完成与重复会话。
- **DSH 落点**：`assistant_run/dispatch` 返回 `dispatchId`；新增 `assistant_wait`（或给 `assistant_continue` 加 wait 语义）；在参谋长提示里加「依赖子会话结果时必须收敛后才能宣布完成」；`assistant_run` 参数 `idempotencyKey` 可选。

### C6 子会话阻塞上浮（P1，A）
- **机制**：子会话的 `ask_user_request`/`permission` 事件冒泡到父会话，父可 `answer_delegation_question`（`agent-collaboration-tools.ts:89-140,1071`）。
- **为什么有用**：无人值守（值守/定时）场景，子会话卡在提问会空等或误判失败；DSH 目前只有 `subagent-pending` 检查，没有「问题→决策」通道。
- **DSH 落点**：`personal-core` 值守新增 check：子会话 `blocked`（等待用户/权限）→ 投递值守会话摘要；提供结构化代答（或明确「不代答、仅提醒」）。与 `tree_dispatch`/`flow_run` 的 gate 机制对齐。

### C7 定时结果回流同一入口（P1，B）
- **机制**：Bot 创建的定时任务，结果进入同一个 Bot；并基于过往结果迭代（文章 `:22`）。
- **为什么有用**：DSH 的值守会话与项目主会话割裂，用户需要在两处看；「回流」还能让主会话自然积累上下文（但要控制噪音）。
- **DSH 落点**：`assistant_watch` 命中 `schedule-due` 后，除投递值守会话外，把摘要写入项目 inbox 或直接 `assistant_session_send` 到激活项目的主/值守会话（带静默、日预算、去重）；**避免直接改主会话上下文**，先做摘要卡片/文件。

### C8 记忆整合（周期、邀请制）（P1，A 的刷新机制 + B 的规划）
- **机制**：Proma 每 3 天邀请用户整合工作区记忆（不自动扫描，`agent-memory-refresh-service.ts:8-10,19-33`）；文章说 Bot 记忆要专门适配（`:26`）。
- **为什么有用**：DSH `assistant_remember/recall` 只有写/查，没有压缩/去重/过时清理；记忆到 2000 条后检索质量会降。
- **DSH 落点**：`personal-core` 增加「记忆整合」任务：按项目统计 N 条未整合记忆 → 生成候选合并/归档建议 → 用户确认（沿用 `confirm` 语义）→ 写回；触发用值守 + 周节奏；**绝不自动删除**。

### C9 来源/角色/血缘的结构化记录（P1，A）
- **机制**：Proma 会话 meta 持久化 `parentSessionId/rootSessionId/delegationRole/Depth/Goal/sourceAutomationId`（`agent-session-manager.ts:613`）；工具注入按 `triggeredBy` 收窄（`pi-builtin-tools.ts:133-139`）。
- **为什么有用**：RSI/A-B 评估需要按「来源、角色、层级」切分；缺这些字段就只能靠标题猜。
- **DSH 落点**：`personal-core` 任务/派发台账记录 {origin: user|watch|delegation, role, goal, depth, parentId}；在 `assistant_brief`/值守汇报中透出；**为 RSI 的采纳评估提供样本分层**。

### C10 定时/常驻任务的会话复用与上下文阈值（P1，A）
- **机制**：daily 模式同日复用子会话，上下文 ≥70% 就换新（`automation-scheduler.ts:46-50,150-163`）；`reuse` 由用户显式选。
- **为什么有用**：与 DSH 的 `session_handoff`（50% 换棒）同源问题；常驻任务若无阈值会退化。
- **DSH 落点**：`personal-core` 的任务台账记录每个子会话的上下文占用（可用 `self_spec`/宿主 token 数据）；到阈值时自动开会话/续聊；默认规则写进值守。

### C11 会话"毕业"与用户接管（P2，A）
- **机制**：用户手动在 automation 会话里发消息即标记 `automationGraduated`，调度器不再注入该会话（`agent-service.ts:281-295`）。
- **为什么有用**：自动任务与用户接管常冲突（用户改了一句，下一轮定时又覆盖）。
- **DSH 落点**：`assistant_watch`/值守对「用户已介入」的项目降级或暂停该巡检查；在项目册记录 `auto=false`。

### C12 Proactive 的可审计模型（P2，A 设计稿 + DSH 现成件）
- **机制**：Schedule/Monitor/Routine/TaskRun/Approval/Recommendation 的统一模型（`proactive-scheduler-monitor-design.md:91-140`），Natural language first、Visible automation、Least agency、Approval before durable behavior（`:53-88`）。
- **为什么有用**：DSH 的值守目前是巡检 + 简报；若要向「Bot」演进，需要可审计的任务运行记录与人工确认门槛。
- **DSH 落点**：把 `assistant_watch` 的 events 升级为 `TaskRun` 样式的结构化日志；新增长期计划时强制「先预览/确认；写操作需人工」。

---

## 8. 未确认项、方法与风险

### 8.1 未确认（不要在后续设计里当作事实）
1. **Bot/Organizer/Researcher 的实现细节**：文章未给，本地无代码。
2. **「定时任务回流同一 Bot」的数据结构**：文章只说会回流并据此迭代（`:22`），无实现可读。
3. **未检出的 git ref**（`upstream/main`、`v0.19.62`、各功能分支）：本轮不能读其内容；Bot 若在 12-16 后的提交里，**本报告尚未覆盖**。需要能运行 git 的会话拉取/检出后再核。
4. **商业版**：本机未安装；无法确认发行版是否含 Bot、版本号、是否与文章一致。
5. **DSH 子会话的提问/权限事件是否已冒泡到父会话**：本轮只读了 DSH 的文档和工具面，**没有读 DSH 宿主源码**验证；§6 的「部分缺」是接口层观察，不是运行时验证。
6. **`C:\Users\sir_c\.proma` 的会话数据里是否有 Bot 痕迹**：只看了目录结构与文件数，未逐一解析 10,822 个文件；如需要可针对 `conversations/*.jsonl` 做关键词扫描。

### 8.2 方法限制
- 本会话是执行子会话，**没有 bash/terminal 权限**（`terminal_open` 被拒），git 只能读 `.git/` 元数据文件；因此无法 `git log --all`、`git show`、`git status`，也无法确认外部仓库的未提交改动。**未修改任何外部仓库**（所有调用均为 read/glob/grep）。
- `glob` 对 `D:\Codes`、`D:\` 这类大目录有 30s 超时，所以未做全盘遍历；「未找到」都是**按已列清单与常见路径**的未找到，不是全盘不存在证明。

### 8.3 风险
- **把文章当实现**：§2/§4.1 的 Bot 流没有代码验证；若直接据此设计 DSH 功能，可能与 Proma 真实实现不符。
- **照搬 Proma 的 bypassPermissions**：其委派子会话固定绕过权限（`agent-collaboration-utils.ts:72-78`），DSH 不应照搬——DSH 的派发上限=`父会话权限`，这是更安全的默认。
- **跨会话边界**：Proma 之所以做 ownership 校验，是因为自动会话可能乱指挥别的会话；DSH 若引入常驻 Bot/定时执行，**必须先补 §C4 的护栏**。
- **通知/值守噪音**：C7（回流）和 C8（记忆整合）若不做静默/日预算，会打扰用户；DSH 已有相关机制，应复用。

---

## 9. 建议的下一步（小步、可验证）

1. **具备 git 能力的会话补一次 ref 扫描**：`git -C D:\Codes\Proma-upstream fetch`（只 fetch 不改工作树）→ `git branch -a`、`git log --all --since=2026-12-15`；确认 12-16 之后是否有 Bot 相关提交。**这是唯一能把「未找到」升级为确定结论的低成本动作**。
2. **如果能拿到商业版安装包**：解 `app.asar` 后按 §1.2 的四个关键词复查；有 Bot 代码再写第二轮报告（替换 §2 的文章推断）。
3. **在 DSH 侧先做两个无争议的改造试点**（不依赖 Bot 代码）：
   - C4：`assistant_session_send` 的 ownership/范围护栏；
   - C5：派发结果的结构化收敛（dispatchId + wait 语义）+ 幂等。
   这两项可直接用 `rsi_improve` / A/B 验证（对照基线：现有 `assistant_run` 行为）。
4. **再做 Organizer/Researcher 试点**（C2/C3）：需要先定义产出契约（verdict / goal.md），否则无法验收。
5. **最后考虑任务台账与「回流」**（C1/C7）：它们改变用户可见行为，需要产品决策与噪音预算。

---

## 附录 A：证据索引（本轮实际读过的关键行）

| 主题 | 位置:行 |
|---|---|
| 文章主流程 | `D:\DSH助理\reports\wx_proma_bot.txt:20-24` |
| 文章角色/RSI | `D:\DSH助理\reports\wx_proma_bot.txt:27-28` |
| 文章「下一步」 | `D:\DSH助理\reports\wx_proma_bot.txt:26` |
| upstream HEAD | `D:\Codes\Proma-upstream\.git\HEAD:1`；`.git\refs\heads\feat\session-command-tools:1`；`.git\logs\HEAD:25-26` |
| upstream 版本 | `D:\Codes\Proma-upstream\apps\electron\package.json:3` |
| upstream 开源/功能声明 | `D:\Codes\Proma-upstream\README.md:17,30-33` |
| 会话主链路 | `D:\Codes\Proma-upstream\apps\electron\src\main\ipc.ts:3534-3552`；`…\lib\agent-service.ts:269-297` |
| headless / 来源 | `…\lib\agent-service.ts:392-424`；`…\lib\agent-session-manager.ts:613` |
| 委派工具 | `…\lib\agent-collaboration-tools.ts:843-1123`（含 `:854,880,890,949-955`） |
| 委派边界/幂等/prompt | `…\lib\agent-collaboration-utils.ts:20-24,33-56,72-78,107-135` |
| 角色枚举 | `D:\Codes\Proma-upstream\packages\shared\src\types\agent.ts:831` |
| 会话指挥工具 | `…\lib\agent-session-command-tools.ts:11-18,40,540-675` |
| automation 调度 | `…\lib\automation-scheduler.ts:1-15,39-50,116,170-173,183-194,215-226` |
| automation 数据/工具 | `…\lib\automation-manager.ts:1-8`；`…\lib\adapters\pi-builtin-tools.ts:337-567,1580-1582` |
| 记忆刷新 | `…\lib\agent-memory-refresh-service.ts:8-10,19-33` |
| 提示词 automation | `…\lib\agent-prompt-builder.ts:98-100` |
| Proactive 设计稿 | `D:\Codes\Proma-upstream\docs\proactive-scheduler-monitor-design.md:7-19,43-49,51-88,91-140` |
| Proma-Easy HEAD | `D:\Codes\Proma-Easy\.git\HEAD:1`；`.git\logs\HEAD:8`；`apps\electron\package.json:3` |
| Proma-Easy SDK 时代子 Agent 文档 | `D:\Codes\Proma-Easy\docs\DesignDoc\03_ARCHITECTURE\exploration\task-pkg-a1-proma-source\a1.3-agent-mechanism.md:40-66` |
| Proma-Easy nanju 门禁 | `D:\Codes\Proma-Easy\apps\electron\src\main\lib\nanju-router-gate.ts:40-48` |
| DSH 参谋长工具 | `D:\Codes\DSH小插件\plugin-personal-core\README.md:16-30`（`:34` 条件注入） |
| DSH 参谋长设计 | `…\plugin-personal-core\docs\00-design.md:13-14,271,384` |
| DSH 树 harness | `D:\Codes\dsh-tree-harness\README.md:3-14,22-24,28` |
| DSH 调研底账 | `D:\DSH助理\reports\2026-12-21-人格记忆助手会话调研.md:13,24-28` |
| mroute | `D:\Codes\DSH小插件\README.md:3-9,34-50` |
| RSI | `D:\Codes\RSI\README.md:5` |
| 环境盘点 | `D:\Codes\RSI\docs\env-evo\inventory.md:63-72,145-148,205` |

## 附录 B：本轮搜索命令（等价描述，非 shell 输出）

- `grep 'Organizer|organizer' D:\Codes\Proma-upstream`（include `*.md,*.ts,*.tsx,*.json`）→ 0
- `grep 'Researcher|researcher' D:\Codes\Proma-upstream`（同上）→ 0
- `grep 'Super Agent|SuperAgent|超级智能体|Bot 模式|bot mode' D:\Codes\Proma-upstream`（同上）→ 0
- `grep 'buildBuiltinAgents|subagent_type' D:\Codes\Proma-upstream`（`*.ts`）→ 0
- `glob '**/*bot*' D:\Codes\Proma-upstream\apps\electron\src` → 仅 `dingtalk-bot-identity.ts`
- `grep 'proactive|Proactive' D:\Codes\Proma-upstream\apps\electron\src`（`*.ts`）→ 1（`agent-recommend-tool.ts:77`，无关）
- 路径存在性检查（均 not found）：`Proma-dist`、`proma-easy-dsh`、`tree-harness` 的 README；商业版目录（§1.3）
- 会话：`assistant_session_list(pattern="Proma")` → 4 条（见 `docs\prior-index.md` E 组）

---

> 本报告的第一轮定位是**「把不确定写清楚」**：Bot 代码还没拿到，但底座、缺口、可做的小试验已经落到文件与行号。拿到 Bot 代码或 ref 扫描结果后，§2/§4.1/§5 应整体替换为代码事实。
