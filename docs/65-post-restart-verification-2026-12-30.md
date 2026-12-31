# 65 · 2026-12-30 再次重启后实测核验

> 时间：2026-12-30 08:10–08:25（Asia/Shanghai），追加回执/模型核查 13:26–13:40｜原重启核验时 live `0.9.44-p7.25` → 08:13 热重载 `0.9.45-p7.26`；追加的 `0.9.46-p7.27` 仅在**工作树**（检查 402/402），**未再热重载**
> 关联：[docs/61](61-full-runtime-verification-2026-12-29.md)、[docs/62](62-p7.24-receipt-semantics-and-composer-layout.md)、[docs/63](63-p7.25-activity-color-stale-snapshot.md)、[docs/64](64-session-cleanup-2026-12-29.md)

## 0. 结论（逐项）

| # | 项目 | 状态 | 摘要 |
|---:|---|---|---|
| 1 | 归档数据保住 | **PASS** | `workspace.json` `archivedSessionIds` = **628**（唯一、后端重载后仍在）；备份前 70 → 昨日追加 555 → 另有 3 条精确匹配项被追加（现 628） |
| 2 | `assistant_session_list` 过滤 root | **PASS** | 归档 root `session-df9a35ed…` 精确查询返回 0；主 sidebar 数据源为同一 workspaceRegistry 内存集合（628） |
| 3 | `assistant_session_list` 过滤 subagent 后代 | **PASS（修复后）** | 重启后首次 count=179（6 root+173 subagent）；发现只过滤自身 id 漏掉已归档 root 的 173 个 subagent 中的 48 个。P7.26 沿 parent 链隐藏后代并热重载后，归档 root 的子会话 `67d31712…` 返回 0；count 降为 131 = 6 未归档 root（5 保留 + 1 空白新会话）+ 125 个仅属于保留 root（`session-9a7386f5…` 等）的 subagent |
| 4 | 侧栏/浮窗隐藏 | **PASS（代码/数据路径）** | DSH 侧栏直接读 workspaceRegistry（已加载 628 归档）；personal-core staff snapshot 对 root 按 `archivedSessionIdSet(ctx)` 过滤，不展示 subagent；受 CUA 授权超时限制，未直接截取真实浮窗画面 |
| 5 | P7.24 自动回执语义（live） | **PASS** | 对临时根 `session-3f22b89f…` 投递「只回复：收到」（00:16:19.467Z），目标 00:16:25.259Z 只回「收到」无工具；00:16:25.268Z 回执标题为「未开工/未完成（需继续跟进）」且正文明确「不要当作完成；请来源会话继续跟进」；审计 `auto_receipt:true`、text_len 166 |
| 6 | 浮窗批量语音输入布局 | **PASS（真渲染探针）** | `composer-probe` `layoutOk:true`：空→长文本 composer/prompt 72→132，两语音按钮恒 72，paddingLeft 恒 162，正文可用宽恒 107；截图/报告在 `tmp/verify-20261230/composer/`。helper 于 08:13:12 重启并加载修复后的 `shell.js`（mtime 12-29 20:53） |
| 7 | 活跃度颜色点 | **PASS（真渲染探针 + 实时数据）** | 00:14:40Z `projects.json` 27 项目：active 1（p_3865cfe1，last 00:12:56Z，scanned 00:13:11Z）/ idle 26；`render-probe` 真实 27 行、4 项图例，active 圆点计算样式 `rgb(85, 201, 143)` 绿、badge「正在活跃」、time「1 分钟前」，不再全灰。截图/报告 `tmp/verify-20261230/render/` |

**FAIL = 0**（上述 7 项）；仍有 4 项运行态未验证，见 §4。

## 1. 归档实测细节（含 P7.26 修复）

- 重启后磁盘 `C:\Users\sir_c\.dsh\storages\workspace.json`（mtime 2026-12-29T23:27:31.869Z）中 `archivedSessionIds` **628** 条、无重复；保留的 `session-9a7386f5…`、`session-d91a26f9…` 不在集合中；我们追加的 555 条仍在。相较昨日 625 的 3 条新增是 `session-081ccc2e…`、`25b32c59…`、`session-887b8cd1…`（应为后续由宿主/参谋长归档的精确匹配项）；仅 `2c6f0989…` 仍未归档。
- 首次重启后（0.9.44-p7.25）：`assistant_session_list workspace=D:\DSH助理 limit=50` 返回 **count=179**。缓存口径拆解：DSH助理根会话 230 条 = 已归档 root 51 + 未归档 root 6 + 未归档 subagent 173。6 个未归档 root 是 5 个保留会话（9a7386f5、d91a26f9、d19e969c、77a896c1、2d0c763d）+ 1 个 23:27:31Z 自动创建的空会话 `session-eba657a5…`（`blank:true`，无 prompt，不算 5 个实质会话）。
- **根因（漏 subagent）**：`lib/tools/dialog.js` 的 `assistant_session_list` 原来只做 `!archived.has(row.session_id)`。`archivedSessionIds` 只包含 51 个被归档 root 的 id，subagent 自身 id 不在集合，故它们仍被列出（即使父 root 已归档）。不是“新位置”，磁盘掉重启后内存读取是正常的 628。
- **P7.26 修复**：在同文件新增 `rowById` + `hiddenMemo`，对每个 row 沿 `parent_session_id` 链上溯，任一级命中 `archivedSessionIds` 即隐藏；父节点不在本次 list 中时仍直接按归档集合判定。`selfcheck/dialog.test.mjs` 新增「已归档 root 的 subagent 后代不列出」，覆盖父链多级、父不在 list、保留根与后缀子会话。版本升至 `0.9.45-p7.26`，`bundle-v2/lib/tools/dialog.js` 同步。
- **应用与实测**：`plugin_manager set_bundle @local/dsh-personal-core false → true`（08:13）热重载 host，helper electron 同时重启（08:13:12）；没再重启整个 DSH。此后：
  - `assistant_session_list workspace=D:\DSH助理`：count **179 → 131**（移除 48 个属于已归档 root 的 subagent）；
  - `pattern=session-df9a35ed…`（已归档 root）：**count=0**（workspace 和无 workspace 均 0）；
  - `pattern=67d31712-a01e-4858-bd52-c6a063b24d74`（已归档 root `session-10f1c980…` 的子会话）：**count=0**（workspace 和无 workspace 均 0）；
  - 剩余 125 个 subagent 的 parent 链均在保留的 `session-9a7386f5…` 等未归档根下，按「保留 root」语义应可见；若只想要 root-only 列表，可另加 `roots_only` 过滤（本次未改默认行为，避免影响跨会话继续/追踪）。
- **侧栏/浮窗**：DSH侧栏用 `workspaceRegistry` 内存集合（重启后 628），按 root 隐藏；personal-core 的 `collectStaffState` 过滤掉 `origin==='subagent'` 且 `archivedSessionIdSet(ctx)` 命中的 root，因此浮窗「会话」也不显示旧 root。**未直接截取真实浮窗窗口**：CUA `getApp(Electron)` 返回 `APP_ACCESS_TIMED_OUT`，未绕过授权约束；此项为代码+同一归档集合+数据源核验，非目视截图。

## 2. 自动回执语义真机实测

- 第一次尝试目标 `session-2d0c763d…`（旧测试会话，`opencode/deepseek-v4.1-flash`）：投递成功后该会话在 2026-12-30T00:14:05Z 起 turn 3，00:14:07Z 因宿主模型返回 `429 GoUsageLimitError`（opencode 月额度用尽）结束；**未触发自动回执，也无文本**。这条失败回合被记为边界观察，非 PASS。
- 第二次目标 `session-3f22b89f-6127-4795-8fe2-c465407ab3e6`（此前专为运行态验证创建的临时根，模型 `opencode-go/deepseek-v4.1-flash`）：
  - 发送：2026-12-30T00:16:19.467Z，request_id `46c23310-fb70-41d8-8924-6c5d7a510a69`，text_len 102。
  - 目标读回：user 00:16:19.890Z（带来源标记），assistant 00:16:25.259Z 仅文本「收到」；无工具调用。
  - `audit/session-send.jsonl` 00:16:25.268Z：`source_session=session-3f22b89f…`、`target_session=session-c86aefda…`、`delivery_mode=auto-receipt`、`auto_receipt=true`、`target_running=true`、`text_len=166`。
  - 实际回执原文（送到本会话）：

    > 【自动回执 · 回合结束 · 未开工/未完成（需继续跟进） · 非用户本人输入】任务会话 session-3f22b89f-6127-4795-8fe2-c465407ab3e6 本轮没有任何工具调用，只回复了确认/进行中类文字，可能尚未开工或尚未完成（不要当作完成；请来源会话继续跟进）：收到（这是系统自动回执，无需回复本通知）。

  - **结论 PASS**：P7.24 的新分类器与文案在 live host（0.9.45-p7.26）生效，不再把纯确认回执当普通完成回执。

## 3. 浮窗 UI 与活跃度颜色实测

### 3.1 批量长文本布局

- 探针：`node devtools/composer-probe.cjs`（`DSH_ORB_ELECTRON` 自带 Electron，加载真实 `floating.html`+`shell.js`+`preload.cjs`，注入 10 行 600 字），输出 `tmp/verify-20261230/composer/report.json`、`empty.png`、`long.png`；结果 `layoutOk=true`：
  - empty: composer/prompt 72，voice 72，voiceChat 72，paddingLeft 162，contentWidth 107；
  - long: composer/prompt 132，voice 72，voiceChat 72，paddingLeft 162，contentWidth 107。
- helper 进程在 08:13:12 重启，`dist/helper/assets/shell.js` mtime 12-29 20:53（含 P7.24 封顶 + P7.25 补拉），因此 live helper 加载的是修复版。因 CUA 授权超时，未截 live 浮窗窗口，只做同 Electron 真渲染探针截图。

### 3.2 活跃度颜色点

- 实时数据（00:14:40Z）：27 个项目按当前时间 `staffProjectActivity` 分级：**active 1 / idle 26**；active 项目 p_3865cfe1，`last_activity_at=2026-12-30T00:12:56.765Z`、`scanned_at=2026-12-30T00:13:11.856Z`；activity loop 正常刷新（不再是旧快照全灰）。
- `node devtools/render-probe.cjs`（`DSH_PROBE_OUT=tmp/verify-20261230/render`）：真实 27 行、4 项图例，首行 active 圆点 `bg=rgb(85, 201, 143)`（绿）、badge「正在活跃」、time「1 分钟前」；后 7 个可见 idle 行 `rgb(151, 157, 166)`。截图 `shot-real.png` / 报告 `report-real.json`（真实数据，27 行）。
- 这一条同时验证了 P7.25 的旧快照补拉：之前宿主/浮窗在重启前只能拿到启动时旧快照，之后全灰；现 helper 新代码 + 重启后的缓存能反映当前 active 项目。

## 4. 版本、检查与仍未验证

- **live 版本**：personal-core host 经 08:13 热重载为 **0.9.45-p7.26**（包版本与热重载后的行为：列表 179→131、P7.24 回执、P7.25 补拉均已验证）；DSH 桌面宿主仍运行 0.4.0-rc.2（本次未整体重启，仅 08:13 重载 personal-core bundle；helper 进程随重载重启，PID 变化）。
- `npm.cmd run check` exit 0；`npm.cmd run selfcheck` **399/399 pass**；`verify-parity` dist 122/122、lib 37/37、版本 `0.9.45-p7.26` 双侧一致、hooks/baks 空；`git diff --check` exit 0（2026-12-30 本会话实测）。
- **仍「未验证」4 项**：
  1. 上下文水位护栏 live 注入（50%/65%，当时会话未达阈值，只有纯函数/接线测试）；
  2. docs/47 浮窗 vs 主窗口 `contextOccupancy` 真实数值对照；
  3. docs/48 chief compaction 运行态触发（journal 无 compaction 事件，只有配置静态/镜像通过）；
  4. docs/51 真人有声语音合并 / 真实右 Ctrl 微信热键端到端。
- 额外边界观察：模型层错误（429）结束的回合没有走自动回执钩子（§2 第一次尝试）；该缺口已在 P7.27 修复（见 §6），但尚未重载到 live。

## 5. 证据路径

- 归档：`D:\Codes\dsh-personal-core\tmp\session-cleanup\workspace.json.bak-20261229-211453`（SHA256 `5793ac58…`）、`archive-result.json`、`archive-added-ids.json`、当前 `C:\Users\sir_c\.dsh\storages\workspace.json`（628 条，SHA256 `335ea76d6827a7f480efe66a291612f4fbf24287da79c58d114949bbef59edfb`，mtime 2026-12-29T23:27:31.869Z）。
- 回执：`$DSH_HOME/personal-core/audit/session-send.jsonl`（00:16:25.268Z `auto_receipt:true`、len 166）；目标读回 `session-3f22b89f…`。
- UI：`tmp/verify-20261230/composer/{report.json,long.png}`、`tmp/verify-20261230/render/{report-real.json,shot-real.png,probe-log.txt}`。

## 6. 追加：mroute 回执失联核实与 P7.27 修复（2026-12-30 13:26–13:40）

### 6.1 事实（session-9c5d0545… 的 journal）

文件：`$DSH_HOME/sessions/--D-Codes-DSH~5C0F~63D2~4EF6--/session-9c5d0545-8083-479c-80e1-ab860997686c/session.v4.jsonl.zstd`（1250 帧、2380 事件，mtime 2026-12-30T05:10:11.741Z）。

- **唤醒来源**：00:11:24.736Z 参谋长（9a7386f5）经 `assistant_session_send` 投给本会话；`audit/session-send.jsonl` 有对应 `delivery_mode:queue`、text_len 718；journal 00:11:24.732Z `turn/start turn=9`、00:11:24.928Z 来源标记 user 消息、00:11:28.300Z `turn/end` reason=`error`（`429: GoUsageLimitError`，opencode 月额度用尽）。
- **turn 9 无自动回执**：turn 9 结束前后无 `assistant_session_send`、无 `auto_receipt`；`agent/turn-stopping` 只在正常完成回合触发（dsh-agent README 第 88 行：「runs before an otherwise completed turn closes」），错误回合不会触发。
- **热重载清掉 pending**：00:13:12Z（08:13:12 本地）本会话为验证 P7.26 归档过滤执行 `plugin_manager set_bundle @local/dsh-personal-core false→true`；helper 08:13:12 重启。当时 `createReceiptTracker()` 为纯内存，00:11:24 登记的 `target=9c5d… ← source=9a7386f5…` pending 被清空。
- **用户手动换模型继续**：04:56:20.705Z `model/selection {provider:"zai-coding-cn",model:"glm-5.4"}` + 04:56:24.281Z `reasoningEffort:"high"`；04:56:28.077Z `turn/start turn=10`；04:56:28.208Z `user/message` 文本「继续」、04:56:28.209Z `src=model-selection` 通知从 opencode/deepseek-v4.1-flash 切换到 zai-coding-cn/glm-5.4。**这条「继续」不是参谋长经 `assistant_session_send` 发来的**；projcache 当前 `modelSelection.lastUsed = zai-coding-cn/glm-5.4/high, pending=null`。手动换模型/继续本身不清 pending，但没有 pending 可触发。
- **05:09:36.198Z 显式回报用错 id**：mroute 调 `assistant_session_send`，参数 `session_id:"9a7386f5-9a92-4988-8786-e5bf8ad03a0c"`（**裸 UUID，缺 `session-` 前缀**）。05:09:39.121Z 工具返回：

  `Error: E_NOT_FOUND: 会话 9a7386f5-9a92-4988-8786-e5bf8ad03a0c 不在宿主会话表里（确认会话 id，或先创建/打开该会话）`

  05:09:49.306Z 助手误判「目标会话已关闭」，改用 `feishu_send` 发飞书并在本地写交付说明；05:10:11.730Z turn 10 `completed`。
- **宿主此刻确实有 9a 会话**：本次 `assistant_session_list pattern=9a7386f5` 返回 `session-9a7386f5-9a92-4988-8786-e5bf8ad03a0c`（cwd `D:\DSH助理`，`live:true`，running 当前 false，updated_at 05:28:08.753Z），并非「已关闭」；`workspace.json` 的归档集合 628 条中也不含 9a 和 d91a。历史 `assistant_session_list workspace=D:\DSH助理` 在首修后的 131 条中首条也是它（当时 running=true，与参谋长观测一致）。
- **审计**：`session-send.jsonl` 里 source=9c5d 的记录为 0 条（没有成功的 assistant_session_send 审计），target=9c5d 只有参谋长 00:11:24 那 1 条投递；9c5d 的回合结束也没有 `auto_receipt`。

### 6.2 回执机制对哪些路径有效 / 无效（0.9.45-p7.25 及更早）

- **有效**：`assistant_session_send` 成功投递（目标 idle→queue 或 running→steer）后，同插件生命周期内目标**正常完成**回合的 `agent/turn-stopping` 会发回执；目标若经 `assistant_session_send` 显式回报来源，`clearPair` 会阻止重复回执。`assistant_session_new` 成功发出首条任务后同样登记 pending。来源/目标不要求是同一工作区，也不要求来源是当前运行会话（但来源若离线仍需能 `resolveAgent/prompt`）。手动换模型本身不改变 pending 的键（target←source 仍保留）。
- **无效/会丢失**：
  1. **插件热重载或 DSH 重启**：pending 只在内存，丢失；本 case 00:13:12 热重载丢了 00:11:24 的 pending，随后 05:10 正常结束也没有回执。用户手动换渠道继续不会重建 pending（因为不是参谋长再次经 `assistant_session_send` 投递）。
  2. **纯错误回合**（模型 429/请求错误等，无 `turn-stopping`）：即使 pending 还在，0.9.45 也不会在 `turn/end` 发回执；本 case turn 9（00:11:28）无回执。后续若用户手动「继续」并正常完成，同一 pending 若还在，本可在 turn 10 结束补发；本 case 因第 1 条已丢。
  3. **显式回报传裸 UUID**：`resolveTarget` 只做精确 id 匹配，`9a7386f5-…` 找不到 `session-9a7386f5-…`，返回 `E_NOT_FOUND`，让目标误以为会话不存在，也没有任何审计/回执。
  4. 超过 120 分钟 TTL 的 pending 会被 prune；上下文被归档但会话仍存在时 `resolveTarget` 仍能解析（归档只影响列表显示与存档），不会造成 E_NOT_FOUND。
- **结论**：回执机制不是完全无效，但对「插件重载/重启」「错误回合」「回报方漏前缀」「用户手动继续」的组合存在真实断点；本 case 正是 1+2+3 叠加。0.9.45-p7.26 的列表过滤修复没有改回执链路。

### 6.3 P7.27 修复（0.9.46，工作树，未重载）

1. **裸 UUID 归一（`lib/tools/dialog.js` `resolveTarget`）**：先精确匹配原 id；未命中且输入恰为无前缀 UUID 时，再按 `session-<uuid>` 匹配。根会话传裸 UUID 可解析；subagent 裸 id 仍先精确命中，不受影响。`assistant_session_send`/`assistant_session_read` 共用该解析。新增测试「传裸 UUID 仍能解析已存在根会话」。
2. **待回执持久化（`lib/tools/receipts.js`）**：`createReceiptTracker({ storageFile })` 可选落盘；`index.js` 传 `homeDir/personal-core/session-receipts.json`。插件的 record/clearPair/markReceipt 后原子写（同目录 tmp + rename）；启动加载并按 TTL 剪枝；**磁盘只存元数据与 `lastReceiptHash`，不存回执正文**。重载后 pending 仍在；同文回执按 hash 去重。新增持久化测试。
3. **错误回合兜底（`registerTurnReceiptHook`）**：除 `agent/turn-stopping` 外，注册全局 `session/event` 监听 `turn/end`；pending 存在时即使错误回合也按分类发回执；正常回合由 `lastReceiptHash` 去重避免重复。新增 429 错误回合兜底与同文去重测试。`ctx.on('session/event', ..., { global: true })` 与宿主 subagent manager 的用法一致。
4. 版本 `0.9.46-p7.27`，`index.js`、`lib/tools/dialog.js`、`lib/tools/receipts.js` 同步 `bundle-v2`；README 版本/自检数 402/402；check exit 0、`selfcheck 402/402`、parity 37/37 + 122/122、版本一致。

### 6.4 模型选择「跳回原始渠道」核查

- 9a7386f5 的 journal 模型事件（时间、selection）：
  - 11:30:52.047Z `opencode/deepseek-v4.1-flash/high`，紧接 11:30:51.889Z `session/end-seed`（重启恢复后 158ms，此前用户 08:06:16Z 已选 `opencode-go`）；
  - 23:22:54.242Z `opencode/deepseek-v4.1-flash/high`，紧接 23:22:54.086Z `session/end-seed`；
  - 00:13:12.193Z 再次 `opencode/deepseek-v4.1-flash/high`，与本会话 personal-core 热重载/helper 重启（08:13:12）同一秒；00:13 前用户 00:09:18Z 刚选 `opencode-go`；
  - 05:26:19Z 用户再次选 `opencode-go`，当前 projcache `lastUsed=opencode-go/deepseek-v4.1-flash/high, pending=null`。
- 机制源码：`session` header **不存 provider/model**（只有 id/createdAt/cwd/agentPreset 等）；模型由会话日志的 `model/selection` 事件与每个 `request/header` 事件折叠成 `modelSelection {lastUsed,pending}` 投影（`dsh-agent/src/model-selection.ts` 73–121 行），`AgentModel.current()` 返回 `pending ?? lastUsed`。普通 resume 的 `agentOptions` 只是无记录选择时的兜底（`dsh-api-session-controller/src/agent.ts` 474–481 行），`AgentModel` 的 readState 会读投影。**单纯 resume 读取不会改写模型**；projcache 也保存这份投影。
- `session_handoff`（安装副本 `@orphiczhou/dsh-session-tree/index.js` 520–598、800–812、1178–1235 行）从 `session.requestHeader().config` 取 provider/model/effort，再传给 successor 的 `agents.create({agentOptions})`/`startActivation({request.agentOptions})`。因此它继承的是**最近一次已发出的请求路由**；如果用户刚在 UI 选了新模型但还没有发出下一个请求（pending 尚未消费），handoff 仍会复制旧 requestHeader 路由。新模型至少完成一次请求后，handoff 才继承新模型。9a→d91a 的 handoff 在当时 requestHeader 为 opencode-go，所以 d91a 继承 opencode-go。
- 「跳回」事件的本质：journal 里出现的是**显式 `model/selection` 事件**（值为原始 `opencode`），不是读不到投影时的默认回退；说明有客户端在重启/重连后调用了 `sessionController.selectModel`。已安装 DSH 源码中写 `model/selection` 的入口只有 `AgentModel.select`，其调用者包含 Web `/model` 选择器（客户端 `ModelDirectory.select` → `remote.session.selectModel`）、ACP、SDK、headless、subagent，以及个人核心 `assistant_session_new`（只对新会话，不操作当前 9a）。仓库内无任何对 9a 调 `selectModel` 的代码；事件无 actor 字段，无法从日志判定是哪一个前端实例/点击；但可确证不是 personal-core 直接写入，也不是普通 resume 的读取回退，最可能是页面重连/重载后客户端把旧的选择提交回 Host（需宿主侧加日志/复现确认）。**结论：个人核心无法从本仓固化 DSH 会话级模型选择，也不能安全地覆盖它（会与用户选择打架）；能做的是操作提示**：尽量在长任务/参谋长会话运行中避免热重载 personal-core bundle；重启或热重载后先核对模型入口；handoff 前若要换模型，确保先发出一次请求让新路由进入 requestHeader；provider 月额度用尽时优先在 UI 选可用渠道并在发请求后确认 `[model changed …]` 通知。相关提示已写入本文件；本会话不再执行新的热重载以免再次触发重置。

## 7. 追加：P7.27 live 核实与 P7.28 自动回执误投修复（2026-12-31 10:00–11:10，session-ecd86554；只追加不改写上文）

### 7.1 live 版本：0.9.46-p7.27 已于 12-30 23:40:14Z 生效，无需为 P7.27 再重载

- **重载事件**：`profiles/desktop/package.json` LastWriteTimeUtc=2026-12-30T23:39:59Z、`cordis.patch.yml`=23:40:14Z（同窗口工作区零文件改动、宿主主进程 12-29 23:26Z 启动后未重启）→ cordis 重载 personal-core，从磁盘装上 0.9.46。live 插件路径核实：`profiles/desktop/node_modules/@local/dsh-personal-core` 为 **Junction → D:\Codes\dsh-personal-core**（pnpm-lock 里的 `DSH小插件/plugin-personal-core` 是过期文本）。
- **三项 live 证据**：① 裸 UUID：mroute journal seq 2691（23:41:01.9Z）以裸 UUID 调 `assistant_session_send` 成功（0.9.45 会 E_NOT_FOUND）；② pending 落盘：`$DSH_HOME/personal-core/session-receipts.json` 最后写入 02:02:17Z，含真实 requestId/createdAt（如 9a→8993 createdAt=00:38:08.653Z、count=2），无正文；③ 正常回合回执不重复：1c301405 turn 1 结束（02:02:08.968Z）→ 仅一条 auto-receipt（audit 02:02:08.961Z → c86aefda），turn/end 兜底钩子未重复发送。
- **仍 UNVERIFIED**：错误回合（429 等，只有 turn/end）的兜底回执在 live 未遇到样本（自检 `回执钩子：session/event 的 turn/end 兜底` 通过）。
- **副作用记录**：重载前后 chief 的 pending 丢失是本次误投的起点（见 §7.2），与 §6.4 的「重载同秒重置模型选择」是同一类「重载丢运行态」风险——**本轮未执行任何重载**；0.9.47 生效需人工择机。

### 7.2 误投根因（用户报「参谋长把元方法论信息错发到 mroute 9c5d」）

事实：**参谋长两次手工发送目标均正确**（00:38:07Z / 00:38:45Z → 8993a0b3）；发到 mroute 的是自动回执（audit 00:38:15.551Z、00:38:52.718Z，`delivery_mode=auto-receipt`，len 239/217），内容为参谋长面向用户的收尾文本；mroute journal seq 2707–2722 各被唤醒一个新回合。链条：23:31Z 派活 pending（0.9.45 纯内存）→ 23:40:14Z 重载丢失 → 23:41:04Z mroute 显式回报被当作「新派活」反向登记 `chief←mroute` → chief 之后每个回合结束（含用户在谈元论法的 00:38 两回合）都回执 mroute → 01:41Z TTL 过期才停。三条根因：重载丢状态（0.9.46 已解）、「无 pending 即新派活」无法识别回复、回执不按回合范围且发过不清。详见 docs/66 与 docs/66-team/evidence-pack.md。

### 7.3 P7.28 修复（0.9.47，工作树，未 commit、未重载）

- `receipts.js`：`noteReply`（旧名 `clearPair` 保留）标记 `repliedAt` 而不删除 → 重载后/多次回报仍识别为回复；`markConsumed`/`isExhausted`/`drop` + `turnEventSlice`/`turnConsumedFrom`：仅当结束回合的事件切片含来源会话 id 的 user/message（排除【自动回执】通知）才回执，消费后 30 分钟尾窗内仍可回执，超窗或 8 条上限丢弃；无法判定回合范围时 **fail-closed 不发**（live 实测 `snapshotEvents()` 含 user/message 与 data.turn，正常路径不会落入）。
- `dialog.js`：回复识别优先走 `noteReply`。
- 验证：check exit 0；selfcheck **407/407**（新增 5：事故复现、回合级范围、条数上限、回合切片/fail-closed、dialog×receipts 集成）；verify-parity dist 37/37 + lib 122/122、index.js 一致、版本 0.9.47-p7.28 一致。bundle-v2 已镜像。
### 7.4 追加：0.9.48-p7.29 重载与「重载重置模型选择」再次复现（2026-12-31 13:17）

- 13:04 与 13:16 两次经用户同意重载 `include:personal-core`（停/起，均 applied）。第一次 chief 无 `model/selection` 事件；**第二次** chief journal 立刻出现 seq 3097 `model/selection = opencode/deepseek-v4.1-flash/high`（05:15:54.878Z），覆盖了用户 12-30 05:26Z 选的 `opencode-go/…/high`——与 §6.4 结论一致：重载触发客户端重连，客户端把旧选择提交回 Host。原始 `opencode` 渠道月额度已 100%，chief 下一请求可能被限额；需用户在 chief 会话重新选模型并发一条消息让 requestHeader 更新。本会话（zai glm-5.4）模型未受影响。
- 结论强化：**重载 personal-core 前，先确认 chief 已保存的模型选择可在重载后立即复核**；重载后第一件事是读 chief journal 最新 `model/selection`。个人核心无法从仓内固化这一行为（§6.4）。
- 0.9.48-p7.29（聚焦块治理）随第二次重载生效；验证方式：chief 下一次回合 journal 的 `tool:personal-core:focus` system/message 应为新格式（`状态：…｜根会话：<短id>「<标题>」`、无「路由：」行、可能含「在途派活」「项目动态」行、≤1000 字）。- 13:3x 第三次重载（0.9.49-p7.30，`kind: dispatch|report` + 混合回合 fail-closed + 龄桶粗粒度化）applied；chief 无新 `model/selection` 事件，但仍停在 05:15Z 被重置成的 `opencode`（月额度 100%），需用户重选。selfcheck 411/411、parity 全绿。opencode-2 在 YAML 修复后已对子会话策略与 mroute 生效（异族复核已用其完成）。
### 7.5 追加：「跳回原始渠道」真凶找到并修复；浮窗模型渠道列表为空的根因（2026-12-31 13:45–13:50）

- **§6.4 结论修正**：不是「页面重连后客户端把旧选择提交回 Host」，而是 **orb-host 自己**：`OrbRuntime.adopt()` → `applyOverlayQuiet()` → `sessionController.selectModel(浮窗持久化的 overlay 选择)`。`profiles/desktop/orb-agent-models.json` 自 12-09 起固定为 `{"overlay":{"provider":"opencode","model":"deepseek-v4.1-flash","reasoningEffort":"high"}}`，所以每次浮窗启动 / orb-host 重载 / adopt 会话，都把 live 会话（chief）改回 `opencode/…/high`（与 journal 里三次重置事件的 provider/model/effort 逐字一致；产品默认是 opencode-2/max，排除默认值路径）。今日 4 次重载 3 次中招（13:16 personal-core 重载、13:45 orb-host 重载各一次，另 05:04 一次未中）。
- **修复（dist/host/index.js，镜像 bundle-v2/dist/host）**：① `adopt()` 不再调用 `applyOverlayQuiet`（adopt 只展示）；② `publishChrome()` 不再在 fallback 移动时重选 live 会话；③ 浮窗的显式 overlay 选择只在 `submitPrompt()`（浮窗自己发消息前）应用；用户在浮窗里主动选模型（`setOverlay`）仍立即生效。验证：修复后重载 orb-host（13:48Z，浮窗进程 05:48:06Z 重启），chief journal 无新 `model/selection` 事件。
- **浮窗「没有可用的模型渠道」根因**：DSH 0.4.0-rc.2 的服务目录里已没有 `sessionController.modelCatalog()`（0.3 API），orb-host 调用抛 TypeError 被 catch 成空目录。修复：新增 `liveModelCatalog(ctx)`——优先旧 API，否则用 `ctx.get('llm').listProviders()` + `listModels()` 重建同样形状，思考档位经 `resolveModelInfo()` 按路由缓存 60s。已随 orb-host 重载生效，待用户目视确认列表出现。
- 注意：`orb-agent-models.json` 里的 overlay 仍是 `opencode/…/high`（死渠道）——它现在只在**从浮窗发消息**时生效；用户应在浮窗下拉里改选 opencode-2 或清掉 pinned。- 14:20 用户确认：浮窗下拉已能选渠道（`orb-agent-models.json` 于 06:19:14Z 改为 overlay=opencode-2/…/high，同秒 chief journal seq 3124 `model/selection=opencode-2/…/high`，turn 175 正常完成）——浮窗 shim 与「只在浮窗发消息时应用显式选择」均 live 验证通过。
