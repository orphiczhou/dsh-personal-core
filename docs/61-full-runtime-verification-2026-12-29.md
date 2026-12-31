# 61 · 重启后全量运行态验证报告（2026-12-29）

> 版本口径：运行中加载 `0.9.42-p7.23`；工作树已完成 `0.9.43-p7.24`（回执语义 + 浮窗布局）与 `0.9.44-p7.25`（活跃度旧快照补拉），**均未重载**。
> HTML 版：[61-full-runtime-verification-2026-12-29.html](61-full-runtime-verification-2026-12-29.html)
> 关联：[docs/58](58-p7.21-root-session-create.md)、[docs/59](59-p7.23-activity-tiering-short-goal.md)、[docs/60](60-independent-audit-disposition.md)、[docs/62 P7.24](62-p7.24-receipt-semantics-and-composer-layout.md)、[docs/63 P7.25](63-p7.25-activity-color-stale-snapshot.md)、[docs/64 会话清点](64-session-cleanup-2026-12-29.md)
>
> **2026-12-30 追加：** DSH 再次重启、personal-core 升至 `0.9.45-p7.26` 并热重载后，P7.24 回执语义、P7.24 浮窗布局、P7.25 活跃度颜色、归档过滤均已 live PASS（本文件是 12-29 时点原始报告）；逐项实测见 [docs/65](65-post-restart-verification-2026-12-30.md)。

## 0. 结论先行

- **PASS 13 / FAIL 0 / 未验证 7**（20 个验证项；判定口径见 §2）。
- 重启后的核心链路实际生效：P7.22 工具面与 `assistant_session_new`、P7.23 活动分级刷新/短期目标、提示词硬规约/身份单次注入/AGENTS.md 注入、自动回执送达与审计、路由守卫均拿到运行态证据。
- 运行态实锤的 P7.24 两个 bug 均已代码修复并有自检/真渲染证据：自动回执把纯确认当完成、批量语音输入把输入框挤小/按钮变大。**尚未重载**，所以 live 仍未修复。
- 发现并修复 P7.25「活跃度颜色点全灰」：真实数据与真渲染探针均不是全灰；根因是宿主 staff 缓存 stale-while-revalidate 返回旧快照后 shell 不再补拉，旧快照超过 1 小时即全灰。修复已入工作树，需 helper 重载。
- 复核旧根 journal 否定「子会话完成不唤醒父会话」：三次 `subagent-settled` 都触发了父会话新 turn；问题在旧根未及时向参谋长汇报。
- 会话整理已按参谋长数据层授权执行：备份 `workspace.json` 后原子追加归档集合 **70 → 625**（参谋长工作区旧会话 37 + 未分组旧测试 518；保留 5 个参谋长会话，4 条精确匹配仅列归入清单）；运行中宿主未重启，`assistant_session_list` 仍使用旧内存集合、尚未过滤，需重启生效（详见 docs/64）。

## 1. 证据源与参与会话

| 角色 | 会话/请求 | 模型 | 输出 |
|---|---|---|---|
| 参谋长（chief） | `session-9a7386f5-9a92-4988-8786-e5bf8ad03a0c` | — | 代跑真机调用并回传原始结果 |
| 旧根 | `session-769a5d16-72b8-46b2-805a-753478219b07` | opencode-go/deepseek-v4.1-flash | 3 个验证子会话 + journal 复核 |
| 新根（本会话） | `session-c86aefda-f535-4dd0-87e7-6c5e07dd81f6` | opencode-go/deepseek-v4.1-flash（宿主固定，未切智谱） | 镜像/测试/文档/探针复核 |
| verify-prompt | `fef10c9c-df51-41a8-b978-fa96c1827cdd` | zai-coding-cn/glm-5.4 | 提示词/身份/AGENTS 运行态 |
| verify-p723 | `102cb975-ba0f-4ffb-a2ab-d2fd4f5aa8ee` | zai-coding-cn/glm-5.3-flash | 活动分级刷新观察窗 |
| verify-audit | `cebbea79-7baa-4c15-b74a-5e5bc2f7dcb2` | opencode-go/qwen3.8-flash | P7.22 加载/自动回执/审计 |

关键真实 ID：`assistant_session_new` request_id `c6fd9f31-0696-4a02-a279-5d7d1e387d1a`，新根 `session-3f22b89f-6127-4795-8fe2-c465407ab3e6`，workspace `79cb086a-2b72-4242-90f8-965bc946f4d1`，临时项目 `p_4590c0e9`（路径 `C:\Users\sir_c\AppData\Local\Temp\p723-runtime-root-verify`）。chief 的回合没有独立 runId；以上 request_id/session_id 可回查 `audit/session-new.jsonl`、journal 与运行数据。

## 2. 逐项矩阵（PASS 13 / FAIL 0 / 未验证 7）

| # | 验证项 | 状态 | 证据（运行态/自动） |
|---:|---|---|---|
| 1 | 参谋长提示词硬规约已在重启后加载 | **PASS** | chief 重启后唯一 `system/message` seq 2504 @ 2026-12-29T11:32:14.468Z，`tool:personal-core:style@8995` 1208 字符与当前 `CHIEF_STYLE_BLOCK` 逐字一致；含「最高优先级；硬上限不可突破」「≤3 句/约 120 字」「最多 3 件事」「HTML 必须派子会话完成」 |
| 2 | 身份块仅注入一次 | **PASS** | 生效提示 26 段/21598 字符中 `## 你是谁` 仅 1 次，只在 `tool:personal-core:identity@8900`（seq 11）；`persona-prefix@0` 无身份标记 |
| 3 | 工作区 `AGENTS.md` 真正进入参谋长会话 | **PASS** | chief journal seq 1961 `user/message source.kind=agent-instructions` 含 digest sha1 `60f78df14c23c3db96df867127af9caff3480404`，与当前 `D:\DSH助理\AGENTS.md`（5411 B）一致；独特短语命中 |
| 4 | 重启后新工具面可见（P7.22） | **PASS** | chief journal seq 2509/2523 工具表含 `assistant_session_new`；seq 2512 `tool-addition`；verify-audit 核对 26 项目含 P7.23 字段 |
| 5 | P7.23 活动分级刷新生效 | **PASS** | verify-p723 38 样本窗 12:00:36.487Z–12:12:57.695Z：活跃组 p_142656ea/p_3865cfe1 `scanned_at` 11:55:47.441→12:00:47.444→12:05:47.448→12:10:47.449Z（间隔 300.003/300.004/300.001s）；其余 24 项目当时恒为 11:30:49.871Z；之后实查 27 项目均刷新到 12:35:47.462Z |
| 6 | P7.23 `short_goal` 写入/展示 | **PASS** | 26/26 字段存在、25 空、p_3865cfe1 非空（`DSH 已重启：验证 p7.23…`，updated_at 11:33:07.537Z）；chief 真机 `assistant_project update id=p_4590c0e9 short_goal="P7.23 运行态验证：short_goal 展示"` → list/brief 第 2 行含「短期目标：P7.23 运行态验证：short_goal 展示｜目标：未设定｜下一步：未设定」；时间戳 12:28:57.365Z |
| 7 | `assistant_session_new` 真机创建/绑定/投递/审计 | **PASS** | 创建 `session-3f22b89f…`，返回 `created:true binding.bound:true preset:standard delivery.mode:queue audit.ok:true`；12:28:50.591Z 用户消息带来源标记与 107 字任务书；12:28:56.496Z 回复 `ROOT_VERIFIED`；`audit/session-new.jsonl` 唯一行 status=completed_bound/bound=true；projects.json 的 p_4590c0e9 `root_sessions` 追加新根并成为 active |
| 8 | 路由守卫真机拦截 `assistant_dispatch` | **PASS** | chief 从 `D:\Codes\dsh-personal-core` 不传 purpose 调 `assistant_dispatch` → 原始 `Error: E_ROUTE: 路由错位：参谋长工作区不能用 assistant_dispatch 派子会话执行项目任务…`；未启动子会话 |
| 9 | 自动回执实发/限流/审计（P7.22 运行态） | **PASS** | 重启后 5 条 `auto_receipt:true`（11:34:04.682Z len256、11:55:12.774Z len126、11:56:57.539Z len262、12:07:31.867Z len126、12:08:25.144Z len310）；`audit/session-send.jsonl` 158 行时点与 chief journal 对得上；新根 `ROOT_VERIFIED` 回执 12:28:56.499Z len129，audit 同目标记录 |
| 10 | 内置 subagent 完成通知唤醒父会话 | **PASS** | 旧根 journal 帧扫描：verify-prompt seq17789/17798 两轮、verify-audit seq17820/17823、verify-p723 seq17835/17838/17843/17846；三次 `subagent-settled` 均后接 `turn/start`。详情见 docs/62 §4 |
| 11 | 浮窗批量语音输入布局修复（真渲染探针） | **PASS** | before `layoutOk=false`（long：voice/voiceChat 132、paddingLeft 282、contentWidth 0）；after `layoutOk=true`（empty/long：voice/voiceChat 72、paddingLeft 162、contentWidth 107；composer/prompt 72→132）；截图/report 在 `docs/61-shots/composer-{before,after}/` |
| 12 | compaction 配置静态/镜像核对 | **PASS** | `selfcheck/chief-context-safety.test.mjs` 校验 `preset-chief.plugins` 含 compaction-basic（0.7 / 65536）、command-compact、tool-result-pruner（8192/4096/1024）且主树与 bundle-v2 字节一致；check/selfcheck 全绿 |
| 13 | 项目活跃度颜色真渲染探针 | **PASS** | `node devtools/render-probe.cjs` exit 0；真实 27 行 + 合成 5 行、图例 4；真实可见行 active 点 `rgb(85, 201, 143)`、recent `rgb(110, 168, 255)`、idle `rgb(151, 157, 166)`；合成含 none 描边；见 docs/63 |
| 14 | P7.24 自动回执语义修复（live） | **未验证** | 代码/selfcheck 通过（纯确认→「未开工/未完成（需继续跟进）」，无工具调用/空文本同理；7 项 receipt 相关断言）；**运行中 host 仍是 0.9.42 旧逻辑，需重载** |
| 15 | P7.24 浮窗输入框/按钮修复（live helper） | **未验证** | 探针已通过；运行中 helper 在 19:30:58 启动，`shell.js` 20:35 才写入，需重载 helper/重启 DSH；当前 live 未目视复测 |
| 16 | P7.25 活跃度旧快照补拉（live helper） | **未验证** | 代码/自检通过（真实数据形状 active 彩色、旧快照补拉、60s 自动刷新）；运行中 helper 仍为旧 `shell.js`，需重载后观察首屏 1–2s 后由灰转蓝/绿 |
| 17 | 上下文水位护栏 live 触发（50%/65%） | **未验证** | verify-audit 时 chief 上下文约 45%（<50%），journal 无 `context-guard` section；纯函数/接线测试全绿，但缺真实注入证据 |
| 18 | docs/47 浮窗 vs 主窗上下文读数对照 | **未验证** | `context-usage` 公式/投影单测与接线测试通过；本轮未做真实主窗与浮窗同会话数值对照（需真机读数） |
| 19 | docs/48 压缩安全网运行态触发 | **未验证** | chief journal 2781 事件中 compaction 类型事件 0 条、全程未越阈值；仅配置静态/镜像与测试通过，未证明实际压缩触发 |
| 20 | docs/51 语音合并 / 右 Ctrl 热键（live） | **未验证** | `voice-turn-merge`/`voice-send`/`voice-gesture` 等 selfcheck 通过；本轮未做真人语音或真实右 Ctrl 端到端（docs/51 的 12-28 SAPI/PCM 实机早于本次重启） |

> FAIL=0 指当前仓库/自动验证无未解决失败；旧运行态的 P7.24 语义缺陷已实锤并在代码修复（见 §4），但尚未重载，列在「未验证」列而非 PASS。

## 3. 关键原始证据摘要

### 3.1 启动与提示词（verify-prompt）

- 重启边界：seq 2498 @11:30:51.889Z；resume seq 2509 @11:32:14.477Z；chief 模型 opencode-go/deepseek-v4.1-flash(high)。
- 唯一 system/message seq 2504 @11:32:14.468Z：`tool:personal-core:style@8995` 1208 字符，与当前 `CHIEF_STYLE_BLOCK` 逐字相等；含全部硬规约短语。
- 生效提示 26 段 21598 字符；`## 你是谁` = 1 次，只在 `tool:personal-core:identity@8900`（seq 11）。
- seq 1961 `user/message` source.kind=`agent-instructions` 含 `D:\DSH助理\AGENTS.md` digest sha1 `60f78df14c23c3db96df867127af9caff3480404`（5411 B）。
- 未验证：最终发给 provider 的完整请求不落盘；重启后未新建第二个 chief 会话复测（会话被 resume 复用）。

### 3.2 P7.23 活动分级刷新与 short_goal（verify-p723 + chief 补测）

- 活跃组 p_142656ea（参谋长工作区）与 p_3865cfe1（本仓）的 `activity.scanned_at` 采样：11:55:47.441 → 12:00:47.444 → 12:05:47.448 → 12:10:47.449Z，间隔 300.003/300.004/300.001s；其余 24 项目整窗恒 11:30:49.871Z。
- 12:37:15Z 实查 27 项目全部 `scanned_at=12:35:47.462Z`，印证 idle 基础刷新到点；不要照抄子会话对 12:30 的预测。
- 12:40 左右全量预热/回归后，12:48:57Z 实测 `projects.json` 27 项目中按当前时间直接分级：idle 24、recent 3（p_142656ea/p_3865cfe1/p_4590c0e9）；`last_activity_at` 已推进到最近的运行会话/文件时间。
- `short_goal` 字段：26/26 存在；仅 p_3865cfe1 非空（updated_at 11:33:07.537Z）；新临时项目 p_4590c0e9 写入展示成功（§2 #6）。

### 3.3 `assistant_session_new` 与 E_ROUTE（chief 真机）

- 调用返回（摘要）：`{"ok":true,"created":true,"session_id":"session-3f22b89f-6127-4795-8fe2-c465407ab3e6","workspace":{"id":"79cb086a-2b72-4242-90f8-965bc946f4d1","attached":true},"preset":"standard","title":"P7.23运行态验证临时项目 · 根会话","renamed":true,"model":null,"delivery":{"mode":"queue","request_id":"c6fd9f31-0696-4a02-a279-5d7d1e387d1a","text_len":107},"binding":{"requested":true,"bound":true,"active_root_session_id":"session-3f22b89f-6127-4795-8fe2-c465407ab3e6","root_sessions_count":1},"audit":{"ok":true}}`
- 新根收到 user 消息 12:28:50.591Z，assistant 12:28:56.496Z `ROOT_VERIFIED`；自动回执 12:28:56.499Z 发回 chief。
- `audit/session-new.jsonl` 唯一行：`created_at=12:28:50.371Z`、`source_session_id=chief`、`project=p_4590c0e9`、`workspace=79cb…`、`session_id=new`、`preset=standard`、`text_len=107`、`status=completed_bound`、`bound=true`。
- E_ROUTE 原文见 §2 #8；未创建子会话。
- 副作用：项目册新增 p_4590c0e9、临时目录、新根会话；p_4590c0e9 的 `root_sessions` 追加新根并成为 active。

### 3.4 自动回执与「只唤醒一次」复核

- 自动回执在运行态确实发出（5 条 `auto_receipt` + 1 条 ROOT_VERIFIED），但语义 bug 实锤：11:34:04.672Z chief 收到旧根「收到。先确认…最终汇总 docs/61」被当普通「回合结束」回执；空文本回合也以「已结束本轮」发出（见 docs/62 §1）。
- **纠偏**：交接原疑点「verify-p723/verify-audit 完成后没有再次唤醒父会话」不成立。解压 `session-769a5d16…/session.v4.jsonl.zstd`（9938 帧、18152 事件）后在 11:55–12:40Z 过滤到：verify-prompt 两轮、verify-audit 一轮、verify-p723 两轮，全部由 `subagent-settled`/`agent-message` 触发；详见 docs/62 §4 的 seq 号。
- 因此这是旧根「已醒但未回报参谋长/未推进 docs/61」的调度问题，不是通知链路断。未改宿主通知；把「父会话已醒未汇报」纳入后续行为验收建议。

### 3.5 聚焦不确定性 / 不能算 PASS 的项

- docs/47：本轮只跑自动测试，没有真实主窗与浮窗同会话数值对照；虽然 docs/49 的渲染链路正常，但上下文数值 **未验证**。
- docs/48：配置与镜像静态核对通过；chief journal 2781 事件无任何 compaction 事件、上下文未越阈值，**无法证明运行态触发**。
- docs/51：语音自动测试全绿；真人有声、噪声、真实右 Ctrl 微信注入未在本轮复测，标 **未验证**。
- 上下文护栏：纯函数/接线测试全绿，但当前上下文不足以触发 ≥50%，**未验证 live 注入**。

## 4. 本轮代码修复（均已在工作树，未重载）

### 4.1 P7.24（docs/62）

- `lib/tools/receipts.js`：新增 `isAcknowledgementOnlyText` / `countTurnToolCalls` / `classifyTurnProgress`，纯确认/空文本/无工具调用回执标「未开工/未完成（需继续跟进）」并保留 pending；正常回执保留「仅表示本回合结束，不代表完成或验收通过」。
- `lib/persona.js`、`persona/OPERATING.md`、`lib/tools/run.js`：派活/工作纪律新增「收到任务直接开工，不要只回收到/好的/我先确认就结束回合」。
- 浮窗 `shell.js` `syncVoiceSize` 以 `COMPOSER_MIN_PX=72` 封顶；按钮不再随多行文本增大，prompt 左 padding 不再被挤爆。before/after 探针与截图见 docs/61-shots。
- 自检夹具修两处：CSS P8 锚点保留、活动测试 mtime 钉死；全量 selfcheck 398/398。

### 4.2 P7.25（docs/63）

- `lib/project-activity-view.js` 新增 `STAFF_SNAPSHOT_STALE_MS=5000` 与 `staffSnapshotNeedsRefresh`。
- `shell.js`：`scheduleStaffRecheck` 对旧快照最多补拉 10 次×1200ms；`syncStaffAutoRefresh` 打开侧栏期间每 60s 刷新一次；`runLoadStaff` 成功渲染后触发。
- 根因：宿主 staff `stale-while-revalidate` 先返回旧快照，shell 只请求一次，旧快照 >1h 后全变灰。未改数据/颜色阈值。

### 4.3 会话清点（docs/64）

- 已备份 `$DSH_HOME/storages/workspace.json` 到 `tmp/session-cleanup/workspace.json.bak-20261229-2059`，并生成 `tmp/session-cleanup/inventory.json`（含未分组 522 条与 DSH助理 42 条）。
- **已执行数据层归档**（`$DSH_HOME/storages/workspace.json`）：备份 `tmp/session-cleanup/workspace.json.bak-20261229-211453`（SHA256 `5793ac58a62bacbe32f6c5649d88a8425bf81272a00e471a8ca57b2b5cfe7a81`），原子追加 `global.archivedSessionIds` **70 → 625**（+555 = 参谋长工作区旧会话 37 + 未分组旧测试 518）；写后 JSON 合法、无重复、非归档字段未变。参谋长工作区保留 5 条（含 `session-9a7386f5…`、`session-d91a26f9…`）；4 条 cwd 精确匹配项只列归入清单、未挂载；未分组非精确匹配且 12 月仍活动的保留项为 0。完整清单与恢复办法见 docs/64、`tmp/session-cleanup/archive-result.json`。
- **运行态核对**：写后 `assistant_session_list pattern=session-df9a35ed-43ad-4fbd-bc88-0b97bccb6c2a`（已追加归档）仍返回 count=1；保留项 `session-2d0c763d…` 正常返回。原因：`assistant_session_list` 读宿内存 `workspaceRegistry.archivedSessionIds`，宿主 19:30 启动后未重读磁盘；**需重启 DSH** 才在侧栏/浮窗/列表过滤。未重启。

## 5. 自动化复跑原始输出（2026-12-29 本会话）

```text
PS> npm.cmd run check
… @local/dsh-personal-core@0.9.44-p7.25 check …
CHECK_EXIT= 0

PS> npm.cmd run selfcheck
ℹ tests 398
ℹ suites 0
ℹ pass 398
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
SELFCHECK_EXIT= 0

PS> node devtools/verify-parity.mjs
{ "filesA": 122, "filesB": 122, "onlyA": [], "onlyB": [], "diff": [] }
lib mirror { "filesA": 37, "filesB": 37, "onlyA": [], "onlyB": [], "diff": [] }
index.js mirror true
pkg versions 0.9.44-p7.25 0.9.44-p7.25 dsh equal true
hooks []
baks []
PARITY_EXIT= 0

PS> git diff --check
DIFF_CHECK_EXIT= 0

PS> node devtools/composer-probe.cjs
{ "layoutOk": true, "checks": { promptVisible: true, composerGrowsForLongText: true,
  voiceButtonSizeStable: true, voiceChatButtonSizeStable: true, buttonsDoNotGrow: true,
  promptPaddingStable: true, promptContentNotSqueezed: true },
  "summary": { "empty": {composer:72,prompt:72,contentWidth:107,paddingLeft:162,voice:72,voiceChat:72},
               "long": {composer:132,prompt:132,contentWidth:107,paddingLeft:162,voice:72,voiceChat:72,voiceSize:"72px"} } }
COMPOSER_EXIT= 0

PS> node devtools/render-probe.cjs
probe-log: scene real: rows=27 legend=4; scene synthetic: rows=5 legend=4
RENDER_EXIT= 0
```

> 验证过程中曾出现 2 个 selfcheck failure（394/396）：`chief-chat-behavior` 的 `/* P8:` 注释锚点、`project-activity` 的固定过去时刻夹具被真实 mtime 污染。均已修复并复跑（见 docs/62 §3）。

## 6. 仍需重载 / 残留未验证

1. **重载 personal-core host 插件**（或重启 DSH）才能生效：P7.24 回执语义/提示词改动、P7.24 host 部分；P7.25 的 `lib/project-activity-view.js` 随 helper 页面加载。
2. **重载 helper**（或重启 DSH）才能生效：浮窗 composer 布局、活跃度旧快照补拉/60s 刷新。仅刷新 Web 页面不够。
3. 重启 DSH 后确认归档集合 625 条生效：参谋长工作区列表只剩 5 个保留会话，未分组非归档根会话只剩 4 条归入清单；归档前请确认没有宿主写入用旧内存 70 条覆盖磁盘（若覆盖，按 docs/64 §5 恢复/重做）。归入清单 4 条如需 attach，待宿主侧入口执行。
4. 仍未验证：docs/47 真实主窗/浮窗上下文对照、docs/48 压缩触发、docs/51 真人有声/右 Ctrl、50%/65% 护栏 live 注入。

## 7. 模型路由说明

本会话（新根）由宿主固定为 `opencode-go/deepseek-v4.1-flash`（`self_spec` 实测），**不能中途切换**；三份验证子会话分别用 `zai-coding-cn/glm-5.4`、`zai-coding-cn/glm-5.3-flash`、`opencode-go/qwen3.8-flash`（均为交接前已派出，未重派）。如需把后续工作切到智谱，需由参谋长/宿主重新指派新会话。

HTML 子会话：按本会话任务要求先试 `zai-coding-cn/glm-5.4 high`、`zai-coding-cn/glm-5.3-flash max`、`zai-coding-cn/glm-5.3 high` 三个模型，均被提供方返回 `INVALID_REQUEST`（HTTP 400）且未产出文件；随后按 `mroute_dispatch_plan` 推荐顺序回退到 `opencode-go/deepseek-v4.1-flash high` 完成本 HTML，主会话独立复跑 `verify-html.mjs` 为 `SUMMARY: ALL PASS`（347,884 bytes，2 张内联截图，无外链），Edge 渲染截图 `tmp/html-61-shot-final.png`。

## 8. 追加注记（2026-12-31，session-ecd86554；只追加不改写上文）

- **第 17 项（上下文水位护栏 live 触发）→ PASS（追加证据）**：chief journal（session-9a7386f5…）`system/message` 事件中来自 `tool:personal-core:context-guard`（state=active）的注入共 5 条——提醒档「50–64%」3 条（seq 2771 turn 152 @12-29 20:48:20Z；seq 2833 turn 156 @12-30 08:09:38Z；seq 2908 turn 160 @12-30 13:26:39Z），「no longer apply」回撤 2 条（turn 156 @08:09:28Z、turn 159 @13:24:51Z）。回撤与提醒相隔 10 秒出现一次，说明护栏在 50% 线附近会抖动（两套用量估计交替？待查）。65% 强制档从未出现。取证工具：`tmp/journal-probe.mjs --grep context-guard`。
- **第 19 项（docs/48 压缩安全网运行态触发）→ 当前环境不可触发（N/A）**：宿主插件表 `compaction-basic`、`command-compact`、`compaction-tool-result-pruner` 均 `enabled:false`（仅 `image-offload` 启用）；chief journal 3089 事件无任何 compaction 类型事件，上下文线性增长（turn 30 ≈ 322K 字符 → turn 100 ≈ 943K → turn 167 ≈ 1.23M，无压缩）。要验证 docs/48 需先启用压缩插件或把 chief 推到阈值，属契约/环境变更，需用户决定。
- 第 14/15/16 项已由 docs/65 §2–§3 在 0.9.45-p7.26 live 实测 PASS；第 18 项（docs/47 真实主窗/浮窗对照）与第 20 项（docs/51 真人有声/右 Ctrl）仍需真人/真机，维持「未验证」。
- 仍「未验证」：2 项（18、20）。