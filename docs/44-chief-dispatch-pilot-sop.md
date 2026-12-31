# 44 · 参谋长项目级总调度试点 SOP（P0 配套）

> 配套：docs/42-chief-dispatch-requirements.md（需求确认单）、docs/41-chief-dispatch-capability-gap.md §6（差距分析试点方案）。
> 适用范围：参谋长（`D:\DSH助理` 的 chief root 会话）+ 2–3 个试点项目的根会话。P0 只落项目册字段、聚合视图与流程约定；桥权限下放、值守补能、验收字段、journal、LAN、面板留 P1/P2。

## 1. 角色与边界

- **参谋长**：只做指挥、派活、跟踪、催办、验收、落账；不亲自读大段代码或写代码，只在验收时读关键产出/证据。
- **项目根会话**：项目工作区里的 root 会话（`parent_session_id` 为空；当前标准 preset 带完整工具面），负责带自己的子会话/团队完成项目任务，并对参谋长回报。
- **项目执行子会话**：参谋长用 `assistant_run` 在自己树下派出的子会话，或项目根会话自己团队里的会话。参谋长派出的子会话用 `assistant_continue` 续聊；默认最新，P0 起可传 `session` 指定旧会话。
- **项目册写入**：P0 只由参谋长/用户通过 `assistant_project`（及 `assistant_goal`）写入；新根会话自报接棒时，仍由参谋长核对后 `assistant_project update` 落册。不手改 `projects.json` 绕过工具。

## 2. 项目册字段怎么用（P0）

每个项目记录（`projects.json`）新增/使用以下字段，旧文件缺字段自动按默认读，不要求先迁移：

- `root_sessions: [{ id, title, status: active|handed_off|closed, attached_at, handed_off_to?, note? }]`：项目根会话历史，appended-only；旧根不删除。
- `active_root_session_id`：当前有效根会话 id；无则 `null`。
- `sessions: [{ id, name, created_at, last_run_at }]`：参谋长经 `assistant_run` 派出的执行子会话数组；每次派发追加，不覆盖旧会话。
- 兼容镜像：`last_session_id / last_child_name / last_run_at` 仍保留并更新为最新（供旧读者/旧版本回退），但**不再**作为参谋长判定的唯一来源；`assistant_continue` 读侧优先 `sessions[]`，旧数据只剩 `last_session_id` 时照常工作。

### 2.1 首次绑定项目根会话

```text
assistant_project update id=<项目id或路径> root_session_id=<根会话id> root_session_title="项目根会话" root_session_note="试点启动"
```

绑定前用 `assistant_session_list workspace=<项目绝对路径>` 确认根会话 id（root：无 parent）；不要拿参谋长自己的子会话冒充项目根。

### 2.2 根会话接棒（换绑）

1. 旧根会话用到约 **50% 上下文**前，由根会话执行 `session_handoff`（`action:"status"` 看占用 → `action:"handoff"`，默认 `kind:"sibling"` 同项目同层级接替；`spawn:false` 只写交接文件也可）。交接文件保留任务、已完成、未完成、风险、关键证据路径、下一步。
2. 接棒的新会话进入项目工作区（同项目 root 会话），参谋长在 `assistant_session_list workspace=<项目路径>` 看到新的 root 会话 id，或新根会话按任务书回报自己接棒的 id/交接文件。
3. 参谋长核对后登记换绑（**不覆盖旧记录**）：

```text
assistant_project update id=<项目id> root_session_id=<新根会话id> handoff_from=<旧根会话id> root_session_title="接棒根会话" root_session_note="接棒自 <old>，交接文件 <path>，50% 阈值"
```

- `handoff_from` 可选但建议填：必须等于当前活跃根会话；不填时自动把当前活跃根标 `handed_off`。
- 工具行为：旧根 `status=handed_off`、`handed_off_to=<新id>`；新根 append 为 `active`，`active_root_session_id=<新id>`；传已 handed_off/closed 的旧 id 重绑会被拒绝，当前 active id 重复传为幂等（可改 title/note）。
- `status=closed` 留给后续收口（P0 无单独关闭 action）；不要通过删列表项/覆写历史来“清理”根会话。
- 自报接棒目前靠任务书约定（P1-3 做根会话产出回执）；P0 不自动感知新会话。

### 2.3 多执行子会话与指定续聊

```text
# 连续 assistant_run 两次 → sessions[] 自动保留两条，last_session_id 镜像最新
assistant_run project=<项目id> task="任务一" name="kid-one"
assistant_run project=<项目id> task="任务二" name="kid-two"

# 缺省续聊最新（兼容旧行为）
assistant_continue project=<项目id> message="继续推进最新任务"

# 指定旧会话（id 或唯一 name）；跨参谋长会话的恢复路径同样按指定目标
assistant_continue project=<项目id> session=<旧childId或唯一name> message="把旧任务收口"
```

`assistant_project list`/`assistant_brief` 的项目块会列 `活跃子会话 N` 与子会话 `name=id` 列表（最多显示 8 条，其余注明总数）；从输出取 id 或唯一名称填入 `session`。

## 3. 派活任务书模板（根会话版）

发给根会话建议一条 `assistant_session_send` 写全（每目标 60 秒最多 3 条、≤8000 字，避免拆成碎片）：

```text
【任务书｜<项目名>｜<任务短称>｜<日期>】
收件人：<项目根会话 id>（项目根会话）
派发人：参谋长 <参谋长会话 id>

一、目标（可验证）
<一句话目标 + 完成后用户/项目可获得什么>

二、范围与不做
- 允许改动：<路径/模块/工作区>
- 不做什么：<明确越界项，避免顺手扩大>

三、验收标准（DoD，逐条可检查）
1. <行为/功能验收>
2. <测试/命令或证据要求，例如 npm run check、selfcheck 实际通过数>
3. <文档/兼容/回滚要求>
4. <未验证限制如实列出>

四、产出路径
- 代码/文档：<绝对路径>
- 证据/日志/报告：<绝对路径或文件>

五、上下文与接棒约定
- 上下文约到 50% 时先 session_handoff，同项目同层级接棒；交接文件须写清进度、证据、未完成项。
- 接棒的新根会话沿用本任务链，不重做已完成工作；请把交接文件路径与新根会话 id 告知参谋长。

六、回报纪律
- 完成后：用 assistant_session_send 回报参谋长会话 <chief session id>，一段话 ≤3000 字：结论、改动/产出文件、测试命令与结果、未验证/残余风险。
- 阻塞时：先回报阻塞点、已尝试方案、需要用户决策的选项与代价，等待指示；不要静默卡住。
- 回报含证据路径；能用文件承载的长内容写文件，不在回报里粘贴大段代码/日志。
- 任务完成后参谋长会验收并更新项目册；验收前不要自行宣称完成。
```

派发前先看 `assistant_brief` 或 `assistant_project action=list`：确认项目状态/目标/下一步/当前根会话正确；目标或下一步缺失先用 `assistant_goal set`/`assistant_project update` 补齐。

## 4. 跟踪、催办、验收、落账循环

每项目每轮按以下闭环：

1. **看板**：开场先 `assistant_brief`（或 `assistant_project action=list`）。每个项目固定 3 行块：
   - 第 1 行：项目名/路径/状态/当前根会话（接棒次数）/活跃子会话数；
   - 第 2 行：目标/下一步；
   - 第 3 行：根会话接棒链/子会话列表/最近动态缓存摘要。
   26 个项目也是每项目固定 3 行，按状态/星标定位；缺字段显示「未设定/未绑定/无/尚未统计」，不会报错。
2. **看细节**：只有需要判断进展/卡点时再 `assistant_session_read <当前根会话id>` 读最近 10 轮，或 `assistant_session_list workspace=<项目路径>` 核对新根/会话；不要每轮把全部根会话长文拉进参谋长上下文。
3. **催办**：超过任务约定回执窗口仍无回报且 `activity` 缓存无变化 → 先 `session_read` 确认在干嘛（别盲催）；确认停滞再 `assistant_session_send` 一条催办（附上次任务短称、截止时间、需要的最小回执）；仍无响应/受阻则向用户说明并给出换人/换方案选项。
4. **验收**：收到根会话回执后，参谋长读关键产出文件/证据（`read`/`glob`/`grep`；需要时看测试输出），对照任务书逐条 DoD；不通过则 `assistant_session_send` 退回并写清 gap/期望证据。
5. **落账**：通过后 `assistant_project update id=<项目id> status=... next="..."`，必要时 `assistant_goal set` 更新目标，`assistant_remember scope=project confirm=true text="<验收结论+证据路径>"` 留项目记忆；P0 尚无 `acceptance` 独立字段（P1-4），结论暂写 goal/next/记忆。若有新根接棒，先完成 §2.2 换绑登记。
6. **周/轮回顾**：更新每项目下一步；阻塞项写明需要的决策与责任人；记录限流/活动延迟/回报纪律等卡点，作为 P1 优先级输入。

## 5. 试点 1–2 周跑法

- 选 2–3 个项目：建议 2 个代码项目（如 `dsh-personal-core` 等）+ 1 个非代码项目。
- 一次性准备：`assistant_project add/focus`、`assistant_goal set`、每项目建根会话 → `assistant_session_list workspace=...` 确认 root id → `assistant_project update root_session_id=...` 首次绑定。
- 每项目至少完成 1 个「派活 → 回执 → 验收 → 落账」闭环；同时故意跑一次根会话约 50% 的 `session_handoff` 接棒，确认 `assistant_project list` 显示接棒链、新根为 active、旧根 handed_off。
- 参谋长自检：不亲自写代码/大段读代码；只在验收读关键产出。
- 记录卡点：`session_send` 60s/3 条限流是否够用、activity 小时级缓存是否误事、根会话回报纪律执行率、并发 8 是否触顶、子会话完结回执缺失影响；交给 P1 排期。

## 6. 回归与故障处理

- 回归命令（仓库根）：

```powershell
npm.cmd run check
npm.cmd run selfcheck
node devtools/verify-parity.mjs
git diff --check
```

- 若根会话 id 填错/旧根找不到：`root_sessions` 不会删除历史；查 `assistant_project list` 的根会话链确认当前 active id，再用正确的新 root id + `handoff_from=<当前active>` 登记。已 handed_off/closed 的旧 id 不能被重绑，需要新会话 id。
- 若 `assistant_continue` 报找不到子会话：用 `assistant_project list` 项目块里的 `name=id` 核对 session 参数；旧项目仅剩 `last_session_id` 时缺省 continue 仍兼容。
- 若数据字段缺失/旧 `projects.json` 无新字段：读侧自动降级，不报错；下一次写操作自动补齐保存新字段。回退到旧版本：旧版本可忽略 `root_sessions/sessions`，仍读取 `last_session_id/last_child_name/last_run_at` 镜像。
