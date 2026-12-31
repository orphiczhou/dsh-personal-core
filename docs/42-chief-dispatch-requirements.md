# 42 · 参谋长「项目级总调度」需求确认单

> 日期：2026-12-27 · 需求方：冬冬（周雨熹）/ 周大成 · 需求确认人：参谋长会话（chief, D:\DSH助理）
> 依据：docs/41-chief-dispatch-capability-gap.md（能力差距分析）+ 冬冬 2026-12-27 语音口述确认的工作模式。
> 实施工作区：D:\Codes\dsh-personal-core（@local/dsh-personal-core，部署版即本仓）。
> 状态：**已确认，交开发根会话实施 P0**。

---

## 0. 一句话目标

参谋长只做**指挥、调度、分派、跟踪、验收**，不亲自执行；对 DSH 范围内各工作区项目做排布，帮用户盯住每个项目的进展、阻塞、下一步。项目内的活由**项目根会话**带自己的团队去干。

## 1. 用户已确认的工作模式（冬冬口述，原文要点）

1. **一个项目的根会话不止一条**。根会话上下文用到约 50% 时，用户会**换一条新会话（同项目、同层级接棒）继续上一个任务**——接棒的新会话必须还能挂在这个项目上，任务链不能断，旧会话的记录不能丢。
2. **项目级进度视图必须要**。这种「项目根会话接棒」的模式下，没有一屏看全项目的视图，总调度就无从谈起。
3. **跨会话对话可用**——用户表示这一块还没想透，认为参谋长的判断可能对。→ 列为开放问题（§4），不阻塞 P0；涉及下放权限的先做只读、受控。

## 2. 需求清单（P0 = 本次要落地）

| # | 需求 | 要求（做什么） | 验收标准 |
|---|---|---|---|
| P0-1 | 项目册绑定根会话（支持多条 + 接棒） | 项目记录不再只有单个 `last_session_id`。新增根会话登记：`root_sessions: [{id, title, status(active/handed_off/closed), attached_at, handed_off_to?, note?}]` 与当前 `active_root_session_id`。`assistant_project update` 支持绑定/换绑根会话（如 `root_session_id`，可选 `handoff_from`）；换绑时旧根会话标记 handed_off、新会话追加，不覆盖历史。`list`/`brief` 显示当前根会话与接棒链。 | 同一项目可登记 ≥2 条根会话并保留历史；brief 能看到当前 active 根会话；旧 projects.json 无此字段时读侧兼容不报错。 |
| P0-2 | 多子会话跟踪（追加不覆盖） | 项目内 `assistant_run` 派出的子会话记录由单槽改数组 `sessions[]`（id/name/created_at/last_run_at…），每次派发 append；`assistant_continue` 支持指定会话（缺省仍取最新，兼容旧行为）；读侧兼容旧 `last_session_id`。 | 同项目连续 run 两次，两个会话都在；continue 可指定任一旧会话；旧数据可读。 |
| P0-3 | 项目级进度视图（一屏） | `assistant_brief` 每个项目行给出：状态 / 目标 / 下一步 / 当前根会话（+接棒数）/ 活跃子会话数 / 最近活动摘要；`assistant_project list` 同款信息可用。全部来自项目册已有字段（P0 只做聚合展示，不新增扫描）。保持可读性：26 个项目也不能糊成一团。 | brief 一屏可看出每个项目的「目标 / 下一步 / 状态 / 根会话 / 活跃会话数」；无根会话或数据缺失时降级显示不报错。 |
| P0-4 | 试点 SOP 固化为可复用流程资产 | 把 docs/41 §6 试点方案 + 接棒约定（技能/实践）写清：派活任务书模板（目标、验收标准、产出路径、回报纪律）；根会话到 50% 时用 session_handoff 换新会话，新会话向参谋长登记接棒；参谋长如何跟踪、催办、验收、落账。 | 落到参谋长工作区专属技能或仓库 docs，参谋长可照单执行。 |

## 3. 设计约束

- **只改必要处**：向后兼容旧 `projects.json`（旧字段保留读）；不破坏现有 9 个 `assistant_project` action、`assistant_run/continue`、`assistant_brief` 现行为。
- **写操作只由参谋长/用户触发**：接棒登记可由参谋长 update，或由新根会话发起（但项目册写入仍走 assistant_project；是否允许子会话写留 P1 讨论）。
- **不做**（超出本次）：桥工具权限下放（P1-1）、值守补能（P1-2）、根会话产出回执（P1-3）、验收落账字段（P1-4）、项目变更历史 journal（P2）、LAN 联动（P2）、总调度面板界面（P2）。
- **测试**：改动需带可复跑的验证（至少覆盖：旧数据兼容、多根会话接棒、多子会话 continue 指定旧会话、brief 聚合输出）。产出证据路径 + 命令结果。
- **文档**：更新本仓 README/docs 相关说明；变更摘要写回 docs/42 或新增交付记录。

## 4. 开放问题（不阻塞 P0，P1 前和用户确认）

- 跨会话对话/桥工具只读能力是否下放给参谋长派出的子会话（root-only 现限制，docs/41 §3.2）？
- 接棒识别：新根会话由谁登记（参谋长发现新会话后 update，还是新根会话自报）？首选「参谋长在 session_list 看到更新的根会话 → update 换绑」，同时保留自报。

## 5. 实施与回报

- 实施方：D:\Codes\dsh-personal-core 工作区根会话。
- 交付：代码改动（含测试）+ 一份短交付说明（改了什么、测试结果、如何回滚）。
- 回报：完成后向参谋长会话回报 ≤300 字摘要；若被阻塞，先回报阻塞点。

## 6. 实施交付记录（2026-12-27）

- **P0-1 项目册根会话绑定**：`lib/projects.js` 新增 `root_sessions[]` / `active_root_session_id` 读侧归一化与 `bindRootSession()`；旧根换绑时 `status=handed_off` + `handed_off_to`，新根 append `active` + `attached_at`，可选 `note`；`assistant_project update` schema/执行支持 `root_session_id`（可选 `handoff_from`、`root_session_title`、`root_session_note`），add 也可首次绑定；旧/已 handed_off id 重绑拒绝，当前 active id 幂等。
- **P0-2 多子会话**：`lib/projects.js` 新增 `sessions[]` 读侧归一化（旧 `last_session_id/last_child_name/last_run_at` 自动合成一条）与 `recordRunSession()`/`touchSession()`；`assistant_run` 每次派发追加，旧标量镜像保持最新兼容旧读者；`assistant_continue` 新增可选 `session`（id 或唯一 name，缺省仍最新；跨树 `agents.resume` 也按指定目标）。
- **P0-3 聚合视图**：`lib/format.js` 新增 `formatProjectProgressLines()`；`assistant_project list` / `assistant_brief` 每项目固定 3 行聚合：状态、当前根会话+接棒数、活跃子会话数、目标、下一步、根会话链+子会话 id 列表+最近动态缓存；全部只读现有字段，不新增扫描，缺字段/坏数据降级占位。
- **P0-4 SOP**：新增 `docs/44-chief-dispatch-pilot-sop.md`（派活任务书模板、根会话 50% `session_handoff` 接棒登记、跟踪/催办/验收/落账、试点跑法与故障处理），README 工具表同步更新。
- **测试**：新增 `selfcheck/chief-dispatch-p0.test.mjs` 4 项（旧数据兼容/坏字段容错、多根会话接棒与工具换绑、run 两次+continue 指定旧会话/名称/跨树、26 项目 brief/list 聚合与降级）；全量 `npm.cmd run check` exit 0、`selfcheck` **312/312**、parity `diff: []`。
- **改动文件**：`lib/projects.js`、`lib/format.js`、`lib/tools/project.js`、`lib/tools/run.js`、`lib/tools/brief.js`、`selfcheck/chief-dispatch-p0.test.mjs`、`docs/44-chief-dispatch-pilot-sop.md`、`docs/42-chief-dispatch-requirements.md`、`README.md` 及 `bundle-v2/` 对应同步副本。
- **回滚**：运行态回退可用 `bundle-v2/` 同步副本/上一发布包恢复 5 个 lib 文件与 README/docs；`projects.json` 向后兼容，旧版本可忽略新增 `root_sessions/sessions` 字段并继续读 `last_session_id/last_child_name/last_run_at`（新字段不删除历史，无需数据迁移；不要手改用户 projects.json，本次未改运行数据）。测试改动可直接回退新增测试文件与对应断言。
