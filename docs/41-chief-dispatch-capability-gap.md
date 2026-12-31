# 41 · 参谋长「项目级总调度」能力差距分析（只读分析，未改代码）

> 日期：2026-12-27 · 分析对象：`@local/dsh-personal-core` `0.9.33-p7.14`（本仓即部署版：`C:\Users\sir_c\.dsh\profiles\desktop\node_modules\@local\dsh-personal-core` 实际解析到 `D:\Codes\dsh-personal-core`，已用 read 验证）。
> 目标画像（用户期望）：参谋长只做指挥/调度/分派/跟踪/验收，不亲自执行；对 DSH 各工作区项目做规划排布，让**每个项目的根会话带自己的团队干活**；帮用户盯住所有项目的进展、阻塞和下一步。
> 纪律：全部结论带源码路径+行号或工具 schema/部署配置证据；查不到的标 UNKNOWN。

---

## 0. 结论摘要

**总体判定：核心骨架已具备，能支撑「参谋长派活 + 跟踪」的小规模试点（2-3 个项目、零代码改动即可跑通），但离「总调度」还差 4 个结构性缺口：项目册没有根会话绑定、每项目只跟踪 1 个子会话、没有项目级进度视图、桥工具 root-only 切断了「参谋长分身盯梢」的层级。**

- **能做的**：项目清单/目标/下一步/状态维护（`assistant_project`/`assistant_goal`）✅；发现各项目根会话并双向派话（`assistant_session_list` 按工作区过滤 + `assistant_session_send` 全局投递，双向桥设计使项目根会话也能回报参谋长）✅；自己树内派发与续聊（`assistant_run`/`assistant_continue`/`assistant_dispatch`）✅；小时级项目动态缓存（P7.14 activity）✅；值守巡检（`assistant_watch`，本部署已开）✅；模型路由预检（mroute）✅；跨机派活（`assistant_lan`，本部署写口已开）✅。
- **最关键缺口（P0）**：① 项目册无「根会话/负责人会话」字段，也无每项目多子会话跟踪（只有 `last_session_id` 单槽，`assistant_run` 新派发直接覆盖，`lib/tools/run.js:210-215`）；② 没有项目级进度统一视图（activity 只有「最近会话标题+时间」，无任务状态/DoD/阻塞）；③ 桥工具（session_read/send/list）只对**第一层会话**开放（`lib/assistant-scope.js:105-107`），参谋长派出的子指挥官（本会话实测缺失这三个工具）无法替参谋长盯项目；④ 验收结论不落项目册（无 acceptance 字段、无变更历史）。
- **建议**：先按 §7 试点方案用 2-3 个项目跑「双向桥 + activity 缓存 + 值守」闭环（零代码），同步落 P0 三件小改造（根会话绑定字段、多子会话数组、进度摘要字段）。

---

## 1. 现状工具盘点（参谋长会话工具面）

### 1.1 personal-core（本仓）assistant_* 共 15 个

注册与可见性总闸：`index.js:53-61`（inject 七服务）、`index.js:306-315`（核心 8 工具工厂）、`index.js:340-366`（技能 3）、`index.js:368-386`（跨会话 3，`dialogWhen`）、`index.js:388-417`（值守，**默认不挂**）、`index.js:419-449`（LAN）。可见性：核心/技能/LAN/值守 = `chiefWhen`（preset=chief，`index.js:191`）；跨会话 = `dialogWhen`（**仅第一层会话**，`index.js:202-203` + `lib/assistant-scope.js:92-107`）。

| 工具 | 实现位置 | 能做什么（关键参数/限制） |
|---|---|---|
| assistant_brief | lib/tools/brief.js:8-80 | 无参简报：时间/激活项目/全部项目行（含 activity 缓存摘要，**不现场扫描**）/记忆统计/资源提示（L74 提示 mroute） |
| assistant_project | lib/tools/project.js:17-231 | 9 action：list（合并 DSH 工作区、标 [未登记]、读 activity 缓存 L76-102）/add（mkdir+注册工作区 L131-157）/focus/update/remove/purge_empty/presets/preset_detail/refresh_activity（L104-129，单项目或全册） |
| assistant_goal | lib/tools/goal.js:8-63 | set/show/clear 目标与下一步；写 projects.json 的 goal/next |
| assistant_run | lib/tools/run.js:138-226 | 在项目目录 spawn 执行子会话（preset=chief、delivery=parent、cwd=项目路径）；任务书自动带项目目标/下一步+工作纪律（L179-190）；写回 `last_session_id/last_child_name/last_run_at`（L210-215） |
| assistant_continue | lib/tools/run.js:228-273 | 向该项目上一个子会话发消息；同树 sendMessage、跨树降级 `agents.resume`+followup（L91-128）；只认 `last_session_id` 一个会话 |
| assistant_dispatch | lib/tools/dispatch.js:436-498 | 受控派发：provider/model（白名单 L228-230）/reasoning_effort/cwd（允许根 L289-327）/output_schema/max_depth(1..3，默认2)/timeout_sec(默认900，60..3600)/name；**无 per-call 权限/sandbox 参数**（L424 注释，权限上限=父会话） |
| assistant_remember / assistant_recall | lib/tools/memory.js（schema 见工具面） | 跨会话记忆：user/project 两级 scope；confirm=false 为候选（不进开场记忆） |
| assistant_skill / _index / _run | lib/skills/tools.js、run.js | 专属技能 CRUD+确认门+脚本执行（node、超时 5-120s、审计 runs.jsonl） |
| assistant_session_list | lib/tools/dialog.js:761-840 | 只读枚举会话：id/标题/cwd/created/updated/parent_session_id/origin/running/live/blank；按工作区（绝对路径或名称，L709-733）与标题子串过滤；过滤归档会话（L799-813）；limit 默认 50 上限 200；**仅 root 会话可见** |
| assistant_session_read | lib/tools/dialog.js:437-489 | 读任意会话最近 N 轮（默认10上限30；单条截 2000 字）；子会话需 durable parent address（自动解析 L287-351）；只留 user/assistant 文本，丢弃 tool 细节（L157-190）；**仅 root 会话可见** |
| assistant_session_send | lib/tools/dialog.js:491-699 | 向任意会话投递文本：首行强制代传标记（L76-78）；≤8000 字；**同目标 60s 内最多 3 条**（L38-39）；按目标状态自动 queue/steer（L601-613）；投后检查对方是否卡在 ask_user_question（L644-649）；审计 $DSH_HOME\personal-core\audit\session-send.jsonl 只存 sha256+长度（L651-669）；**仅 root 会话可见** |
| assistant_watch | lib/watch/tools.js:44-108 | 8 op：list/add/remove/enable/disable/run_once/events/status；6 种 check（见 §1.4）；**watch.enabled=false 时不注册工具、不起心跳**（index.js:390-393，默认关） |
| assistant_lan | lib/tools/lan.js:689-773 | 6 op：status/tasks/nodes（只读无鉴权）/submit/watch/cancel（写口需 allow_write=true+token，L524-537）；私网 http only（L60-105）；prompt ≤20000 字符；watch 轮询 8s+429 退避（L34-37） |

### 1.2 树/流程/路由等外仓工具（参谋长会话可见，全局 bundle 挂载）

| 工具族 | 实现仓 | 证据 |
|---|---|---|
| tree_plan/node/dispatch/report/status/verify/log/maintain/doctor | D:\Codes\dsh-tree-harness\packages\dsh-tree-engine\index.js:566-993（逐个 name: 'tree_*' 已 grep 确认） | profile `C:\Users\sir_c\.dsh\profiles\desktop\package.json:30,52`（bundle+link）；tree_send 在 `@orphiczhou/dsh-session-tree`（profile:23,54，具体行号未核验） |
| flow_run/status/resume/list/send、dag_run/status/cancel/subplan_run、keeper_compose/learn/guard | D:\Codes\DSH动态流程引擎插件\spike\dsh-flow-plugin\index.js:38-40（createFlowTools/createDagTools/createToolGuard），注册于同文件 L2340-2344；dag_* 面有开关（L215「缺省 false」）；keeper 三件套在 lib/orch-tools.js（index.js:70,2285-2302） | profile package.json:22,47 |
| mroute_dispatch_plan / model_route_query / mroute_pick_model | D:\Codes\DSH小插件\plugin-mroute\lib\tool-dispatch-plan.js、tool-query.js、tool-pick-model.js（文件存在已确认；行号未逐行核验=UNKNOWN） | profile package.json:32,49 |
| session_search / session_event_* / session_trace / session_handoff | dsh-experimental-session-search（asar 内，见 docs/28 §1.3） | docs\28-workspace-tool-audit.md:65 |
| terminal_*（全局）、ralph、feishu_send、quota_refresh、ma_*、rsi_* | 各全局 bundle | docs\28-workspace-tool-audit.md:64-67 |

### 1.3 chief preset 与宿主约束

- chief preset 工具面（本仓 cordis.patch.yml:13-56）：persona + tool-fs + tool-fs-search + skill + web + todo + ask-user；**无 pwsh**、无 jobs/schedule、无 compaction（docs/28 §1.2/§6.1.3 残留风险）。全局 bundle 补齐 terminal_*/tree_*/flow_*/mroute_* 等。
- 宿主 subagent：`maxDepth: 5`（profile cordis.patch.yml:296-299）；personal-core dispatch 收紧为默认 2、上限 3（lib/tools/dispatch.js:24-25,162-169）。
- 子会话容量：宿主 `ACTIVATION_LIMIT_REACHED` 错误经 run.js:20 转译为「默认 8 个」——以报错文案自述为准（宿主实际数值未逐行核验，UNKNOWN）。
- 子会话继承父 preset（docs/28 §2.3，4 组数据交叉验证）：`assistant_run/dispatch` 派出的执行子会话也是 chief preset（startChild 显式 `agentPreset: 'chief'`，lib/tools/dispatch.js:385）→ **执行子会话没有 pwsh**，命令执行只有全局 terminal_*/cua_run_code（本会话实测：有 terminal_*、无 pwsh）。

### 1.4 值守 check 与投递

- check 闭集（lib/watch/checks.js:22-29）：fs-changed / git-dirty / job-failed / subagent-pending / goal-stale / schedule-due。单 check 5s 超时（L32）。
- 服务型 check 依赖 ctx.jobs/goals/schedule——**本插件 inject 列表没有这三个服务**（index.js:53-61），`serviceOf` 取不到 → job-failed/goal-stale/schedule-due 恒 miss（「服务不可用」，checks.js:204-276 + runner.js:94-105 注释）；subagent-pending 可用（subagents 已 inject），但只报「N 个子会话仍在运行」数量（checks.js:218-230），**无项目归属**。
- 命中投递到专用值守会话：优先复用已绑定会话，否则新建**顶层**会话于参谋长工作区（P7.12，runner.js:359-391）；预算：60s 心跳、每日唤醒 20、退避 60→900s、失败 5 次禁用（runner.js:32-35）；静默时段/指纹冷却 1800s/单 watcher 日上限 6（watch/tools.js:76-81）。
- 红线：自动路径只读，不写文件/不改配置/不对外发送（watch/tools.js:13-15）。

### 1.5 部署实际状态（「schema 写了」≠「当前可用」）

`C:\Users\sir_c\.dsh\profiles\desktop\cordis.patch.yml:1159-1450`（personal-core 实配）：

| 配置 | 代码默认 | 本机实配 | 效果 |
|---|---|---|---|
| assistant_workspace | D:\DSH助理（index.js:159-160） | D:\DSH助理（L1163） | 区域边界=该 cwd |
| allow_exec | false（config-schema.js:55） | **true**（L1412） | 参谋长区域可用 terminal_*（pwsh 仍因 preset 未挂而不可用） |
| session_send_enabled / confirm | true / false | true / false（L1413-1414） | 直接真投递、无需二次确认 |
| lan.enabled / allow_write | true / **false** | true / **true**+token（L1421-1430，token 为明文，建议改 token_ref） | LAN 写口可用 |
| watch.enabled | **false**（config-schema.js:152） | **true**，interval 60s（L1431-1434） | assistant_watch 已挂、心跳已跑 |
| activity_refresh_sec | 3600（config-schema.js:32） | 未覆盖=3600 | 每小时后台统计 |
| disabled_tools | [] | 68 个 ma_* + 6 个 rsi_*（L1168-1246） | 参谋长区域内隐藏 ma_*/rsi_* |
| agent-preset selectedDefault | — | **standard**（L1455；2026-12-11 审计时还是 chief，docs/28 §1.1） | 新顶层会话默认 standard；参谋长会话须在 D:\DSH助理 工作区开或手选 chief |

**本会话实测**（我是参谋长派出的 chief-preset 子会话，cwd=D:\Codes\dsh-personal-core）：assistant_* 核心 12 个在场；**assistant_session_list/read/send 不在**（root-only 门按设计生效）；terminal_*/cua_run_code 在场、pwsh 缺席；ma_*/rsi_* 在场（非参谋长区域，disabled_tools 不作用）。

---

## 2. 需求对照矩阵

判定口径：已支持=现有工具+当前部署直接可用；部分支持=能用但有结构性限制或需人工补位；不支持=无任何通道。

| # | 需求 | 判定 | 证据 | 说明 |
|---|---|---|---|---|
| a | 项目清单/目标/下一步/状态可维护 | **已支持** | project.js:28-47（9 action）；projects.js:87-131（add/update 闭集校验）；goal.js:36-59；聚焦段注入 persona.js:440-454 | 唯一缺口：无变更历史（见 i） |
| b | 发现并定位各项目「根会话」并按项目派活 | **部分支持** | session_list workspace 过滤 dialog.js:706-823（cwd 前缀匹配+parent_session_id 识别 root）；assistant_run 是**在参谋长自己树下新建子会话**（run.js:193-205，startChild parent=exec.agent），不是派给项目根会话 | 能「发现」，但项目册没有根会话 id 字段（projects.js:100-102 只有 last_session_id 指向参谋长 spawn 的子会话）；「按项目派活给根会话」要靠 session_send 手工组装，绑定关系不持久 |
| c | 向根会话/子会话派任务、追问、催办 | **部分支持** | 对根会话：session_send（60s/3 条、8000 字、代传标记 dialog.js:38-39,76-78）；对自己子会话：assistant_continue（run.js:262-271，**每项目只认 last_session_id 一个**，run.js:211-214 新派发覆盖）；跨树恢复兜底 run.js:91-128 | 桥工具仅 root 会话可用（assistant-scope.js:105-107，本会话实测缺失）→ 参谋长的分身不能替它催办；催办=重复 send（受 3/60s 限流），无优先级/催办语义 |
| d | 进度回收：在跑什么/跑到哪/卡住/完成/回执/项目级视图 | **部分支持** | activity 缓存（docs/40 §3：recent_session/last_activity_at/commit/dirty，小时级）；session_list running/live/updated_at（dialog.js:735-759）；session_read 读最近 30 轮判断卡点；send 返回带 pendingInput/target_waiting_input（dialog.js:611-613,688-693）；watch subagent-pending 报数量（checks.js:218-230）；参谋长自己 spawn 的子会话有完成回执（delivery:'parent'，dispatch.js:383） | **无统一项目级进度视图**：activity 只有最近会话标题，无任务状态/DoD/阻塞标记；项目根会话完成**没有回执机制**（不在参谋长树下）；「卡住」要靠 session_read 人工判读（只有 send 时顺带查 ask_user_question 悬置，dialog.js:353-372） |
| e | 验收与收口 | **部分支持** | tree_verify（dsh-tree-engine，self-report/artifact/command/llm-judge/composite/human 按 taskType 路由，工具 schema 自述；adversarial 模式）；assistant_continue 追问；chief 有 read/glob/grep 直查产出；dispatch 支持 output_schema（dispatch.js:146-160） | assistant_run/dispatch 默认不带 schema，回执是自然语言汇报；**验收结论不落项目册**（无 acceptance 字段/状态转换钩子）；tree_verify 只对树内 leaf 有效，管不到根会话产出 |
| f | 周期性巡检与督办 | **部分支持**（本部署已开） | watch 6 种 kind（checks.js:22-29）；默认关（index.js:390-393）但本机 watch.enabled=true（profile L1432）；预算/冷却/静默/日上限（§1.4） | job-failed/goal-stale/schedule-due **恒不可用**（服务未 inject，§1.4）；subagent-pending 无项目归属；命中只投值守会话，督办动作仍需人/参谋长接力（自动路径只读红线）；无「项目根会话产出变化」check |
| g | 预算/并发/模型路由 | **已支持（advisory）+硬限制明确** | mroute_dispatch_plan/model_route_query（外仓，schema 自述：monthly>voucher>prepaid、余额、能力档位、⚠ 沉底标注）；dispatch allowed_models 白名单（dispatch.js:228-230）、allow_cwd_roots（L289-327）、timeout 默认 900s（L26）；maxDepth 宿主 5/profile L299 vs 插件上限 3 | 并发上限≈8 子会话（run.js:20 错误文案自述，宿主实际值 UNKNOWN）→ 多项目并行时每项目 1-2 个常驻子会话即触顶；执行子会话 chief preset 无 pwsh（§1.3） |
| h | 跨机调度 | **已支持（本部署写口已开）** | lan.js:6 op；写门 L524-537（allow_write+token）；私网 only L60-105；prompt≤20000；A 侧限流 10 次/分（L36-37 注释）；watch 8s 轮询+429 退避 L630-652 | LAN 任务**与项目册零联动**：无 project 归属、无结构化回执（任务结果靠参谋长 watch 后人工搬运）；仅 HTTP 明文私网；token 明文存配置（建议 token_ref） |
| i | 审计与追溯 | **部分支持** | session-send.jsonl（sha256+长度，dialog.js:651-669）；watch events.jsonl（state.event 全程记录，runner.js:563-565,641-649）；宿主会话事件流（session_event_*/session_search，全局 bundle）；projects.json updated_at（projects.js:128）；tools_catalog 快照（index.js:584-611） | **项目册无变更历史**（谁何时改了 goal/status 无事件流）；assistant_run/continue 派发本身不写审计文件（只更新 last_* 字段）；activity 扫描只有 scanned_at 无扫描日志 |

---

## 3. 关键限制与风险

1. **单槽跟踪**：`ProjectStore` 每项目只有 `last_session_id/last_child_name/last_run_at` 三个内部字段（projects.js:100-102,121），`assistant_run` 每次派发**覆盖**旧值（run.js:210-215）——同项目并行多个子会话时，continue 只能续最新一个，之前的会话「失联」（还能用 session_read/send 找回，但项目册不记）。
2. **桥 root-only**：`canUseBridgeTools = isRootAgent`（assistant-scope.js:105-107）。参谋长自己（root）有桥；它派出的任何子会话（chief preset、有 parentSession）都没有——本会话实测缺失。「参谋长派分身去盯项目」这一层级化调度模式被结构性切断，只能全部会话读写集中在 root 参谋长一个会话里做（上下文压力集中在单会话）。
3. **进度视图断档**：activity 是「统计缓存」不是「任务账本」——只有最近会话标题/时间/提交/脏状态（docs/40 §3），不知道每个项目当前任务是否完成、验收是否通过、是否阻塞。值守的 subagent-pending 只给数字。
4. **完成回执只覆盖自己树下**：`delivery:'parent'`（dispatch.js:383）只对参谋长 spawn 的子会话生效；项目根会话（用户手开/树引擎开的 standard 会话）干完活不会自动通知参谋长。双向桥（根会话也有 session_send，因为它是 root）是唯一回执通道，但依赖任务书里**约定**回报纪律，无机制保证。
5. **限流与容量**：session_send 3 条/60s/目标（催办密集时受限）；子会话并发≈8；dispatch timeout 900s 到点 dispose 不改 ok（长任务被杀后结果丢失，dispatch.js:399-410）。
6. **值守三 check 形同虚设**：jobs/goals/schedule 未 inject（§1.4），goal-stale 恰是「项目停滞督办」最需要的 check，当前不可用。
7. **chief preset 无 compaction**（docs/28 §6.1.3）：参谋长 root 会话长期当总调度台，上下文膨胀无自动压缩；虽有 session_handoff（全局 bundle）可交棒。
8. **人设与实际权限漂移**：persona 写「没有 Shell」（本仓 cordis.patch.yml:29），但本机 allow_exec=true + 全局 terminal bundle 使参谋长实际可跑命令；fs guard 只拦参谋长区域的写路径（index.js:497-521）。边界靠约定而非硬隔离，风险是参谋长「忍不住自己干活」。
9. **多宿主写 projects.json 无锁**（docs/40 §4）：单宿主单进程假设；LAN 多机同时派发并写各自 home 的项目册互不相干（数据不汇聚）。

---

## 4. 缺口清单（现在能做 / 要人补位 / 必须新增改造）

**现在就能做（零改动）**：
- 项目台账维护、每项目派 1 个执行子会话并续聊、向任意根会话双向传话、小时级动态缓存、值守 fs/git/子会话数巡检、mroute 选型、LAN 派活。

**要人手动补位（现状可用但费人）**：
- 根会话绑定：靠参谋长记在项目记忆/任务书里（assistant_remember scope=project 存根会话 id）；
- 多子会话并行：靠 session_list+session_read 手工找回旧会话；
- 验收落账：靠参谋长把结论写进 goal/next/status 文本；
- 项目根会话回执：靠任务书约定「完成后 session_send 回报参谋长」；
- 停滞督办：靠值守会话里的人（或参谋长下一轮）看到 fs/git 无变化后人工催。

**必须新增/改造（工具、字段、数据结构）**：
1. 项目册数据结构：根会话绑定 + 多子会话数组 + 进度/验收字段；
2. 桥工具授权下放（depth/白名单受控）；
3. 值守 check 的服务接线与项目归属；
4. 项目变更事件流（journal）；
5. LAN 任务↔项目册联动。

---

## 5. 最小需求清单（P0/P1/P2）

### P0（试点前/试点中就要落，改动都很小）

| # | 需求 | 落点（建议） | 验收 |
|---|---|---|---|
| P0-1 | 项目绑定根会话 | `projects.js` add/update 白名单加 `root_session_id`；`assistant_project` schema 加 `root_session_id` 参数（update/set_root）；list 行显示 | update 后 list 可见；未绑定时空 |
| P0-2 | 每项目多子会话跟踪 | `ProjectStore` 内部字段改 `sessions: [{id,name,created_at,last_run_at}]`（读侧兼容旧 last_session_id；写入 append 不覆盖）；`assistant_run` 追加；`assistant_continue` 加可选 `session` 参数（缺省=最新） | 同项目两次 run 后 continue 可指定任一 |
| P0-3 | 项目级进度摘要 | `assistant_brief` / `project list` 行尾聚合：`sessions` 数 + 最近会话标题 + goal/next + status（全部来自现有字段，P0 只做聚合展示）；值守简报同款 | brief 一屏看全部项目的「目标/下一步/状态/活跃会话数」 |
| P0-4 | 试点 SOP（流程资产，非代码） | 本文档 §7 固化为参谋长工作区 runbook（专属技能 assistant_skill） | 参谋长按 runbook 跑 2 周并回报卡点 |

### P1（试点反馈后落）

| # | 需求 | 落点 |
|---|---|---|
| P1-1 | 分身盯梢（桥下放） | `dialogWhen` 放宽：root 会话可显式授权自己 spawn 的某子会话获得 `assistant_session_read`（只读、限频）；写 send 仍 root-only |
| P1-2 | 值守补能 | inject jobs/goals/schedule 或把 goal-stale 改读项目册（goal/next 的 updated_at，已在本插件数据内，零宿主依赖——**推荐**）；subagent-pending evidence 带项目归属（用 sessions[] 映射） |
| P1-3 | 根会话产出回执 | watch 新 kind `project-activity`：命中条件=绑定根会话的 updated_at 变化且 goal 未变（提示「根会话有新动作，去 session_read 验收」） |
| P1-4 | 验收落账 | `assistant_project` update 支持 `acceptance`（自由文本+时间戳+证据引用）；status=done 前置校验 acceptance 非空（可配置） |
| P1-5 | 容量与超时 | dispatch timeout 对长任务默认 3600；文档化「并发 8，用 continue 复用」；评估宿主 ACTIVATION_LIMIT 调参 |

### P2（规模化再做）

| # | 需求 | 落点 |
|---|---|---|
| P2-1 | 项目变更历史 | projects 变更写 append-only journal（$DSH_HOME\personal-core\projects-events.jsonl），新 action `history` |
| P2-2 | LAN 联动 | submit task 支持 `project` 字段；A 侧任务终态回流时写入 activity/简报 |
| P2-3 | preset 治理 | chief preset 补 compaction 组；评估新增 `chief-exec` preset（chief+pwsh）给执行子会话；修正 persona「没有 Shell」与 allow_exec=true 的漂移 |
| P2-4 | 总调度面板 | 值守会话简报升级为每日固定格式「三行/项目：进展/阻塞/下一步」（纯 prompt/技能改造即可，无新工具） |

---

## 6. 试点方案（2-3 个项目验证「参谋长只派活+跟踪，根会话带团队干」）

**选项目**：建议 2 个代码项目（如 dsh-personal-core、dsh-tree-harness 或 RSI）+ 1 个非代码项目（用户的商业项目目录）。

**准备（一次性，约 15 分钟）**：
1. 参谋长（D:\DSH助理 的 chief root 会话）：`assistant_project add/focus` 登记三项目；`assistant_goal set` 写目标+下一步。
2. 每项目开一个**根会话**：在项目工作区新开会话（当前 selectedDefault=standard，正好带 pwsh 能带团队干重活）；参谋长 `assistant_session_list workspace=<项目路径>` 确认 id（parent_session_id 为空=根）。
3. 把根会话 id 记进项目（试点期用 `assistant_remember scope=project text="根会话=session-xxx"`，P0-1 落地后改字段）。

**运转循环（每项目）**：
1. **派活**：参谋长 `assistant_session_send` 给根会话发任务书（≤8000 字）：目标、验收标准、产出路径、**回报纪律**（完成后用你自己的 assistant_session_send 回报参谋长会话 <id>，一段话+证据路径；有阻塞先回报再等指示）。注意 60s/3 条限流，一条任务书写全。
2. **跟踪**：值守加两条 watcher/项目：`fs-changed`+`git-dirty`（target=项目根，interval 300s）；参谋长每轮对话开场 `assistant_brief` 看三项目 activity；需要细节时 `assistant_session_read <根会话>` 读最近 10 轮。
3. **催办**：根会话超过约定窗口无回执且 activity 无变化 → `session_read` 确认在干嘛 → `session_send` 催（或问用户是否换人/换方案）。
4. **验收**：读产出文件（read/glob/grep）+ 根会话回执；通过则 `assistant_project update status/next` + `assistant_remember scope=project` 落结论；不通过则 session_send 退回。
5. **重活分流**：单项目内大段实现可让根会话自己用它的 subagent/树（它有完整工具面），参谋长不越级；跨机任务用 `assistant_lan submit`。

**试点判定标准（跑 1-2 周）**：
- 每项目至少完成 1 个「派活→回执→验收→落账」闭环；
- 参谋长会话不出现自己 read 大段代码/写代码的行为（只在验收时读关键文件）；
- 记录卡点：限流是否够用、activity 小时延迟是否误事、根会话回报纪律执行率、并发是否触顶——作为 P1 优先级输入。

**已知试点风险**：根会话回报靠约定无机制保证（P1-3 补）；参谋长单会话承载三项目上下文（chief 无 compaction，注意 session_handoff 交棒）；session_read 对子会话需 durable parent（根会话不是子会话，无此问题）。

---

## 7. 证据索引（本文引用的文件）

- 本仓（=部署版）：index.js / lib/assistant-scope.js / lib/projects.js / lib/persona.js / lib/config-schema.js / lib/tools/{project,goal,run,dispatch,dialog,brief,lan}.js / lib/watch/{tools,checks,runner}.js——行号见正文。
- 部署配置：C:\Users\sir_c\.dsh\profiles\desktop\cordis.patch.yml:1159-1455、同目录 package.json:6-60、node_modules\@local\dsh-personal-core →（实测解析）D:\Codes\dsh-personal-core。
- 外仓：D:\Codes\dsh-tree-harness\packages\dsh-tree-engine\index.js:566-993；D:\Codes\DSH动态流程引擎插件\spike\dsh-flow-plugin\index.js:38-40,215,2340-2344；D:\Codes\DSH小插件\plugin-mroute\lib\tool-*.js（行号未核验）。
- 设计文档：docs/40-project-activity-stat.md（P7.14 activity）、docs/28-workspace-tool-audit.md（preset/bundle/工具面全图、2026-12-11）、docs/27-g1-dialog.md（双向桥）。
- 实测：本会话（参谋长派出的 chief 子会话）工具面自检——assistant_session_* 缺席、pwsh 缺席、terminal_*/ma_*/rsi_* 在场。

*本报告由只读分析会话生成，唯一写入 = 本文件。*
