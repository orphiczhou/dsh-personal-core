# 红队评审 · 参谋长「注意力错发」复盘与 P7.28 修复（glm-5.3）

## ① 对「注意力」前提的反方意见

证据包 §5 自证：事故窗口内 chief 两次手工发送目标正确、内容切题，没有注意力失误证据。「注意力错发」是错误标签——真相是 RC1（重载丢状态）+RC2（无 pending 即反向登记）+RC3（回执不看回合内容）的纯代码路径，与模型认知无关，turn 10 同样触发。凡瞄准「模型注意力」的措施对本案无效。用户原话 1.8%、工具 I/O 84% 是真实健康债，但属另一问题，不应混入本案因果链。

## ② P7.28 攻击场景表

两个结构性缺陷先行。S1：`deliverReceiptToSession` 直连 sessionController.prompt，绕过 `session_send_confirm` 确认门与 cwd 校验（仅共用限流/审计）——开确认门防误投对自动回执无效。S2：判定不了就「照发」（fail-open）——对抗的恰是误投类事故，默认应 fail-closed。

| 场景 | 后果 | 测试 | 补测 |
|---|---|---|---|
| 兜底门控失效：turn/end 无 data.turn（真机未验）、快照形态漂移（user/message 改名、kind 变体）→ turnEvents=null | 429 错误回合向全部 pending 照发：旧 bug 在未测路径复活 | 部分（桩均带 data.turn） | 真机形态采集；断言 skipped 而非 sent |
| subagent 投递路径（L612）journal 形态未知，若非 kind=user | 消费永不判定→回执对子会话目标静默死亡 | 否 | 子会话投递+回合结束集成用例 |
| 快照截断丢回合首条 user/message | consumedAt 永不置位→永不回执，TTL 静默清理 | 否 | 截断快照用例+滞留告警 |
| 30min 尾窗/8 条上限 vs 长任务（重启间隔>30min 同理） | 收官回执被 drop/isExhausted 吞掉 | 否（L301 仅 61s 档） | 消费后 45min 完成回合仍发末条 |
| id 启发式误判：user/message 正文 include 来源 id（汇报惯引会话 id，被语音/第三方转述回流） | 误开/续期回执链，尾窗内每回合发无关收尾文本——mild 版仍存活（120min→30min/8 条） | 否 | 正文含 id 但不在首行标记区→不算消费 |
| 去重跨周期残留：record 保留旧 lastReceiptHash；同来源多派活共用一条 pending | 新周期首条同文回执被误吞；并发任务回执不可区分 | 否 | 跨周期同文+多任务并发 |
| 多实例覆盖写（save 无锁无合并）、损坏静默清空、save 失败无日志 | 双实例互踩丢 pending=RC1 复活；磁盘异常后无痕失忆 | 否 | 损坏改名备份+告警；save 失败 warn |

## ③ 四方向的反例

- **缩短窗口**：与本案因果无关；压缩销毁复盘赖以成立的原始 journal；更糟：压掉 user/message 会让消费判定退回 fail-open 照发，反向扩大误投面。
- **提高刷新频率**：「当前聚焦」已占 6% 且项目名 undefined（垃圾更高频地进）；加重上下文压力与状态 churn；对 pending 丢失零作用。
- **重构结构**：事故响应期大重构=主动引入新风险；59% tool/result 的正解是定点启用 tool-result-pruner（现 disabled），不是整体重构。
- **路由防呆**：工具层确认门拦不住自动回执（S1）；逐条确认拖慢指挥（本案 67 分钟 4+ 次合法跨区发送）；跨区白名单误伤 chief→mroute/元方法论 的正确发送（全局目标本是设计决策）。

前三者与工具层确认门版防呆均属「看似相关、对本次事故无效」；有效防呆在回执通道：按 dispatch requestId 锚定+按次 opt-in。

## ④ 证据链薄弱点与补验证

1. **最弱环**：RC1「profile 改写→重载→丢 pending」仅凭两文件 mtime 推断，无插件重载日志；dialog L669-684 try/catch 吞掉登记失败——「record 从未成功」与「重载丢失」journal 签名不可区分。补：cordis 生命周期日志；受控复现（投递→重载→观察重建）；record 失败 warn。
2. **token 估算仅量级**：字符→token 系数不定。补：读宿主真实 usage 计量。
3. **0.9.45 未实验重现；0.9.47 未真机装载**（§7 自述），selfcheck≠真机。补：真机重载复现、429 回合回证实测。

## ⑤ P0/P1/P2

- **P0-1 回执通道 fail-closed+确认对齐**：无法判定消费改「跳过+日志」；deliverReceiptToSession 联动 session_send_confirm 或独立 auto_receipt 开关。预期：封死兜底复活路径。风险：旧宿主回执失效须以 skipped 暴露。验收：②行 1 负例+真机 429。
- **P0-2 消费锚定 requestId**：marker 首行带投递 requestId，匹配限首行标记区，includes(id) 仅回退。预期：封死 id 误判。成本：marker 契约变更需用户确认。验收：②行 5 负例。
- **P1-1 尾窗/上限改滑动**（有工具调用或 subagent-settled 即刷新）+收官保留末条额度。验收：②行 4。
- **P1-2 持久化韧性**：save 失败 warn；损坏改名备份+告警；多实例写策略。验收：②行 7。
- **P2**：record 清 lastReceiptHash；consumedTurn 用起来或删（现只写不读）；审计加消费证据字段。

## ⑥ 置信度

高（代码级可复核）：S1/S2、id 误判、跨周期去重、多实例覆盖、④-1。中：30min 尾窗是否够用（无任务时长分布数据）。低：快照截断、subagent journal 形态（依赖宿主实现细节）。总判：P7.28 方向正确（误投从状态机必然降为启发式偶发），但 fail-open 兜底+文本启发式+硬窗使其更接近「降噪」而非「修复」，且最危险的兜底路径未被测试覆盖。
