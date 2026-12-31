# 证据包 · 参谋长「注意力错发」事件复盘（供异模型团队独立论证）

> 时间：2026-12-31 10:50 (Asia/Shanghai) ｜ 取证人：dsh-personal-core 根会话 session-ecd86554 ｜ 只读取证，未改任何运行数据
> 用途：`docs/66` 主报告的附录；团队各成员**必须**以本包的事实为约束，但**结论与建议必须独立形成**。本包不含建议。

## 0. 一句话事实

用户看到的「参谋长把元方法论的信息发到了 mroute 会话 9c5d0545」，经 chief journal、mroute journal、`audit/session-send.jsonl`、profile 文件时间戳四方交叉核实：**参谋长两次手工发送的目标都是正确的（8993a0b3 元方法论根会话）；发到 mroute 的是插件 personal-core 的「自动回执」机制在一条过期的反向 pending 上，把参谋长回合的收尾文本当作回执投给了 mroute。** 这是机制误投，不是模型选错目标。

## 1. 涉及会话

| 简称 | session id | 工作区 | 角色 |
|---|---|---|---|
| chief（参谋长） | session-9a7386f5-9a92-4988-8786-e5bf8ad03a0c | D:\DSH助理 | 跨项目指挥者，对用户直接汇报 |
| mroute | session-9c5d0545-8083-479c-80e1-ab860997686c | D:\Codes\DSH小插件 | 模型路由插件（plugin-mroute）开发会话 |
| 元方法论 | session-8993a0b3-a8cc-4769-a040-4b393cdba7e7 | — | 00:38Z 两次手工发送的**正确**目标 |
| pc（本会话） | session-ecd86554-8dfd-453c-939a-2766d068386e | D:\Codes\dsh-personal-core | 复盘与修复 |

## 2. 时间线（UTC；+8h = 本地）

| 时刻 | 来源 → 目标 | 类型 | 证据 |
|---|---|---|---|
| 12-30 05:35–05:36Z | （磁盘） | P7.27 源码写入工作区（dialog.js / receipts.js / index.js / package.json=0.9.46） | 文件 mtime |
| 12-30 23:30:58Z | 用户 → chief | 用户语音输入（抱怨动态路由把月额度用尽的渠道仍列为可用） | chief journal seq 2965–2968, turn 165 |
| 23:31:11Z | **chief → mroute** | 手工 `assistant_session_send`（正确），len 781 | audit 23:31:12.702Z；chief seq 2970 |
| 23:31:17Z | chief | turn 165 结束 | chief seq 2976 |
| **23:39:59Z / 23:40:14Z** | （profile） | `profiles/desktop/package.json` 与 `cordis.patch.yml` 被改写 → cordis 重载插件（含 personal-core） | 两文件 LastWriteTimeUtc；工作区同窗口**零**文件改动、宿主进程未重启（主进程 12-29 23:26Z 启动） |
| 23:41:01.9Z | **mroute → chief** | 手工 `assistant_session_send`（**裸 UUID**），len 888；成功 | mroute seq 2691；audit 23:41:04.478Z |
| 23:41:04Z | chief | turn 166 开始，消费 mroute 的回报 | chief seq 2978–2981 |
| **23:41:12.6Z** | chief → mroute | **自动回执** len 287（内容=chief 对 mroute 修复的总结），以 steer 插进 mroute 正在运行的 turn 11 | audit 23:41:12.628Z；mroute seq 2695–2700 |
| 12-31 00:37:55Z | 用户 → chief | 用户语音输入（元方法论/设计者反馈/做消融实验） | chief seq 2986–2989, turn 167 |
| 00:38:07Z | **chief → 元方法论 8993** | 手工发送（**正确**），len 938 | audit 00:38:08.655Z；chief seq 2991 |
| **00:38:15.5Z** | chief → mroute | **自动回执** len 239（「已转给元方法论根会话 8993a0b3…」），唤醒 mroute 新回合 turn 12 | audit 00:38:15.551Z；mroute seq 2706–2711 |
| 00:38:37Z | 用户 → chief | 用户语音输入（补充「第一人称视角是否被贯彻」） | chief seq 2999–3002, turn 168 |
| 00:38:45Z | **chief → 元方法论 8993** | 手工发送（**正确**），len 451 | audit 00:38:46.831Z；chief seq 3004 |
| **00:38:52.7Z** | chief → mroute | **自动回执** len 217（「已把第一人称视角…补进消融实验…」），唤醒 mroute turn 13 | audit 00:38:52.718Z；mroute seq 2715–2720 |
| 00:38:31Z / 00:39:01Z | mroute | 两个被唤醒的回合各回复一次后结束（各花一次模型调用） | mroute seq 2712–2714, 2720–2722 |
| 01:41Z | — | 反向 pending 达 120 分钟 TTL 过期；此后 chief 回合不再回执 mroute | 01:58–02:02Z chief 多次回合结束无 auto-receipt |

补充样本（0.9.46 已生效期间，02:01–02:02Z）：`c86aefda → 1c30` 02:01:16Z 派活；1c30 的 turn 2（由 **chief** 的消息触发、内容是「交接已转交新根会话」）结束时，02:02:17Z 又给 c86aefda 发了一条自动回执——同一类噪声的 mild 版本（pending 在回执后从不清除、不看回合是否处理过来源消息）。

## 3. 机制（代码事实）

- `assistant_session_send`（lib/tools/dialog.js）：投递成功后，若本次调用是「回复一个 pending」则清掉该 pending，**否则**登记一条新的 pending：`target ← source`（语义：target 之后的回合结束要自动回执给 source）。0.9.45 及之前 pending 只在内存；0.9.46 起落盘 `$DSH_HOME/personal-core/session-receipts.json`。
- 自动回执（lib/tools/receipts.js）：目标会话 `agent/turn-stopping`（0.9.46 另加 `session/event turn/end` 兜底）时，取**本回合最后一段 assistant 文本**压成一行（≤300 字），发给所有 pending 里的来源会话；同文 hash 去重；与手工发送共用「同目标 60s/3 条」限流并写审计（只存 sha256/长度）。pending TTL 120 分钟，**发过回执也不清除**。
- 跨会话消息在目标 journal 里是 `source.kind=user` 的 user/message，只靠首行标记区分（手工：「【来自…代用户转达，非用户本人输入】」；自动：「【自动回执 · 回合结束 · 非用户本人输入】」）。两种都会唤醒目标会话一个回合（空闲→新回合；忙→steer 插入）。
- 插件重载（profile 改写/热重载/重启）会重建 tracker；0.9.45 的纯内存 pending 随之丢失。

## 4. 误投链条（逐步）

1. 23:31Z chief 派活给 mroute → 内存 pending `mroute ← chief`（当时 live 是 0.9.45，无持久化）。
2. 23:40:14Z profile 改写触发 personal-core 重载 → pending 丢失；同时从磁盘装上 0.9.46（所以 23:41 裸 UUID 成功）。
3. 23:41:04Z mroute 显式回报 chief → 查不到 pending → 判为「新派活」→ **反向登记 `chief ← mroute`**。
4. 此后 chief **每个**回合结束（不论是谁触发、在谈什么）都把收尾文本回执给 mroute：23:41:12（处理 mroute 回报的回合，尚算相关）、00:38:15、00:38:52（用户在谈元方法论，与 mroute 无关）。
5. 01:41Z TTL 过期才停止。

三条根因：RC1 重载丢状态（已由 0.9.46 持久化解决）；RC2 「无 pending 即新派活」的反向登记无法识别回复（多次回报同理）；RC3 回执不区分回合是否处理过来源消息，且发过不清。

## 5. 上下文结构量化（chief journal，到 00:38Z 的 turn 167）

- 窗口：`request/context.contextWindow = 1,000,000`（opencode-go / deepseek-v4.1-flash）。
- 累计 journal 文本 **≈1.23M 字符**（粗估 40–60 万 token，约窗口 50–60%；字符→token 系数不确定，仅作量级）。线性增长：turn 30 ≈ 322K → turn 100 ≈ 943K → turn 167 ≈ 1.23M。
- **无任何压缩**：DSH 插件表里 `compaction-basic`、`command-compact`、`tool-result-pruner` 均 disabled，仅 `image-offload` 启用。

| 类别 | 条数 | 字符 | 占比 |
|---|---|---|---|
| tool/result | 312 | 719,882 | 59% |
| tool/ptc-dispatch（PTC 派发回显） | 68 | 156,513 | 13% |
| tool/call 参数 | 312 | 137,586 | 11% |
| system/message（personal-core「当前聚焦」块，逐步重注入，宿主以「替换早期指令」去重） | 15 | 67,873 | 6% |
| assistant 文本 | 391 | 35,434 | 3% |
| developer/message | 8 | 25,273 | 2% |
| **用户原话（语音转写）** | 151 | 21,710 | **1.8%** |
| skill-catalog（注入 2 次） | 2 | 17,135 | 1.4% |
| subagent-settled 通知 | 17 | 15,520 | 1.3% |
| agent-instructions（AGENTS.md，2 次） | 2 | 5,341 | 0.4% |
| runtime-context | 6 | 4,089 | 0.3% |
| 其余（ptc-mode / model-selection） | 12 | 2,247 | 0.2% |

- 工具 I/O（result + call + ptc 回显）合计 **≈84%**；persona/指令块（agent-instructions + skill-catalog + runtime-context）≈ 26K 字符（2%）。
- 「当前聚焦」块每步重注入，且显示 **「激活项目：undefined（D:\Codes\dsh-personal-core）」**——项目名字段取不到（个人核心 focus 变量的小缺陷）。
- 用户输入均为语音转写长句；chief 的回合多为「读简报/派活/收回报」型短回合（172 回合、386 次模型请求、321 次工具调用）。
- 事故窗口内 chief 的两次发送目标正确、内容切题；**没有证据表明 chief 的「注意力」在选目标时出错**。用户感知到的「错发」来自回执机制。

## 6. 现有护栏（事实）

- 跨会话投递：目标全局可见、无白名单；首行强制「非用户本人输入」标记；同目标 60s/3 条；审计只存 sha256/长度；`session_send_confirm` 开启时需 `confirmed_by_user=true`。
- 自动回执：同限流、同审计；TTL 120 分钟；同文去重；纯确认/无工具回合标「未开工/未完成」。
- 上下文护栏：personal-core 注入 `context_guard` systemPrompt 段（50%/65% 水位提示，docs/48）；docs/61 记录其 live 触发尚未验证。
- 模型选择：热重载曾与 chief 模型 selection 回落到 opencode 同秒出现（docs/65 §6.4），重载时机需人工决定。

## 7. 本轮已做的修复（0.9.47-p7.28，工作树未 commit、未重载）

- `noteReply`：显式回报改为标记 `repliedAt`（TTL 内保留），不再删除 pending → 重载后/多次回报仍识别为回复，不反向登记；来源再派活时重新等待回执。
- 回合级回执范围：仅当结束回合的事件切片里存在含来源会话 id 的 user/message（排除【自动回执】通知）时发回执并记 `consumedAt`；之后 30 分钟尾窗内的回合仍可回执；超过尾窗或 8 条上限则丢弃 pending；未消费前保留。
- 快照无 user/message 或无 turn 标注 → 退回旧行为（照发）。
- 验证：check exit 0；selfcheck 407/407（新增 5）；verify-parity dist 37/37、lib 122/122、版本一致。

## 8. 用户/参谋长提出的四个问题（**不是**预设答案）

1. 参谋长为何注意力没聚焦？（先回答：这是不是「注意力」问题？）
2. 是否应缩短上下文窗口限制（更早压缩/交棒）？
3. 是否应提高信息更新频率（简报/记忆/项目册刷新）？
4. 是否应重构上下文结构（system 块、记忆、AGENTS、技能目录、工具清单、台账注入方式）？
5. 是否应加路由防呆（发前目标校验/确认）？

## 9. 输出要求（每位成员）

写 MD 到任务书指定的绝对路径；结构：① 对「注意力」前提的判断（基于证据，可反驳）② 四问逐一论证（每条：立场/证据/反例/置信度）③ 对 P7.28 修复的评审（会漏什么、会误伤什么）④ P0/P1/P2 建议（每条：改什么、预期效果、成本/风险、验收方式）⑤ 你**不同意**的主流看法（至少一条）。不要复述本包；不要读取其他成员的文件；不要修改仓库任何文件。
