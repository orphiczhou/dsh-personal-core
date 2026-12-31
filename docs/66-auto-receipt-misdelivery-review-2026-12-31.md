# 66 · 参谋长「注意力错发」复盘 · 异模型团队论证 · P0/P1/P2 改进清单（2026-12-31）

> 取证/修复/汇总：dsh-personal-core 根会话 session-ecd86554（zai-coding-cn/glm-5.4 high）｜时间：2026-12-31 10:00–15:10 (Asia/Shanghai)｜工作树 0.9.50-p7.31（已重载；0.9.47–0.9.50 已推送 origin/main）
> 配套：`docs/66-team/evidence-pack.md`（证据包）、`docs/66-team/glm-5.4-mechanism.md`、`docs/66-team/glm-5.3-flash-context.md`、`docs/66-team/glm-5.3-redteam.md`（三份独立报告，成员互不可见）

## 0. 结论先行

1. **不是参谋长手工错发。** 00:38Z 两次手工 `assistant_session_send` 目标都是元方法论根会话 8993a0b3，内容切题；发到 mroute 9c5d0545 的是 personal-core 的**自动回执**（audit `delivery_mode=auto-receipt`，00:38:15.551Z / 00:38:52.718Z），把参谋长面向用户的收尾文本投给了 mroute，并各唤醒 mroute 一个回合。
2. **根因是插件状态一致性故障（RC1–RC3）**：23:40:14Z profile 改写触发插件重载丢掉 0.9.45 的纯内存 pending → 23:41Z mroute 的显式回报被当作「新派活」反向登记 `chief←mroute` → 参谋长之后**每个**回合结束（不分是谁触发）都回执 mroute，直到 120 分钟 TTL 过期。
3. **「参谋长注意力没聚焦」作为模型缺陷不成立**（三位成员独立同判，高置信）。成立的只有「机制注意力没有回合范围」。
4. **四个改进方向里，缩短窗口 / 提高刷新频率 / 发前确认门对本次事故零作用**；有效的是回执通道语义（已在 0.9.47 修）与上下文**构成**治理（独立议题，P1/P2）。
5. 上下文结构量化：chief 到事故回合累计 ≈1.23M 字符，**工具 I/O 占 84%**，用户原话 1.8%，persona/指令块 ≈2%；无压缩（compaction 插件全部 disabled）；护栏「提醒档 50–64%」live 触发过 3 次，65% 强制档从未出现。

## 1. 事实与根因

| 时刻（UTC） | 事件 | 证据 |
|---|---|---|
| 12-30 05:35 | P7.27（0.9.46）源码落盘 | 文件 mtime |
| 23:31:12 | chief → mroute 派活（正确）；live 仍是 0.9.45，pending 仅内存 | audit；chief seq 2970 |
| **23:39:59 / 23:40:14** | `profiles/desktop/package.json`、`cordis.patch.yml` 被改写 → cordis 重载 personal-core；pending 丢失、磁盘 0.9.46 装入 | 两文件 LastWriteTimeUtc；同窗口工作区零改动、宿主未重启 |
| 23:41:01 | mroute 以**裸 UUID** 回报 chief → 成功（证明 0.9.46 已 live）；查不到 pending → 反向登记 | mroute seq 2691；audit 23:41:04.478Z |
| 23:41:12 | chief → mroute 自动回执（steer 插进 mroute 运行中的 turn 11） | audit；mroute seq 2695–2700 |
| 00:38:07 / 00:38:45 | chief → 元方法论 8993（**正确**） | audit；chief seq 2991 / 3004 |
| 00:38:15 / 00:38:52 | chief → mroute 自动回执 ×2（用户正与 chief 谈元方法论） | audit；mroute seq 2707–2722 |
| 01:41 | 反向 pending TTL 过期，噪声自停 | 01:58 后 chief 回合无回执 |

- 三条根因：**RC1** 重载丢内存态（0.9.46 持久化已解）；**RC2** 「无 pending 即新派活」无法识别回复（多次回报同理）；**RC3** 回执不按回合范围、发过不清、以 steer 打断运行中回合。
- 同类噪声在 0.9.46 live 期间仍出现（02:02:17Z，1c301405 由 chief 消息触发的回合结束时回执给了 c86aefda），证明仅靠持久化不够。
- 已核实：live 插件 = 本工作区（profile `node_modules/@local/dsh-personal-core` 为 Junction）；`turn/end` 事件带 `data.turn`；live `snapshotEvents()` 含 `user/message`；跨会话消息在目标 journal 中 `source.kind=user`，仅靠首行标记区分。

## 2. 修复：0.9.47-p7.28（工作树，未重载）

| 改动 | 针对 | 说明 |
|---|---|---|
| `noteReply`（旧名 `clearPair` 保留）：显式回报标记 `repliedAt` 而不删除条目 | RC2 | 重载后/多次回报仍识别为回复，不反向登记；来源再派活时 `record()` 重新武装并**重置去重基线** |
| 回合级回执范围：`turnEventSlice` + `turnConsumedFrom` | RC3 | 只认首行「【来自…代用户转达】」标记且含来源 id 的 user/message；仅在正文提到 id 不算；【自动回执】通知不算 |
| 消费后尾窗 30 分钟；条数上限 4；**用户接管**（人类直接输入、无标记）直接丢弃 pending | RC3 | 覆盖「先派子会话、稍后才有结果」；用户亲自接手的会话不再向任何来源回执 |
| **fail-closed**：无 turn 标注或快照无 user/message → 不发并计数 `unscoped` | 残余误投 | live 实测正常路径不会落入；来源可用 `assistant_session_read` 主动查 |
| 回执只 `queue` 不 `steer` | 23:41:12 形态 | 不再打断运行中回合；忙时排到回合边界 |
| (target, turn) in-flight 守卫 | 双钩子重叠 | turn-stopping 与 turn/end 兜底同时触发只发一次 |
| 聚焦块 `激活项目：undefined` → `title` | 上下文质量 | 项目册字段是 `title`；journal 中该块每步重注入 |

- 验证：`npm run check` exit 0；`npm run selfcheck` **409/409**（新增 7：事故复现、回合级范围/用户接管/尾窗、条数上限、回合切片/fail-closed、只 queue、in-flight、dialog×receipts 集成）；`verify-parity` dist 37/37 + lib 122/122、index.js 一致、版本 0.9.47-p7.28；bundle-v2 已镜像。
- **重载记录（13:0x）**：经用户同意，`plugin_manager set_plugin include:personal-core` 停/起一次（applied），工具重新注册正常，chief 无新 `model/selection` 事件（本次未触发模型重置）。期间发现 profile `cordis.patch.yml` 第 252 行 `apiKeyEnv` 错位导致整份 patch 解析失败（用户新增 opencode-2 时引入），经用户同意由用户侧归位、我撤回自己插入的重复键后恢复可解析；备份在 `tmp/cordis.patch.yml.bak-20261231-before-yaml-fix`。

### 2.1 追加：0.9.48-p7.29 聚焦块治理（13:1x，用户同意的最小版）

- 问题：聚焦块每步重注入 7 行 ≈4.5K 字符（chief journal 累计 68K＝6%），含固定路由说明、`激活项目：undefined`、陈旧 goal；用户提议「每轮末尾附最新项目动态」——机制（section 变化时以 system/message 追加到末尾并声明替换）宿主已有，缺的是内容与预算。
- 改动：`buildFocusBlock` 只留滚动态——激活项目 4 行（目标/下一步截 80 字、根会话压缩为「短 id「标题」」）+ `inflightDispatchLine`（`receipts.pendingFromSource`：本会话派出、未被显式回复的 pending；状态 等开工/进行中/有回执 + 分钟龄，最多 4 条）+ `projectActivityLine`（P7.23 `activity.last_activity_at` ≤5 分钟=正在活跃、≤1 小时=近 1 小时有动态，top-3，带最近会话标题/未提交改动标记）；固定「路由」句移入 `CHIEF_STYLE_BLOCK`（代码内，单次注入，不动 live 人设文件）；总长 ≤1000 字（超限先丢动态行再硬截断）。`assistant_session_send` 登记 pending 时顺带存 `targetTitle`。
- 压缩安全性：section 每次请求从 store 重新渲染，不参与压缩；末尾旧副本压缩时被折叠（等于去重）。
- 验证：check 0；selfcheck **410/410**（新增聚焦块治理用例 1 条、更新 2 条旧断言）；parity 全绿；版本 0.9.48-p7.29。效果观察指标（一周）：journal 中 `tool:personal-core:focus` 注入次数/体积、参谋长重复派活次数、聚焦块是否仍出现 undefined/陈旧目标。

### 2.2 追加：0.9.49-p7.30 显式回执语义（P0-3）+ 异族评审修正（13:3x，已重载）

- **`kind: dispatch|report`**（用户批准的契约变更）：`assistant_session_send` 新增可选 `kind`。`dispatch`=派活：登记待回执（并把对方此前派给我的活标为已回复，覆盖「回复旧任务 + 派新活」一条消息）；`report`（**缺省**）=回报/回复/通知：不登记，若对方此前派过活给我则标记已回复。反向登记从此只在显式 dispatch 时发生（RC2 结构性消除）。返回体带 `receipt{kind,state:registered|reply|none,note}`，缺省且未命中回复时给提示「派活请传 kind=dispatch」；审计记 `kind`。回复规约新增一条说明两类用法。`assistant_session_new` 仍自行登记（天然 dispatch）。
- **混合回合 fail-closed**（异族评审最强异议）：同一回合既消费了来源消息、又有用户直接输入 → 标记 `consumedAt` 但本回合**不发**（计数 `mixed`）；尾窗内后续非用户回合仍可回执，用户接管回合照旧丢弃。
- **在途派活龄桶粗粒度化**：≤5m / ≤30m / ≤2h 三档，取代分钟级年龄（分钟级会让聚焦块每分钟变文本、每步重注入）。
- 验证：check 0；selfcheck **411/411**（新增混合回合 1 条、扩展 dialog×receipts / session-routing 用例）；parity 全绿；版本 0.9.49-p7.30；13:3x 重载 applied，chief 无新 `model/selection` 事件。
- 行为变化提示：习惯不传 `kind` 的调用从此**不再登记回执**——参谋长的派活若漏传 `kind=dispatch` 会丢自动回执（返回体会提示）。观察指标：journal 里 `assistant_session_send` 的 kind 分布、`receipt.state=none` 且文本像派活的比例。

### 2.3 追加：0.9.50-p7.31 goal/next 陈旧标记（15:0x，已重载）

- 动机（反面证据）：重载后 chief 的聚焦块（turn 175，497 字，较旧格式 −89%）里「下一步：做项目动态后台统计」仍是 12-27 的旧任务（P7.23，12-29 已完成）——外部记忆（项目册）未被维护，机制每轮把过期下一步推给参谋长。27 个项目只有 3 个有 short_goal。
- 改动：`ProjectStore.add/update` 为 goal/next 各记 `goal_updated_at`/`next_updated_at`（只在该字段被改写时刷新；清空为 null；旧册读侧补 null）；`staleGoalMarker()`（>7 天，旧册回退项目级 `updated_at`）接入 brief/list 的「目标/下一步」行与聚焦块；回复规约新增「next 完成后改写或清空」。
- 验证：check 0；selfcheck **413/413**（+2）；parity 全绿；重载 applied，chief 无 `model/selection` 事件。
- 已知局限：当前激活项目的 goal/next 是旧册（无字段级时间），回退用的 `updated_at` 因今天的根会话换绑而很新，所以**这一次不会被标记**；参谋长（或用户）改写一次 `next` 后即进入正常跟踪。效果观察指标：journal 聚焦块中出现「可能过期」的次数应先升后降；brief/list 中 stale next 的项目数。
- 「注意力/记忆有效性」评估结论（15:00）：机制噪声与模型重置有 live 证据地消除；注意力作为行为指标需一周对照（重复派活、漏跟进在途、每回合工具调用数、主观打分）；记忆有效性本轮零改动，不改口。
- **未做/需用户拍板**：① 重载时机——重载曾与 chief 模型 selection 回到 opencode 同秒（docs/65 §6.4），本轮未执行任何重载；建议在 chief 空闲、当前模型已发出过一次请求后重载。② 工具契约变更（`assistant_session_send` 增 `kind: dispatch|report`、`auto_receipt_enabled` 开关、marker 带 requestId）见 §4。

## 3. 异模型团队论证汇总

| 成员 | 模型 / 档位 | 视角 | 对「注意力」前提 | 对 P7.28 的最强质疑 |
|---|---|---|---|---|
| glm54-mechanism | zai glm-5.4 · high | 状态一致性 / 路由 | 不成立；是插件状态一致性故障 | 回复识别押在可丢失状态上；无法判定时照发是错的；steer 打断 |
| glm53flash-context | zai glm-5.3-flash · max | 认知负荷 / 上下文结构 | 本次不成立；长期是「稀释」不是「错向」 | fail-open 残余；聚焦块 undefined；双次注入 |
| glm53-redteam | zai glm-5.3 · high | 红队 | 错误标签；纯代码路径 | 兜底路径 fail-open + id 启发式 + 跨周期去重残留 |
| deepseek-review（异族，opencode-2） | DeepSeek v4.1-flash · high | 家族盲区复核 | 同判前提不成立 | **混合回合漏发**（先判已消费就发）；在途分钟龄每分钟变文本；report/dispatch 需支持「回复旧任务+派新活」 |

**异族成员**：首轮预检时 opencode 各渠道额度耗尽、deepseek/xiaomi 余额为负，全部 ⛔；用户随后新增 `opencode-2`，但 profile YAML 一度解析失败（见 §2 重载记录）。修复后子会话策略与 mroute 渠道表均已生效，13:2x 补派 `opencode-2/deepseek-v4.1-flash` 完成异族复核，三条意见全部采纳（§2.2）。

### 四问结论（三方独立结论一致处标 ✦）

| 问题 | 结论 | 置信 | 要点 |
|---|---|---|---|
| 1. 参谋长为何注意力没聚焦？ | ✦ **前提不成立**：三次误投全是 `auto-receipt`，chief 无对应工具调用；模型既未发起也看不见 | 高 | 若保留「注意力」一词，应指「机制注意力没有回合范围」 |
| 2. 缩短上下文窗口限制？ | ✦ **不作为事故对策**；长期卫生按「裁剪工具结果 → 台账外置 → 再谈压缩/交棒」 | 高（与事故无关）/ 中（交棒风险） | 1M 窗口、无压缩、线性增长是真问题；但更频繁交棒会改 session id，**反而放大 RC2** |
| 3. 提高信息更新频率？ | ✦ **无关**；病灶是「质」不是「频」 | 高 | 聚焦块每步重注入且曾 undefined、skill-catalog/AGENTS 各注入 2 次、stale 提醒 24h 粒度；盲目提频放大噪声 |
| 4. 重构上下文结构？ | **值得做、独立议题**（P1/P2） | 中高 | 工具 I/O 84% 来自宿主工具面（tool-result-pruner 关闭）；personal-core 注入块仅 ≈2%，重构它对占用帮助有限，对判断质量或有帮助，需 A/B |
| 5. 加路由防呆？ | ✦ **要加，但加在回执通道语义**，不是发前目标校验/确认门 | 高 | 目标本就正确；确认门对回执零作用；跨区白名单会误伤合法指挥 |

### 三方共识 vs 分歧
- 共识：fail-closed；只 queue 不 steer；用户接管识别；尾窗/上限收紧；`kind: dispatch|report` 显式语义（P0 候选）。
- 分歧：尾窗 30 分钟是否够（无任务时长分布数据）——本实现保守取 30 分钟且常量可调；「已回复方 TTL 内新派活是否被回执」——机制成员担心丢失，实际 `record()` 会重新武装（已测）。
- 成员们「不同意的主流看法」：缩短窗口当事故处方；提高刷新频率；自动回执默认全开；「开确认门就能防」。

## 4. P0 / P1 / P2 改进清单

| # | 改什么 | 预期效果 | 成本 / 风险 | 验收 | 状态 |
|---|---|---|---|---|---|
| **P0-1** | 回执通道：noteReply + 回合级范围 + fail-closed + 只 queue + 用户接管 | 事故形态不再发生；无关回合零回执 | 已实现；风险：无法判定时少发（可主动查） | selfcheck 409/409；真机重放「重载后回报」`pendingForTarget(chief)` 为空 | ✅ 0.9.47 工作树，**待重载** |
| **P0-2** | 择机重载 0.9.47 并真机验证 | 修复生效 | 重载可能重置 chief 模型 selection（docs/65 §6.4） | 重载后：裸 UUID 成功、pending 落盘、错误回合回执、无关回合不回执 | ⏳ 需用户定时机 |
| **P0-3** | `assistant_session_send` 增 `kind: dispatch\|report`（缺省 report，仅 dispatch 登记 pending） | 根除反向登记（不再靠状态推断） | 已实现（用户批准）；漏传 kind 只丢回执不误投，返回体给提示 | dialog×receipts / session-routing 用例覆盖 dispatch/report/混合；真机：参谋长派活后对方回合有回执 | ✅ 0.9.49-p7.30 已重载 |
| **P1-1** | 回执独立小额度（如 1 条/60s），不占手工 3 条/60s | 回执不会把 chief 的手工发送挤到 E_RATE | 限流语义变更（契约） | 3 条回执后手工发送仍放行 | 📋 |
| **P1-2** | 持久化韧性：save 失败 warn；损坏文件改名备份+告警；多实例写合并 | 防 RC1 复发与无痕失忆 | 低 | 两 tracker 交替写后重载两侧条目都在 | 📋 |
| **P1-3** | 子会话投递路径（`subagents.sendMessage`）事件形态采集；若非 user/message 则补消费判定 | 避免对子会话目标静默无回执 | 需真机样本 | 子会话投递 + 回合结束集成用例 | 📋 |
| **P1-4** | 工具结果分级裁剪：宿主 `tool-result-pruner` / 大输出落盘只回路径+≤3 行结论；派活契约/回报列白名单 | 直接砍 84% 大头，保记忆连续性 | 见下方量化：pruner 对参谋长只触及 4% 的结果（23% 体积），且恰是长文件/技能说明这类「中间有用」的；需与 compaction-basic 一起启用（LLM 摘要有损、模型切换即压缩） | 同场景 token 前后对比；journal tool/result 占比下降 | 📋 建议先不动宿主压缩；按需 `/compact` 时把 pruner 阈值提到 32768 |
| **P1-4 量化（chief journal 321 条 tool/result）** | 默认 8192/4096/1024：会剪 13 条（4.0%）、约 15.5 万字（tool/result 体积的 22.8%）；超阈值来源 grep 3 / read 5 / skill 2 / session_list 2 / brief 1，最大 grep 32K、read 31K、skill 22K/18K。阈值 32768：0 条。74% 的结果 <2000 字，pruner 触及不到——参谋长的体积问题是「次数多」而非「单条大」 | — | — | `tmp/tool-result-distribution.mjs` | — |
| **P1-5** | 聚焦块瘦身（≤1K）、事件驱动刷新；skill-catalog/AGENTS 双次注入去重为替换式单次 | 提高信噪比与新鲜度 | 低–中 | journal 中聚焦块 ≤1K、注入计数 1 | ✅ 最小版 0.9.48-p7.29：只留滚动态（激活项目 4 行 + **在途派活**（回执账本反向视图，记录时存目标标题）+ **项目动态**（≤5 分钟/≤1 小时有动态 top-3，粗粒度桶）），固定路由说明移入回复规约，≤1000 字；双次注入去重待查 |
| **P2-1** | 回执正文改「状态行 + ≤120 字摘要」；审计加消费证据字段（consumedTurn） | 降低误投伤害 | 低 | 审计字段存在 | 📋 |
| **P2-2** | `auto_receipt_enabled` 总开关（默认开）；回执联动确认门 | 可快速隔离 | 契约变更 | 开关关闭后零回执 | 📋 |
| **P2-3** | 尾窗/上限改滑动（有工具调用或 subagent-settled 即刷新）；收官保留末条额度 | 长任务不丢最终回执 | 中 | 消费后 45 分钟完成仍收到末条 | 📋 |
| **P2-4** | 异族复核：在 mroute 渠道表登记 `opencode-2` 并放开子会话模型选择后，派 deepseek/qwen 独立评审本报告 | 补家族多样性 | 低 | 异族报告落 `docs/66-team/` | ✅ `opencode-2-deepseek-review.md`，三条意见已采纳并修（§2.2） |
| **不做** | 发前目标校验 / 跨区白名单 / 逐条确认门 / 缩短窗口当事故处方 / 提高刷新频率 | — | 对事故零作用，且误伤合法指挥 | — | ❌ |

## 5. 证据链薄弱点与补验证

1. **RC1「profile 改写 → 重载 → 丢 pending」**：由两文件 mtime（23:39:59Z / 23:40:14Z）+ 裸 UUID 在 23:41:01Z 成功 + 同窗口无其他改动/重启推断；无 cordis 生命周期日志。补：受控复现（投递 → 改 patch → 观察 tracker 重建）；dialog.js 回执登记失败目前被 try/catch 吞掉，建议 warn。
2. **token 估算仅量级**：1.23M 字符按 /2.2 粗估；护栏自身的 50–64% 档位是更可靠的水位证据。
3. **0.9.47 未真机装载**：selfcheck ≠ 真机；错误回合（429）回执兜底在 live 无样本。
4. **护栏抖动**：12-30 08:09:28Z 回撤、08:09:38Z 又提醒，疑两套用量估计交替，待查。

## 6. 操作建议

- 重载 0.9.47：选 chief 空闲、当前模型已发出过至少一次请求（requestHeader 已是新路由）之后；重载后立即 `self_spec` 核对模型。
- 若要异族成员：在 mroute 渠道表登记 `opencode-2`（当前仅额度插件可见）并在子会话模型选择里放开；之后按 §4 P2-4 派发。
- 取证工具：`tmp/journal-probe.mjs`（多帧 zstd journal 只读探针：`--stats` / `--ctx TURN` / `--grep` / `--from/--to`），不入发布。

## 附：本轮文件

- 改：`lib/tools/receipts.js`、`lib/tools/dialog.js`、`lib/persona.js`、`selfcheck/session-receipt.test.mjs`、`selfcheck/dialog.test.mjs`、`selfcheck/persona.test.mjs`、`package.json`、`bundle-v2/{package.json,lib/tools/receipts.js,lib/tools/dialog.js,lib/persona.js}`、`README.md`（版本行）
- 追加注记：`docs/61` §8、`docs/65` §7
- 新增：`docs/66`（本文）、`docs/66-team/*`（证据包 + 三份独立报告）、`tmp/journal-probe.mjs`
