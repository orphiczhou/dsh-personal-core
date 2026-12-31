# 55 · P0 改进：路由守卫、任务回执/子会话兜底、上下文自动护栏

日期：2026-12-29
版本：0.9.38-p7.19 → **0.9.39-p7.20**
相关：[docs/54-chief-html-briefing.md](54-chief-html-briefing.md)、[docs/48-chief-context-safety-net.md](48-chief-context-safety-net.md)

## 0. 计划与结果总览

| 条目 | 计划 | 结果 |
|---|---|---|
| P0-1 路由错位 | 把“项目实现/修复/调研归项目根会话”做成可执行守卫；聚焦块带出根会话；任务书/工具说明写清 purpose | **真修**：`assistant_dispatch`/`assistant_run` 从参谋长工作区向登记项目派工时按 purpose/关键词拦截并返回 E_ROUTE + 根会话 id；聚焦块自动带根会话；见 §2 |
| P0-2 子会话不可驾驭 / 完成回执 | 根/子会话被 `assistant_session_send` 唤醒后自动回执来源；修子会话发送/续聊；宿主完成通知与取消项写清边界 | **部分真修 + 部分需宿主**：自动回执钩子已做；`assistant_session_send` 对子会话改走 `subagents.sendMessage`；`assistant_continue` 支持未登记子会话 UUID；离线子会话父级唤醒、chief 取消工具仍需宿主/配置支持，见 §3 |
| P0-3 上下文管理 | 做 50% 自动提醒 / 65% 强制提示护栏；核对 compaction 安全网 | **真修（护栏）/ 自动交棒需宿主**：用宿主 tokenMeter 动态注入 50%/65% 提示段（section 8997）；自动调用 `session_handoff` 需外部工具 API；compaction 配置仍在 preset-chief |

## 1. 根因核实（先看证据）

### 1.1 宿主机机制

- `assistant_session_send`（`lib/tools/dialog.js`）成功后只做 `sessionController.prompt({mode: queue|steer})`，把一个带来源标记的 user 消息放入目标 inbox；宿主没有“目标回合结束→自动通知 source session”的回执通道。目标必须自己再调用 `assistant_session_send` 才能把结果送回来源。
- 宿主的 subagent 完成通知是另一条路：`lib/tools/dispatch.js` 的 `startChild` 调用 `subagents.startActivation({delivery:'parent', parent:exec.agent})`；DSH 0.4.0-rc.1 `dsh-subagent` README §父级投递说明：向**同树 resident 的直接父级**发送 user-role 状态通知（`Background subagent … finished…`），**不恢复离线父级**。这是“子会话完成自动回报”的现有机制，但只覆盖仍 resident 的父级。
- 因此有两个不同问题：① 常驻根会话被 `assistant_session_send` 派活后没有自动回执；② 子会话指挥官（如 flow-landing-cmd）在 worker 未完成时就结束并离线，worker 完成通知无法恢复它。

### 1.2 洪腾会话 dc37f97a 复盘（不是子会话通知没到）

读取 `C:\Users\sir_c\.dsh\sessions\--D-~684C~9762-~6C5F~9634~6D2A~817E~673A~68B0--\session-dc37f97a-5036-4667-8c21-f0bb4d88f6b9\session.v4.jsonl.zstd`：

- 07:37:19Z `subagent-settled` 通知 tower-proposal-writer 完成，root 开始 turn 17；07:39:05Z agent-message + 07:39:11Z settled 通知 demo-taskbook-writer 完成，root 开始 turn 18；07:39:25Z root 已 `assistant_session_send` 回报参谋长（07:39:27 accepted）。
- 07:44:09Z 参谋长发来“核实百万级作动器/30-40万”任务，root 07:45:21Z 派 `factcheck-actuator`；07:45:39Z turn 19 结束（文字说等核查）。
- **07:49:22Z factcheck-actuator 的 agent-message 唤醒 root 开始 turn 20**（07:49:26Z 另有 settled 通知）；root 随后 07:50–07:52Z 连续修订项目建议书、PPT、内部方案，**07:52:39Z 调用 assistant_session_send 发给参谋长，07:52:41Z accepted**（参谋长在 07:52:42Z 收到）。
- 结论：**子会话完成通知到了、也触发了 root 回合；root 没有停摆**。参谋长的 07:49 任务下发时 root 尚在 turn 20 中，07:52 才回；此前的“没有新消息”是 root 还没完成当日第二轮编辑，不是通知链路断。真正缺的是“root 回合/任务结束自动回执来源”，导致在 root 完成之前参谋长没有任何自动进度/完成提示。

### 1.3 flow-landing-cmd 复盘（这是真正的离线父级问题）

- `flow-landing-cmd`（`b05ba204-6747-45dd-a5d2-5416199dd630`，chief 的 subagent）journal 最后事件是 **12:26:54Z turn/end**（turn 1 completed）；此前 12:26:12Z/12:26:31Z 派出了 `w1-coverage-audit`/`w2-flow-upgrade`（`assistant_dispatch`，delivery parent）。
- 其 journal 之后无任何事件，文件 mtime 停在 12:26:54Z；chief 到 13:09 左右才另派 `flow-landing-c2` 接棒。即 commander 在 worker 完成前结束并离线，worker 的完成通知无处送达（宿主规定不恢复离线父级）。**该 case 无法单靠 personal-core 修**，需宿主支持或改用常驻根会话/让 commander 调用 wait_agent 保持在线。

## 2. P0-1 改动（可执行路由守卫）

- `lib/tools/dispatch.js`
  - `DISPATCH_PURPOSES` + `validateDispatchArgs` 接受可选 `purpose`（readonly/audit/redteam/briefing/project_work）。
  - `assertChiefProjectRoute`：仅当**调用方 header.cwd 是参谋长工作区**、目标 cwd 落在登记项目目录内时生效；若 purpose 是只读/红队/简报则放行；purpose=project_work 或（未显式声明时）任务命中实现/修复/调研等关键词 → 抛 `E_ROUTE`；`assistant_run` 从参谋长工作区对项目调用时默认拦截（其语义就是项目执行子会话，项目实现应走根会话）。
  - `startChild` 在任何 `startActivation` 前调用守卫；错误 hint 直接给项目 `active_root_session_id` 和 `assistant_session_send` 用法。
- `lib/tools/run.js`：run 的 schema/调用带 `purpose` 和 `toolName:'assistant_run'`；工具说明明确“项目实现归根会话，run 只做一次性只读/红队/简报”。
- `lib/tools/dispatch.js` schema：`assistant_dispatch` 增加 `purpose` 可选字段和路由说明。
- `lib/persona.js` `buildFocusBlock`：激活项目现在自动注入 `根会话：<id>（title）—— 项目内实现/修复/调研用 assistant_session_send 派给它` 和一行路由说明；未登记则明确提示先登记根会话。
- 限制：关键词 + 显式 purpose 是低成本护栏，不是语义 DLP；模型若故意把实现任务标成 `purpose:'briefing'` 仍可绕过；但 `project_work`、未声明的项目实现、`assistant_run` 都被拦住，且错误信息强制提示正确路由。

## 3. P0-2 改动（回执/唤醒 + 子会话可寻址）

### 3.1 自动回执

- 新增 `lib/tools/receipts.js`：
  - `createReceiptTracker`：`assistant_session_send` 成功后登记 `(target ← source)` 待回执；120 分钟 TTL；同 target/source 合并；发送回执后按文本去重；目标显式 `assistant_session_send` 回来源时 `clearPair`（不再发自动回执，也不再反向登记，避免“回执回执”噪声）。
  - 全局 `agent/turn-stopping` 钩子：目标的回合结束前（`turn-stopping` 是 DSH `agent/*` 生命周期的串行 checkpoint）读取本轮最后一条非空 assistant 文本，压缩为一行 `【自动回执 · 回合结束 · 非用户本人输入】...` 经 `sessionController.prompt` 发回来源会话（空闲 queue，忙碌 steer）。永不抛给 agent loop；回执投递失败只 warn、不清 pending，下一回合重试。
  - 目标若只结束了一个“等子会话”的中途回合，来源会先收到该回合回执；子会话返回、目标完成后的下一回合若仍未显式回报，会再收到更新回执；目标显式回报则清 pending，不重复。
  - 内存态，不持久化；插件重载/DSH 重启后未发 pending 丢失（最小实现；需要进一步持久化可写 `$DSH_HOME/personal-core` JSON）。
- `lib/tools/dialog.js` 在真实投递成功后对接 `receipts`；`index.js` 创建共享 tracker 并注册钩子。
- 回执不用于 subagent 自身的父级完成通知（那仍走宿主 `delivery:parent`）；它解决的是“经 `assistant_session_send` 派给常驻会话”的来源回执。

### 3.2 子会话发送与续聊

- `assistant_session_send` 目标若带 `parentSessionId`（subagent）且调用方有 `ctx.subagents.sendMessage`：改为 `sendMessage(exec.agent, target.id, [{type:'text', text:finalText}])`，不再走会报 agent-busy 的 `sessionController.prompt`；投递模式 `subagent-message`。同树/可恢复目标由宿主授权；跨树仍可能失败（回退原路径并报错）。
- `assistant_continue` 的 `session` 支持直接给未登记的 `assistant_dispatch` 子会话完整 UUID（带可选 `session-` 前缀）；通过 `subagents.sendMessage` 续聊，若跨树按原恢复路径；非 UUID 且不在项目 sessions[] 仍报“找不到指定子会话”（保留旧行为）。

### 3.3 仍需宿主支持的部分（未假装在 personal-core 修了）

1. **离线子会话父级唤醒**（flow-landing-cmd）：宿主 `dsh-subagent` 的 parent delivery 只送 resident direct parent，明确不恢复离线父级。最小宿主改动点：`delivery:'parent'` 对 cold continuable parent 走恢复后再投递，或在 commander 尚有运行中子激活时保留其激活/resident。临时使用建议：用常驻项目根会话带队；或 commander 派完 worker 后用 `wait_agent` 保持在线（flow-landing-cmd 当时没有调用）。
2. **chief 取消子会话**：DSH 0.4.0-rc.1 宿主已有 `ctx.subagents.interrupt(targetSessionId, {kind:'ancestor', agent:caller})` 以及 `dsh-tool-subagent-control` 的 `interrupt_agent`，但读取当前 chief 会话 journal 的工具表未出现 `interrupt_agent`。最小改动点是让 chief 工具面挂上该工具（或由宿主把 interrupt 加入到 chief 可见工具）；`assistant_dispatch` 的 timeout dispose 只是兜底，不是细粒度取消。本次未改 profile/preset（范围只限 personal-core 与镜像）。
3. `assistant_session_send` 对子会话的 fallback 仍受宿主同树授权约束；跨树不可达时只能走原恢复/报错。

## 4. P0-3 改动（上下文水位自动护栏）

- `lib/persona.js`：新增纯函数 `buildContextGuardBlock(pressure)`（复用 `lib/context-usage.js` 的 `occupancyFromPressure` 同一取整/封顶口径：pressureTokens/contextWindow，四舍五入、封顶 100）。
  - `<50%` 返回空串（不占 prompt）。
  - `≥50%` 注入 `## 上下文水位（自动护栏 · 已用 50%）` + 提醒：少读多落盘、先写 HANDOFF、准备 `session_handoff`。
  - `≥65%` 升级为 `强制交棒线`：立即停止新工作，先写 HANDOFF 证据/在途任务/下一步，再调用 `session_handoff {action:"handoff"}`。
- `index.js`：新增 systemPrompt variable `personal_core_context_guard`（仅参谋长会话或 chief preset；读取 `ctx.get('tokenMeter')` 的 `contextPressure(session)`；服务缺席/异常安全返回空串）和 section `tool:personal-core:context-guard`，order **8997**（style 8995 之后）；变量同步返回。
- 说明：`tokenMeter.contextPressure()` 在本机 0.4.0-rc.1 host-only API 只返回 `pressureTokens`/`contextWindow`（无 projectedTokens），护栏按此口径；与 Web 主窗口 ContextMeter 的 `projectedTokens` 优先口径可能差一个 surface delta；该护栏用于阈值提醒，不做精确计费。
- **compaction 安全网**：`cordis.patch.yml` 的 `preset-chief.compaction` 仍为 `compaction-basic thresholdRatio 0.7 / headroomTokens 65536` + `tool-result-pruner thresholdChars 8192`（本次未改，未重载/重启；运行时实际加载的既有证据见 docs/48）。本次没有实现自动调用 `session_handoff`：session_handoff 是外部 `@orphiczhou/dsh-session-tree` 工具，不是 personal-core 可调用的 host service；自动交棒需宿主/该插件提供 API，当前交付为自动阈值提醒护栏。

## 5. 测试

- 新增 `selfcheck/routing-guard.test.mjs`（P0-1 路由守卫、purpose、根会话提示）；
- 新增 `selfcheck/session-receipt.test.mjs`（tracker、turn-stopping 回执、去重、失败重试、显式回报清除）；
- 新增 `selfcheck/session-routing.test.mjs`（子会话 send 走 sendMessage、continue 未登记 UUID、send/clear 回执记录）；
- 新增 `selfcheck/context-guard.test.mjs`（50/65 阈值、focus 根会话行、index 接线）；
- 更新 `selfcheck/prompt-chain.test.mjs` 的 section order 断言（context_guard 8997）。
- 结果：`npm.cmd run check` exit 0；`npm.cmd run selfcheck` → **362 tests / 362 pass / 0 fail**；`node devtools/verify-parity.mjs` → filesA/B=122、diff []、双树版本 `0.9.39-p7.20`、hooks/baks 空；`git diff --check` exit 0。
- **未验证**：未重启/未重载 running host，因此新钩子/新系统段/新守卫尚未在本机 live 会话中触发；未生成子会话（本任务不使用 OpenCode 模型路由；若后续派 worker 使用 `zai-coding-cn`）。首次启用需重载 `@local/dsh-personal-core`（不一定要重启整个 DSH）；如热重载不可用则重启 DSH 后生效。

## 6. 改动文件与回滚

- 改：`index.js`、`lib/persona.js`、`lib/tools/dialog.js`、`lib/tools/dispatch.js`、`lib/tools/run.js`、`package.json`、`README.md`、`selfcheck/prompt-chain.test.mjs`；新增 `lib/tools/receipts.js`、`selfcheck/context-guard.test.mjs`、`selfcheck/routing-guard.test.mjs`、`selfcheck/session-receipt.test.mjs`、`selfcheck/session-routing.test.mjs`、本文件；对应镜像同步到 `bundle-v2/`（package、index、lib/persona、lib/tools/dialog/dispatch/run/receipts、package.json）。
- 回滚：还原以上文件至 `0.9.38-p7.19` 版本，删除新增文件/测试/本文件，`bundle-v2/` 同步回滚；无数据迁移；不涉及用户数据/记忆文件。未 commit。
- 生效：需要重载 personal-core host 插件（或重启 DSH）；本次遵守不重启 DSH，未重载。

## 7. 独立子会话审计补记（P7.22，2026-12-29）

本节是审计后的追加修订，不改变上方历史记录（其中 362/362、0.9.39-p7.20 为当时实测口径）。独立子会话（`zai-coding-cn/glm-5.4`、`zai-coding-cn/glm-5.3`、`zai-coding-cn/glm-5.3-flash`、`opencode-go/qwen3.8-flash`）在只读审计/复跑/使用方测试后，已采纳并修复的问题如下；完整逐条处置与驳回理由见 [docs/60](60-independent-audit-disposition.md)。

- **P0-1 路由守卫（加强）**：`assertChiefProjectRoute` 不再靠中英文关键词或“目标 cwd 是否属于项目”来决定放行。凡调用会话 cwd = 参谋长工作区的 `assistant_dispatch` / `assistant_run`，**一律必须显式声明** `purpose=readonly|audit|redteam|briefing`（一次性只读/红队/简报）；未声明、`purpose=project_work` 或任何其他值 → `E_ROUTE`。因此 `assistant_run` 传 `cwd=参谋长工作区`、dispatch 无 cwd/无激活项目只靠任务文本提项目路径、换措辞/零宽字符绕关键词等均已堵住；项目提示尽量从 `cwd` / `fallbackCwd` / 任务文本里的登记路径识别，附根会话 id。子会话调用时提示改为“回报父会话”，不再叫它用 root-only 的 `assistant_session_send`。**残余**：`purpose` 是调用方显式声明，不做语义验证（若需强制只读工具面，宿主 `startActivation` 无 per-call 权限/工具集参数，需另立项目）。
- **P0-2 自动回执（合规）**：`receipts.js` 与 `assistant_session_send` 共用同一 `createRateLimiter`（同目标 60s/3 条），每次自动回执写 `audit/session-send.jsonl`（`auto_receipt:true`、`delivery_mode:'auto-receipt'`、只存 hash/长度不存正文）；被限流的回执不标记发送、保留下一次重试；回执文案改为“无需回复本通知”，减少“回执→回复→再回执”。自动回执当前只能在目标回合结束的 hook 内发，冷来源的 `resolveAgent` 仍可能阻塞/超时（见 docs/60 P2 处置）。
- **P0-2 `assistant_continue`（权限收口）**：工具可见性改为 `chiefRootWhen`（仅 chief preset 且 root），execute 内再校验 root。未登记 UUID 的跨树恢复仅允许目标 `header.parentSession === 调用者会话 id`（当前参谋长直接派出的 dispatch 子会话）；项目册 `sessions[]` 已登记的旧会话仍可跨参谋长会话恢复。`session-<uuid>` 前缀会归一化为裸 UUID；跨树恢复投递的消息带“来自参谋长会话…代用户转达，非用户本人输入”来源标记。子会话因此不能借 `agents.resume + followup(source.kind=user)` 向任意会话注入消息。
- **P0-3 上下文护栏（审计修正）**：标题改为稳定档位（`提醒档 50–64%` / `强制交棒档 ≥65%`），不再在 ≥50% 后随每 1% 改写系统头部；root 会话提示 `session_handoff`，chief-preset 子会话只提示收尾并向父会话回报（不要求它没有的 `session_handoff` 工具）。`tokenMeter.contextPressure` 是上一次已记录请求的读数（单步滞后）仍为已知边界（doc/60 驳回/延期项：需改用宿主 `measure` 语义后再做）。
- **测试更新**：`routing-guard`、`session-receipt`、`continue`、`session-new`、`context-guard` 均加了行为测试（见 docs/58、docs/60）。当前口径（P7.22）：`npm.cmd run check` exit 0；`npm.cmd run selfcheck` **388/388**；`verify-parity` 的 dist 与 lib 镜像 diff 均 []；版本 `0.9.41-p7.22`。运行时仍未重载，live 验证待重载后补。
