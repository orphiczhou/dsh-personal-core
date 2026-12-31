# personal-core — 冷静参谋长（P2.1 纯 host 内核）

DSH 里的「有记忆、有立场、有目标取向」的个人助手内核。它不替代模型，也不接管宿主；它把**项目册**、**目标/下一步**、**跨项目派发**和**长期记忆**拼成可日用的最小闭环。P2.1 起浮窗/聊天/`assistant_ui` 已删除（orb 融合计划，见 `docs/09-orb-fusion-plan.md` §4 P2.1）——本插件现在是**纯 host 内核**，Electron 壳与聊天界面由 orb 融合版承载；`lib/voice/` 注入器保留供 orb 复用。

- 版本：`0.9.50-p7.31`（P7.31 = 项目 goal/next 字段级更新时间（`goal_updated_at`/`next_updated_at`，旧册回退 `updated_at`），brief/list 与聚焦块对 >7 天未更新的字段标「⚠ MM-DD 更新，可能过期」；回复规约要求 `next` 完成后改写/清空；P7.30 = `assistant_session_send` 增 `kind: dispatch|report`：派活传 `dispatch` 才登记自动回执，回报/通知缺省 `report` 不登记并把对方派给我的活标为已回复——反向登记只在显式 dispatch 时发生；返回体带 `receipt{kind,state,note}`、审计记 kind；P7.29 = 参谋长聚焦块治理：只留滚动态（激活项目 4 行 + **在途派活**（来自回执账本 `session-receipts.json`，记录时顺带存目标标题）+ **项目动态**（P7.23 缓存里 ≤5 分钟/≤1 小时有动态的 top-3，粗粒度桶避免每步重注入）），固定路由说明移入回复规约单次注入，总长 ≤1000 字；修「激活项目：undefined」；P7.28 = 自动回执误投修复（2026-12-31 复盘 docs/66）：显式回报改为「标记已回复」不再删除 pending（重载/多次回报仍识别为回复，不反向登记）；回执只在目标会话「本回合确实消费了来源消息」时发出，消费后 30 分钟尾窗内的后续回合仍可回执，超过尾窗或 8 条上限即丢弃 pending——参谋长面向用户/第三方会话的回合收尾不再被发给无关会话；无法判定回合范围（无 turn 标注/快照无 user/message）时 fail-closed 不发；P7.27 = 自动回执：待回执落盘 `session-receipts.json` 跨热重载/重启不丢、`assistant_session_send` 裸 UUID 自动补 `session-` 前缀、错误回合由 `session/event turn/end` 兜底；P7.26 = 会话列表归档按 root 链隐藏：已归档 root 的 subagent 后代不再出现在 `assistant_session_list`；P7.25 = 浮窗项目动态：旧 staff 快照补拉 + 侧栏打开期间每分钟刷新（修「活跃项目颜色点全灰」）；P7.24 = 自动回执语义修复（纯确认/空文本/无工具调用不再当完成；收到任务直接开工规则）+ 浮窗批量语音输入布局修复（语音按钮封顶 72px）；P7.23 = 项目动态分级刷新 + 短期目标：新增 `activity_refresh_active_sec`（默认 300s；0=关闭活跃加速；活跃或近 10 分钟有活动的项目按 5 分钟刷新，其余保持 1 小时；每 tick 只读一次会话元数据、串行、不阻塞）；项目新增 `short_goal`/`short_goal_updated_at`，`assistant_project update short_goal=…` 写入（空串清除、≤200 字），`assistant_project list`/`assistant_brief` 第 2 行显示、>24h 标 stale；参谋长回复规约与 OPERATING 要求派活或收口后顺手更新；详见 docs/59-p7.23-activity-tiering-short-goal.md。0.9.41-p7.22 = 独立子会话审计加固（glm-5.4/glm-5.3/glm-5.3-flash/qwen3.8-flash）：参谋长工作区的 dispatch/run 改为**必须显式 purpose**（readonly|audit|redteam|briefing），不再靠关键词；自动回执与 session_send 共用 60s/3 限流并写审计；assistant_continue 仅 chief root、未登记 UUID 仅当前参谋长直接下级、跨树恢复带来源标记；assistant_session_new 登记自动回执、受 session_send_enabled 约束、禁 preset=chief、失败也审计、模型先经 isModelInCatalog；bundle-v2 镜像补齐 assistant-scope 并由 verify-parity 守护；上下文护栏同档稳压且区分 root/子会话提示；详见 docs/60-independent-audit-disposition.md。0.9.40-p7.21 = 参谋长新增 `assistant_session_new`：仅 chief root 可调，在项目册登记项目的目标工作区新建顶层 root（`sessionController.create`，默认 preset=standard）并发出带来源标记的首条任务书；可选 provider/model/reasoning_effort（创建前经宿主 `llm.resolveCallConfig` 校验，只作用于本会话），`bind=true` 时在首条消息被接受后才把项目册根会话换绑到新会话（旧根 handed_off、历史保留，默认不改册）；非 chief/子会话/未知项目/宿主不可用 fail-closed，详见 `docs/58-p7.21-root-session-create.md`。0.9.39-p7.20 = P0 改进：**P0-1** 参谋长工作区把项目实现/修复/调研派给子会话时 `E_ROUTE` 拦截并指回项目根会话，聚焦块带当前根会话；**P0-2** `assistant_session_send` 投递后自动回执（目标 `agent/turn-stopping` 时自动回发来源会话），子会话目标走 `subagents.sendMessage`，`assistant_continue` 支持 `assistant_dispatch` 子会话 UUID，应答回执去重；**P0-3** 上下文水位自动护栏（宿主 `tokenMeter` 读数 ≥50% 提醒、≥65% 强制交棒提示，section 8997）；详见 `docs/55-p0-routing-receipt-context.md`。0.9.38-p7.19 = 附件简报规则升级：给人看的简报/汇报附件一律用单文件交互式 HTML（沿用 `html-explainer` 技能/既有案例风格，派子会话完成，参谋长验收后再发链接）；MD 只用于记录备案、事实源和 agent 会话交互。`CHIEF_STYLE_BLOCK`、`OPERATING.md` 与参谋长工作区 `AGENTS.md` 同步，详见 `docs/54-chief-html-briefing.md`。0.9.37-p7.18 = 参谋长回复再收紧：整条回复 ≤3 句/约 120 字/最多说 3 件事（结论可兼第一件事）；无论多少项目或回报都不许加长，只挑最重要的最多 3 件；详细内容写进当前工作区报告/附件文件留痕（参谋长工作区默认 `reports/` 或 `briefings/`），回复只给 1–2 个标准 Markdown 文件链接（`[名称](D:/绝对路径/文件名.md)`，不加尖括号、不放代码块），链接前先确认文件真实存在或写入成功；硬规约移到 personal-core 各段最后（style order 8995）；详见 `docs/53-chief-reply-tighten.md`。0.9.36-p7.17 = 参谋长提示词硬规约：经理/team leader/子会话回报不得原文转发，先提炼为一句结论+最多 3 条重点，总长 ≤3 句/约 120 字、语音 1–2 句；身份块去重；chief 预设接入 `dsh-agent-instructions` 以真正加载 `D:\DSH助理\AGENTS.md`；详见 `docs/52-chief-prompt-and-md-chain.md`。0.9.35-p7.16 = 语音连续合并修复：助手思考阶段 `interject` 话音继续并入合并缓冲、VAD/ASR 在途暂停 quiet 与 `maxWait` 不切半句；右 Ctrl 微信语音按住恢复为独立全局手势，独立语音对话热键不受影响，见 `docs/51-voice-merge-hotkey-fix.md`。0.9.34-p7.15 = 适配 DSH 0.4.0-rc.1：`engines.dsh` / `dsh.engines.dsh` 改为 `^0.4.0-rc.1`、peer 同步 `>=0.4.0-rc.1 <0.5.0-0`；`Workspace.path` 移除改读 `workspaceRegistry.environments.mainDirectory(defaultEnvironmentId)`；设置页客户端关联服务键改 `remote:settings` / `remote:credentials`；详见 `docs/50-dsh-0.4-upgrade.md`。此前 0.9.33-p7.14.1 = 修复浮窗「上下文 xx%」与主窗口口径不一致：浮窗改读宿主 token-meter 的 contextPressure 投影（与 Web GUI ContextMeter 同源），提示侧含 cacheReadTokens、优先 projectedTokens、整数百分比封顶 100，见 `docs/47-float-context-usage-fix.md`。P7.14 = 项目动态后台统计：`activity_refresh_sec` 默认 3600、0 关闭；扫描结果写项目册 `activity` 缓存；`assistant_project list` / `assistant_brief` 只读缓存；`refresh_activity` 手动刷新，见 `docs/40-project-activity-stat.md`。此前：P2.1 去 UI + P2.4 写 guard；P2.2 球融合；P2.3 工作区/会话面板；P2.4 搜索/折叠/时间；P2.5 按工作区新建会话 + 快照缓存；P2.6 会话行两行元信息 + 折叠 CSS 真缺陷 + 快照预热；P3.2 思考块 3 行折叠预览，见 `docs/16-p4-think-fold.md`；P4 六项见 `docs/17-p4-plan.md`；0.9.2-p4.3 = 会话列表隐藏已归档会话，见 `docs/fix-2026-12-09-archived-sessions.md`；0.9.3-p4.4 = 浮窗只列参谋长工作区会话、行点击切换（watermark 重放修复）、上下文百分比、移除额度入口，见 `docs/24-p5-session-list.md`；0.9.4-p6.1（P6）= 语音五项修复 + 界面九项整改（停止按钮入 composer、上下文圆环、钉住黏性、模型下拉外点收起、按钮圆角统一、关闭圈选手柄），见 `docs/25-p6-ui-voice.md`；0.9.5-p6.2 = 设置页「工具开关」（初版，13 个 `assistant_*`）+ 修复「指挥官」预设因 `tool-fs-search` 缺 `sampleOverCapGlobResults` 导致的加载失败，见 `docs/25` §5；0.9.6-p6.3 = P6.3 五项界面/语音修复（上下文百分比回到顶栏第一行、字体药丸贴合、思考中保留语音+停止按钮、手钉不再被宿主空闲解除、右 Alt 不再激活原生菜单/劫持键盘），见 `docs/26-p6.3-ui-voice-fixes.md`；0.9.9-p6.6 = 工具开关覆盖真实工具面（168 项 11 组 + 搜索，host 扫描 `tools_catalog`、chief 会话 `tools.restrict` 生效；修 HMR 事务内定时写配置失败），见 `docs/26` §6；0.9.32-p7.13.1 = 修复 DSH 0.3.0 鉴权层导致 helper→host 全部 401（语音/会话/用量/头像），见 `docs/32-p7.13.1-helper-auth-401.md`）
- 0.9.33-p7.14.1 = 修复浮窗「上下文 xx%」与 DSH Web GUI 主窗口显示不一致（用户 2026-12-27 报障）：浮窗 `readSessionUsage` 原口径 `inputTokens + cacheWriteTokens` 漏 cacheReadTokens（DeepSeek 前缀缓存主力桶），一位小数不封顶；现优先读宿主 `sessionProjections` 的 `contextPressure` wire view（与主窗口 ContextMeter 同源同值），降级路径同公式，见 `docs/47-float-context-usage-fix.md`
- 0.9.33-p7.14 = 项目动态后台统计（独立定时器、默认每小时；缓存写入 `projects.json` 的 `activity`；list/brief 不现场扫描；`assistant_project action=refresh_activity` 手动刷新），见 `docs/40-project-activity-stat.md`
- 0.9.32-p7.13.1 = 修复 DSH 0.3.0 鉴权层导致 helper→host 全部 401（语音、会话/项目抽屉、上下文用量、头像/附件均受影响）：路由级 auth 对 helper token 放行，见 `docs/32-p7.13.1-helper-auth-401.md`
- 宿主：DeepSeek Harness 0.2.2-rc.5+
- 状态：**P0 已验收**；P1.0/P1.2 浮窗已交付并随后在 P2.1 下线（历史验收文档保留）；**P2.1 去 UI 化完成**；**P2.4 写 guard 已实现**（默认开，可用 `fs_guard_writes: false` 关）；**P4 六项已交付**；**P7.1（0.9.15-p7.1）**：跨会话对话桥（read/send，双向、dry-run 默认、审计+限流+来源标记，作用域仅参谋长/对端根会话，见他处会受限的执行开关不再跨区）——`npm run check` exit 0、`selfcheck 247/247` 全绿（P4 审计修复见 `docs/17-p4-plan.md` §9.1；浮窗会话列表改造见 `docs/24-p5-session-list.md`；跨会话桥见 `docs/27-g1-dialog.md`）
- 设计：`docs/00-design.md`；验收：`docs/01-p0-acceptance.md`、`docs/02-p1-ui-acceptance.md`；P1.2 计划：`docs/05-p1.2-plan.md`；orb 融合：`docs/09-orb-fusion-plan.md`；会话面板与「+」新建：`docs/12-p2.4-session-pane.md`；P4 思考块折叠：`docs/16-p4-think-fold.md`；浮窗会话列表/上下文百分比：`docs/24-p5-session-list.md`；P6 界面与语音：`docs/25-p6-ui-voice.md`；项目级总调度需求/试点 SOP：`docs/42-chief-dispatch-requirements.md`、`docs/44-chief-dispatch-pilot-sop.md`
- 设置页命名空间修复：`docs/fix-2026-12-07-settings-namespace.md`；会话列表隐藏已归档会话：`docs/fix-2026-12-09-archived-sessions.md`

## 它是什么

一个 **在 `D:\DSH助理` 工作区生效** 的参谋长人格 + 十四个工具（值守默认关闭时活树 13 个，开启 watch 后 14 个；跨会话桥 `read/send/list` 另列）：

| 工具 | 用途 |
|---|---|
| `assistant_project` | 项目册：list / add / focus / update / remove / refresh_activity；list 合并展示 DSH 工作区并只读项目动态缓存（不现场扫描），refresh_activity 显式刷新缓存；每项目 3 行聚合状态/短期目标/目标/下一步/当前根会话+接棒链/活跃子会话/动态；`update` 支持 `root_session_id`（可选 `handoff_from`）绑定/换绑根会话并保留历史，`short_goal` 写短期目标（≤200 字，空串清除，自动更新时间，>24h 在 list/brief 标 stale） |
| `assistant_goal` | 给项目设目标与下一步（set / show / clear） |
| `assistant_dispatch` | 跨项目派发子会话（模型/权限/隔离由配置约束） |
| `assistant_run` | 在项目目录派一个执行子会话（spawn，cwd=项目路径）；每次派发追加到项目 `sessions[]`，不覆盖旧子会话，旧 `last_session_id` 标量保留为最新镜像 |
| `assistant_continue` | 给该项目子会话续聊：缺省取最新派发的子会话（兼容旧行为），可选 `session=<id或唯一name>` 指定任一旧子会话；跨树恢复同样按指定目标 |
| `assistant_session_new` | 参谋长专属（chief root）：在项目册登记项目的目标工作区新建顶层根会话，并发出带来源标记的首条任务书；默认 preset=standard（禁止 chief 递归），可选 provider/model/reasoning_effort（创建前校验模型目录）；受 `session_send_enabled` 约束，首条成功后登记自动回执；默认不改项目册，`bind=true` 在首条消息接受后换绑根会话（旧根 handed_off、历史保留）；失败带 session_id 并写审计 |
| `assistant_remember` | 记事实/偏好/决定/立场（默认 candidate，`confirm=true` 才进「已确认记忆」；同时写当日 daily） |
| `assistant_recall` | 关键词 + 时间衰减检索记忆 |
| `assistant_brief` | 一屏看：当前聚焦、项目清单（每项目 3 行：状态/目标/下一步/当前根会话+接棒数/活跃子会话数/最近动态缓存摘要，只读不现场扫描）、记忆统计、人设文件状态、资源提示 |
| `assistant_skill` | 技能管理：list / create / update / read / confirm / reject / delete（内容变更回落 pending） |
| `assistant_skill_index` | 返回技能索引（name + 描述 + status） |
| `assistant_skill_run` | 运行已确认技能目录内的脚本（`confirm:true` + `confirmed` + realpath 目录内 + 超时 5–120s + 审计行） |
| `assistant_watch` | 值守 watcher：文件变化 / 任务失败 / 子会话 / goal / 计划巡检 |
| `assistant_lan` | 局域网调度只读转发（health / status / workers / tasks） |

（P2.1 前 `assistant_ui` 曾提供独立浮窗 show/hide/status，已删除。）

身份注入是**条件式**的：只有有效 cwd 等于 `assistant_workspace`（缺省 `D:\DSH助理`）的会话才注入；普通项目会话只共享工具，不会被参谋长的立场/记忆污染。

## 安装

插件已以 `@local/dsh-personal-core` link 方式装入 desktop profile：

```powershell
# 源码目录
D:\Codes\dsh-personal-core

# profile 安装形态（bundle + junction）
C:\Users\sir_c\.dsh\profiles\desktop\node_modules\@local\dsh-personal-core
```

首次启动会自动创建：

```
C:\Users\sir_c\.dsh\personal-core\
  persona\SOUL.md          # 立场与风格
  persona\IDENTITY.md      # 身份
  persona\RELATIONSHIP.md  # 与用户的关系
  projects.json            # 项目册
  memory.jsonl             # 记忆（append-only）
```

人设文件可直接改；插件只在缺失时写默认，不覆盖用户改动。

## 浮窗已下线（P2.1）

P1.0/P1.2 的独立 Electron 浮窗、浮球、托盘与 `assistant_ui` 工具已按 orb 融合计划（`docs/09-orb-fusion-plan.md` §4 P2.1）删除：不再启动任何 Electron，全机单球由 orb helper 承载。历史设计与验收记录见 `docs/02-p1-ui-acceptance.md`、`docs/05-p1.2-plan.md`。`lib/voice/`（injector.js / injector.ps1 / voice-gesture.js）保留，供 orb 融合版做语音输入。

> 设置页可见性依赖 Config 至少一个 `.volatile()` 字段；新增设置字段时不要全用普通字段，否则 `dsh-settings.describe()` 不会收录该命名空间。

## 用法

1. 在 DSH 里打开 `D:\DSH助理`（参谋长工作区）新建会话。
2. 系统提示会自动带：身份、立场、关系、当前聚焦、已确认记忆。
3. 常用流程：

```text
assistant_project add path=D:\Codes\某项目 title=某项目
assistant_goal set project=某项目 goal="..." next="..."
assistant_run project=某项目 task="只读检查 X，回报结论与证据"
assistant_brief
assistant_remember text="用户偏好：先结论后依据" confirm=false
assistant_recall query="偏好"
```

4. 子会话完成会自动回到参谋长会话；同一参谋长会话内可用 `assistant_continue` 续聊。

## 设计边界（P0）

- **不做**宿主 goal 注入：`ctx.goals` 是会话级，项目目标存在项目册。
- **不做**额度 HTTP：`assistant_brief` 只给资源提示句；实时余额用 `quota_refresh` / `mroute_dispatch_plan`。
- **不做**向量检索：召回是关键词 + 时间衰减，宁缺勿滥。
- **跨参谋长会话续聊有限制**：`ctx.subagents.sendMessage` 只允许同一棵 subagent 树；换一个参谋长会话后，对旧会话创建的子会话续聊会报「不是当前参谋长会话创建的」。P1 用 `ctx.agents.resume` 兜底。
- 普通项目会话不注入参谋长人格，只共享项目册/记忆工具。

## 自检

```powershell
cd D:\Codes\dsh-personal-core
npm.cmd run check            # node --check 全部保留文件
node --test selfcheck/*.test.mjs   # 413/413（P7.31 实测，2026-12-31；含 P7.28–P7.31 回执范围/fail-closed/只queue/in-flight/混合回合/聚焦块/kind/goal-next 陈旧标记 13 条）
```

## 目录

```
plugin-personal-core/
  index.js                 # 插件入口：inject / Config / apply
  cordis.patch.yml         # bundle 声明
  lib/
    config-schema.js       # Config（assistant_workspace / identity_scope / memory_boot_chars / activity_refresh_sec / activity_refresh_active_sec）
    paths.js               # $DSH_HOME/personal-core 路径 + 原子写
    workspace-path.js      # DSH 0.4 Workspace 主目录解析（environments.mainDirectory）
    projects.js            # 项目册存储
    activity.js            # 项目动态后台统计（定时/手动扫描、缓存写回、失败降级）
    memory.js              # 记忆存储 + boot 块 + 召回评分
    persona.js             # 人设读取 / 身份块 / 聚焦块 / 记忆块
    assistant-scope.js     # 有效 cwd 判定（workingDirectory 投影优先）
    tools/                 # assistant_* 工具（核心 9，含 session-new + 技能 3 + 值守 1 + LAN 1）
    voice/                 # 语音注入器（injector.js / injector.ps1 / voice-gesture.js，供 orb 复用）
  persona/                 # 默认人设（首次复制到 $DSH_HOME）
  selfcheck/               # node:test
  docs/
    00-design.md
    01-p0-acceptance.md
    02-p1-ui-acceptance.md
    05-p1.2-plan.md
    fix-2026-12-07-settings-namespace.md
    briefs/
    50-dsh-0.4-upgrade.md  # DSH 0.4.0-rc.1 兼容修复记录
  files 清单只含运行面（tmp/ 与测试不发布）
```

## 原生依赖与源码安装注意

本插件的语音面（`lib/voice/`，供 orb 融合版复用）涉及原生模块：`koffi`（FFI）、`node-cpal`（音频采集）、`sherpa-onnx-node`（本地 ASR）。从源码安装（`dsh plugin add github:...`）在 pnpm 11 下可能遇到两个已知点：

- 需要构建脚本的原生依赖会触发 `ERR_PNPM_IGNORED_BUILDS`，并且会卡住**该 profile 后续所有** `dsh plugin add`（不限于本包）。解法是在 profile 的 `pnpm-workspace.yaml` 加 `allowBuilds: { koffi: true, node-cpal: true, sherpa-onnx-node: true }`（pnpm 11 已弃用 `onlyBuiltDependencies`）。
- 不装语音依赖不影响核心功能：项目册 / 记忆 / 值守 / 跨会话桥等纯 JS 路径照常工作，语音入口会降级提示。

## 许可

MIT。插件自研；调研参考 DeepSeek 官方 superagent prototype、droy、dsh-world、dsh-living 等公开项目，仅借鉴设计，不复制实现。
