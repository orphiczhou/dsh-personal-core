# 60 · P0 / P7.21 独立子会话审计与逐条处置（2026-12-29，P7.22）

> 背景：大成指出最近几轮 P0 与 `assistant_session_new` 都是本工作区自己写、自己测。本次实际派出 4 个并行子会话（不同模型）独立审计/复跑/使用方测试；本文件记录来源、原始结论、逐条采納/驳回与修复结果。
> 本轮版本：`0.9.40-p7.21` → **`0.9.41-p7.22`**；未 commit、未重启/重载；模型路由均用 `mroute_dispatch_plan` 预检后显式指定 provider/model/effort=high。

## 1. 派出的子会话

| 子会话 | session id | provider / model | 分工 | 原始结论 |
|---|---|---|---|---|
| `audit-p0` | `bef45bf2-594a-49a1-a524-7fda7326a67d` | `zai-coding-cn / glm-5.4` | P0-1 路由守卫、P0-2 自动回执/subagents.sendMessage/assistant_continue、P0-3 50/65 护栏红队审计 | 无 P0；P1×4、P2×10 |
| `audit-p721` | `e694c9e5-74f6-4955-b657-e20aaea6c7d1` | `zai-coding-cn / glm-5.3` | `assistant_session_new` 权限/路径/换绑/半截状态/宿主 API 审计 | 无 P0/P1；P2×7（含 1 条理论项） |
| `rerun-p721` | `043610a9-1b20-4f56-984a-9444b9b457cb` | `zai-coding-cn / glm-5.3-flash` | 从零复跑 check/selfcheck/parity + 自研最小沙箱（47/47） | 命令全绿；P1×1（bundle-v2 镜像）、P2×2 |
| `chief-ux` | `8239aed0-8eb9-4de9-b520-d9f5d707c54e` | `opencode-go / qwen3.8-flash` | 参谋长使用方视角：调用/首条投递/跟踪/回执/权限/副作用 | 主路径可用、无 P0；P1×2、P2×4 |

子会话原始证据均写回本会话（未改仓库）：命令、探针输出、复现步骤与文件:符号位置。四者均确认**插件尚未重载**，所以没有真实创建会话/消耗模型额度；`rerun-p721` 用真实 `ProjectStore` + fake 宿主独立复现 `assistant_session_new`（mock session id：`session-mock-001-7tkrvr` / `session-mock-002-zw2g4k`），`chief-ux` 另用独立沙箱跑 19+7 场景。

## 2. 逐条处置（采納 → 已修复；驳回/延期 → 理由）

### 2.1 `audit-p0`（P0-1/P0-2/P0-3）

| 编号 | 原始问题 | 处置 | 修复/理由 |
|---|---|---|---|
| P1-1 | 路由守卫只看最终 cwd：`assistant_run` 传 `cwd=参谋长工作区`、dispatch 无 cwd 且无激活项目时可绕过；项目路径只在任务文本里也绕过 | **采納，已修** | `assertChiefProjectRoute` 改为：参谋长工作区的 dispatch/run **一律必须显式 purpose**；目标识别仅用于给更准的提示（cwd / fallbackCwd / 任务文本中的登记项目绝对路径）。`startChild` 传入 fallbackCwd；错误提示更新。新增 `routing-guard` 行为测试覆盖这些绕过。 |
| P1-2 | 关键词漏拦（“写一个 README 脚本…搭建 CI”“Upgrade…” 等）且误拦（“只读审计…不要修改”“prefix”“developer”），零宽字符可绕 | **采納，已修（方式不同）** | 不再用关键词决定放行：未显式声明允许 purpose 的参谋长工作区 dispatch/run 一律 `E_ROUTE`；只读/审计等由显式 purpose 声明。零宽字符/措辞不再影响决策。**残余**：purpose 是调用方责任声明，不做语义验证（宿主无 per-call 权限/工具集降级参数）。 |
| P1-3 | 自动回执直接 `sessionController.prompt`，绕过 dialog 的审计与同目标 60s/3 条限流；4 个 pending 串行发、无上限 | **采納，已修（共享限流+审计）** | `receipts.js` 新增 `limiter`/`homeDir` 参数，使用与 `assistant_session_send` 同一个 `createRateLimiter`（index.js 的 `sendLimiter`）；每次自动回执写 `audit/session-send.jsonl`（`auto_receipt:true`，只存 hash/长度）；被限流不标记已发、pending 保留。测试：`session-receipt.test.mjs` 新增同源 4 条 → 3 sent/1 skipped、审计 3 行、61s 后第 4 条可重试。 |
| P1-4 | `assistant_continue` 对 chief-preset 子会话可见；任意 UUID 可走 `agents.resume + followup(source.kind=user)` 跨树注入；无来源标记 | **采納，已修** | ① index.js 仅对 `assistant_continue` 用 `chiefRootWhen`（chief+root+未禁用）；execute 内再次 `isRootAgent` 校验。② 未登记 UUID 路径的跨树恢复必须满足 `目标.header.parentSession === 调用方 session id`（当前参谋长的直接 dispatch 子会话）；项目册已登记旧会话跨参谋长会话恢复仍允许（授权来自项目册）。③ 跨树恢复消息加来源标记；④ `session-` 前缀归一化为裸 UUID。新增 `continue.test.mjs` 3+1 项与 `session-routing` 更新。 |
| P2-1 | `session-<uuid>` 前缀原样传给 `subagents.sendMessage`（宿主不归一化） | **采納，已修** | `assistant_continue` 未登记 UUID 路径先在已登记表按去前缀 id 解析（保留旧登记路径），否则归一化为裸 UUID 再投；测试覆盖 `session-<uuid>` → 传主机 `resumeSessionId` 为裸 UUID。 |
| P2-2 | 子会话 sendMessage 失败后回退 prompt 原因丢失；`assistant_session_send` 的 liveAgentRows 补全行缺 parentSessionId | **驳回/延期（诊断增强）** | 非跨树 sendMessage 错误经 `friendlySubagentError` 已带原始 msg；跨树恢复失败时未拼原 UNAUTHORIZED 详情，属诊断信息改进；`liveAgentRows` 是否缺 parentSessionId 取决于宿主 `sessionController.list` 是否已带该字段，需真机核对，暂不盲改。 |
| P2-3 | 自动回执文案“回复来源会话…”像在要求回复，可能形成回执往返 | **采納，已修** | 文案改为“这是系统自动回执，无需回复本通知”；显式回报仍 clearPair。 |
| P2-4 | 回执 TTL 仅惰性清理；`size()` 非生产调用 | **延期** | 量级约为根会话×目标数，影响低；`pendingForTarget` 访问即剪枝，后续可在 `record/size` 做全表清理。 |
| P2-5 | 回执 5s 超时只是传给 prompt；`resolveAgent` 冷恢复不可取消，串行可能拖慢 turn-stopping | **延期** | 宿主 prompt 只检查一次 signal；需 reshape 投递为异步队列或 Promise.race（可能留下在途请求）；本轮先加共享限流/审计。 |
| P2-6 | `tokenMeter.contextPressure` 是上一次已记录请求的读数，单步读入大文件可能直接跨 65% | **延期/已知边界** | 宿主同时有 `measure(session, requestHeader?)`，但返回形状/是否含 header 依赖未在本轮核实；先保留 contextPressure 并在 docs/55 记录边界。 |
| P2-7 | 标题含精确百分比，≥50% 后每约 1% 改写系统头部，可能打掉前缀缓存 | **采納，已修** | `buildContextGuardBlock` 标题改稳定档位（`提醒档 50–64%` / `强制交棒档 ≥65%`），同一档内输出完全一致；不再打印精确百分比/精确 token 数。测试：50% 与 64% 输出严格相等、65% 与 220% 相等。 |
| P2-8 | 65% 强制交棒提示同样注入 chief-preset 子会话，可能让没有 session_handoff 的 worker 停工 | **采納，已修** | `buildContextGuardBlock(pressure, { isRoot })`：root 用 `session_handoff` 措辞，子会话改“停止新工作、收尾并向父会话参谋长回报”，不提 session_handoff；index 传入 `isRoot: isRootAgent(agent)`。 |
| P2-9 | 参谋长子会话（header.cwd=父工作区）被路由守卫误拦，提示却叫它用 root-only 的 session_send | **采納，已修** | `assertChiefProjectRoute` 对非 root 调用者单独提示“回报父会话参谋长，由参谋长对项目根会话 assistant_session_send 派活”；仍拒绝子会话派项目任务。测试覆盖。 |
| P2-10 | 测试自证（context guard 只断源码字符串；routing 缺无 cwd/改写覆盖；receipt 缺限流/审计/多来源） | **部分采納，已补** | 新增路由/限流审计/continue 权限/新建工具行为测试（见各文件）；context guard 的完整宿主 variable provider 仍需真实宿主环境，保留源码接线断言并在 docs/55/60 明示未覆盖项。 |

### 2.2 `audit-p721`（P7.21）

| 编号 | 原始问题 | 处置 | 修复/理由 |
|---|---|---|---|
| P2-1 | 模型预校验只 `resolveCallConfig`，未校验模型目录，拼错/未编目 model 可过预检，首轮模型调用才失败 | **采納，已修** | 创建前 `resolveCallConfig` 之后，若宿主提供 `llm.isModelInCatalog` 则再校验 provider/model；false 抛 `E_MODEL`，不创建会话。mock 测试覆盖 `isModelInCatalog=false`。 |
| P2-2 | `preset` 无白名单，`preset=chief` 可在项目工作区克隆 chief root 并递归再建（额度放大） | **采納，已修** | 执行前拒绝 `preset=chief`（`E_PARAM`，不创建）；默认仍 `standard`；其他 preset 交由宿主校验。工具描述与 docs/58 更新；测试覆盖。 |
| P2-3 | `resolveAgent` 返回 `{error}` 时被通用“缺 model.select”错误吞掉 | **采納，已修** | 检测 `resolved?.error` 并抛出；`E_MODEL_SELECT` 消息保留宿主错误；新增测试断言 `session/not-found` 原文。 |
| P2-4 | `E_MODEL_SELECT`/`E_PROMPT` 失败路径无审计 | **采納，已修** | 创建成功后即构造 `auditBase`；失败（模型选择/首条投递）写 `session-new.jsonl`：`status:'created_unsent'`、`stage`、`error`、session_id；成功写 `completed_unbound`/`completed_bound`/`completed_bind_failed`。测试覆盖。 |
| P2-5 | 工具描述未披露 `workspaceRegistry.create` 自动登记副作用 | **采納，已修** | description 与 docs/58 补充；工具描述另写 `session_send_enabled`、回执、preset 限制。 |
| P2-6 | `isRootAgent` 把 `parentSession=''` 判 root（理论边界） | **驳回（不改）** | 宿主 SessionId 为非空 branded 类型；审计自身未找到可达伪造路径。该 predicate 为桥工具/多工具共用，不为不可达理论值扩大本轮改动面；保留记录供未来加固。 |
| P2-7 | index.js 头注释工具数量/跨会话数滞后 | **采納，已修** | 头注释改为分类计数（核心 8 + 技能 3 + 跨会话桥 3 + 新建根会话 1 + 值守 1 + LAN 1，按 gate 条件可见），不再写易漂移的单一总数（若计数口径调整以实际 gate 为准）。 |

### 2.3 `rerun-p721`（独立复跑/QA）

| 编号 | 原始问题 | 处置 | 修复/理由 |
|---|---|---|---|
| P1 | **bundle-v2 部署镜像不可加载**：`bundle-v2/lib/assistant-scope.js` 缺 `canUseBridgeTools`，而 `bundle-v2/index.js` 已 import 它 → ESM 绑定错误，插件无法激活 | **采納，已修** | 同步 `lib/assistant-scope.js` 到 `bundle-v2/lib/`；全量 lib 镜像检查通过（37 文件一致）。并在 `devtools/verify-parity.mjs` 新增 `lib mirror` 行与 `index.js mirror` 行，后续漂移会被发现（已知 `lib/lib` 陈旧目录不纳入）。 |
| P2 | `lib/lib/` 是被 git 跟踪的旧快照重复目录（17 文件），package.json `files: ["lib/"]` 会随包发布死代码 | **延期/不删** | 无引用、无运行影响；删除 17 个 tracked 文件扩大本轮变更面且非本次功能/审计修复必需。记录待清理；镜像比较已明确排除该目录。 |
| P2 | README 自检计数仍写 `342/342`（实测已前进） | **采納，已修** | README 自检段更新为本轮实测 `388/388`（check 同段保持）；后续变更时再同步。 |

复跑原始证据（子会话）：`check` exit 0；`selfcheck` tests 379/pass 379/fail 0（P7.21 时点）；`verify-parity` dist diff []、版本一致；`git diff --check` exit 0；独立 harness 47/47 PASS。P7.22 最终复跑见 §3。

### 2.4 `chief-ux`（参谋长使用方/产品验收）

| 编号 | 原始问题 | 处置 | 修复/理由 |
|---|---|---|---|
| P1-1 | 新建根会话首条任务投出后**无自动回执登记**；新根回合结束不会通知参谋长；叠加 `session_send_confirm` 默认 true 时显式回报也需确认，闭环只剩轮询 | **采納，已修** | `createSessionNewTool` 接收 `receipts`，首条 `prompt` 被接受后 `receipts.record({sourceSessionId, targetSessionId: sessionId, requestId, sourceLabel:'参谋长会话'})`；index 装配传入同一 `receipts`；未接受/失败不登记。新根之后回合结束经自动回执通知参谋长（共享限流/审计）。测试覆盖 pending 产生与失败不产生。 |
| P1-2 | `session_send_enabled=false` 时本工具仍可创建并投递（总开关管不住） | **采納，已修** | execute 在权限校验后读取 `readDialogConfig(config).enabled`；false 报 `E_DISABLED`（与 session_send 同文案），不创建。工具描述/docs 更新；测试覆盖。`session_send_confirm` 不适用于本创建工具（docs 说明）。 |
| P2-1 | `E_MODEL_SELECT`/`E_PROMPT` 失败留孤儿会话但零审计 | **采納，已修** | 同 audit-p721 P2-4：写 `created_unsent` 审计（含 stage/error/session_id）。 |
| P2-2 | 重试无防重：prompt 失败后再次调用可产生两个空根会话、双份费用 | **部分采納** | 不引入隐式 idempotency key/自动归档（副作用更大）；保留“错误带 sessionId + 用 assistant_session_send 补发或归档”的恢复路径，并在错误/输出文案中强调先用已有 id 补发、不要重复调用本工具。 |
| P2-3 | 8000 字是 task 正文上限，来源标记行另加（最终消息 >8000） | **采納为文档约定，不改代码** | 与 `assistant_session_send` 一致（正文 8000 + 标记）；docs/58 注明最终消息约多几十枚来源标记字符；宿主单消息上限未在本轮实测。 |
| P2-4 | 空 exec 时误报 `E_FORBIDDEN` 像“非 chief” | **采納，已修** | `assertChiefRoot` 先判 `!agent`，报“缺少调用方会话上下文（exec.agent 缺失）”；仍 fail-closed。测试覆盖。 |

### 2.5 审阅中确认的非问题/残留（不在本轮扩范围）

- 模型选择通过 `llm.resolveCallConfig + agent.model.select`，避免 `sessionController.selectModel` 的全局默认模型副作用（子会话源码核对一致）。
- `isRootAgent` 对 `parentSession=''` 的理论判定、`lib/lib` 历史重复目录、回执 TTL 惰性清理、回执 5s 超时实际不可取消、`contextPressure` 单步滞后：记录为已知边界；其中 P2 项已在 §2.1/2.3 给出延期理由。
- 显式 `purpose` 仍是调用方责任声明：子会话仍拥有 chief preset 的完整工具面（宿主 `startActivation` 无 per-call 权限/工具集降级能力）；如未来需强制只读，应新增只读 preset/工具限制（需宿主支持），不能靠关键词。
- 真实运行态未验证：未重启/未重载插件；`assistant_session_new` 与 P0 钩子/守卫/护栏在 live 会话的生效需重载后按 docs/58 §5.2 首用步骤核对。

## 3. 本轮最终复跑（P7.22）

```text
npm.cmd run check                 → exit 0
npm.cmd run selfcheck             → tests 388 / pass 388 / fail 0
node devtools/verify-parity.mjs   → dist filesA 122 filesB 122 diff [];
                                    lib mirror filesA 37 filesB 37 diff [];
                                    pkg versions 0.9.41-p7.22 0.9.41-p7.22 dsh equal true
git diff --check                  → exit 0
```

**复跑说明**：前三项在 `bundle-v2` 镜像同步后由本会话执行；`rerun-p721` 的独立 harness 47/47 与上述测试不重复计入。`bundle-v2` 的加载错误已通过同步 `assistant-scope.js` 消除（静态哈希对照；未在真实 Electron 宿主装载 bundle-v2 验证）。本轮未重启、未重载、未 commit、未在真实环境调用 `assistant_session_new`（工具未出现在当前 live 工具面）。

详细文件与回滚：见 [docs/58](58-p7.21-root-session-create.md) §6、docs/55 §7。新的总裁决功能（活动刷新分级/短期目标）另见 docs/59，不在本文件范围。

## 4. P7.24 / P7.25 后续追加（2026-12-29）

本节为后续追加，不改写上面 P7.22 的历史正文。

- **P7.24 自动回执语义**：运行态实锤「收到。先确认…」这类纯确认话术与空文本被当普通「已结束本轮」回执（chief journal seq 2537 @11:34:04.672Z），会误导为完成。已在 `lib/tools/receipts.js` 增加 `isAcknowledgementOnlyText` / `countTurnToolCalls` / `classifyTurnProgress`，纯确认/无文本/无工具调用时回执标题改为「未开工/未完成（需继续跟进）」并保留 pending；正常回执明确「仅表示本回合结束，不代表任务完成或验收通过」。提示词同步新增「收到任务直接开工，不要只回收到/好的/我先确认就结束回合」。详见 [docs/62](62-p7.24-receipt-semantics-and-composer-layout.md)。
- **P7.24 浮窗输入框布局**：真实 Electron 探针复现（before：长文本时 voice/voiceChat 132px、paddingLeft 282、正文宽度 0；after：均 72px、paddingLeft 162、正文宽 107），修复为 `syncVoiceSize` 以 `COMPOSER_MIN_PX=72` 封顶；截图/报告在 `docs/61-shots/composer-{before,after}/`。详见 docs/62。
- **子会话唤醒复核**：旧根 journal 解压核对（9938 帧/18152 事件）显示 verify-prompt、verify-audit、verify-p723 的 `agent-message`/`subagent-settled` 均触发新 `turn/start`；交接中「完成后不再唤醒父会话」的初步判断被推翻，真实问题是旧根醒着但未及时向参谋长汇总。未改宿主通知链路。详见 docs/62 §4 与 docs/61。
- **P7.25 活跃度全灰**：用户报告的浮窗项目颜色点全灰不是数据/CSS 分级 bug（真渲染探针真实 27 行中 active/recent 颜色正确）；根因是宿主 staff 缓存 stale-while-revalidate 先回旧快照后 shell 不再补拉，旧快照 >1h 后全灰。shell 增加旧快照最多 10 次补拉与侧栏打开期间 60s 刷新。详见 [docs/63](63-p7.25-activity-color-stale-snapshot.md)。
- **最终自动验证**：check exit 0；selfcheck 398/398；parity `diff:[]`、`pkg versions 0.9.44-p7.25` 一致；详见 docs/61 §5。工作树修复均**未重载**；live 仍运行 0.9.42-p7.23。
- **会话整理**：按参谋长数据层授权，备份 `workspace.json`（`tmp/session-cleanup/workspace.json.bak-20261229-211453`，SHA256 `5793ac58…`）后原子追加 `global.archivedSessionIds`：**70 → 625**（参谋长工作区旧会话 37 + 未分组旧测试 518；保留 5 个参谋长会话、4 条精确匹配只给归入清单）。因未重启 DSH，运行中 `assistant_session_list` 仍使用旧内存集合，需重启生效；详见 [docs/64](64-session-cleanup-2026-12-29.md)。
