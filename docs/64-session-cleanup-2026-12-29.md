# 64 · 会话整理：未分组清点 + 参谋长工作区归档（2026-12-29）

> 状态：**已执行数据层归档写入**（`$DSH_HOME/storages/workspace.json` 的 `global.archivedSessionIds` 从 **70 → 625**，追加 **555** 条）。**未重启 DSH**，运行中宿主仍持旧内存归档集合（70 条），`assistant_session_list` 尚未过滤；需重启 DSH 生效（详见 §4）。
> 操作记录：`tmp/session-cleanup/archive-result.json`、`tmp/session-cleanup/archive-added-ids.json`（含每条被追加的 id/title/cwd/时间）、`tmp/session-cleanup/archive-added-ids.txt`（可直接消费的 TSV）。

## 1. 备份、哈希与写回方式

- **操作前备份**：`D:\Codes\dsh-personal-core\tmp\session-cleanup\workspace.json.bak-20261229-211453`
- **备份 SHA256**：`5793ac58a62bacbe32f6c5649d88a8425bf81272a00e471a8ca57b2b5cfe7a81`（已写入同目录 `.sha256` 旁文件）
- **写回后 SHA256**：`9f8e0e62261928489e43d82479174c853ca503b03b42d200755e698d8c3664a0`
- 旧备份`workspace.json.bak-20261229-2059`（与本次备份同内容）保留作第二层保险。
- 写入方式：Node 读取 JSON → 备份并校验备份哈希 → 只向 `global.archivedSessionIds` 追加 555 个 id → 同目录临时文件 `fs.writeFileSync` + `fs.fsyncSync` + `fs.renameSync` 原子替换（脚本 `tmp/session-cleanup/apply-archive.mjs`）。
- 写后校验：JSON.parse 通过；`archivedSessionIds` 625 且无重复；`unit/tables/global` 除 `archivedSessionIds` 外与写前逐字节级序列化一致；不会删除任何会话文件或 journal。
- 原始统计口径：`workspace.json` 的 `workspaces[].sessionIds` 为归属，`session_projcache/sessions/*.json` 的 `subagent.identity` 判子会话并排除；根会话总数 753，其中原归属 229、原归档 70、未分组 522。

## 2. 参谋长工作区 `D:\DSH助理`：保留 5 个，归档 37 个

按 `lastPromptAt`（与 `assistant_session_list.updated_at` 同源）倒序，非归档根会话 42 条中保留前 5：

| 保留 | id | 标题 | 最近活动 |
|:--:|---|---|---|
| 1 | `session-9a7386f5-9a92-4988-8786-e5bf8ad03a0c` | 接续上下文超限会话 | 2026-12-29T13:12:58.513Z |
| 2 | `session-d91a26f9-49cb-48e5-8d19-2006beeb44b5` | 你是 session-9a7386f5-9a92-4988-8786-e | 2026-12-29T12:48:35.284Z |
| 3 | `session-d19e969c-6420-484c-8eac-9e2e474dffca` | 参谋长，现在各项目情况怎么 | 2026-12-29T07:26:01.443Z |
| 4 | `session-77a896c1-92c0-48e2-af88-a8e5a68c6cfb` | 【来自指挥官会话 session-769a5d1 | 2026-12-29T04:23:11.136Z |
| 5 | `session-2d0c763d-defa-4a38-99e6-bb61e8e5ff44` | 星河回执主题占位确认 | 2026-12-27T08:11:31.451Z |

> `session-9a7386f5…` 在保留列（用户明确要求）；新交棒会话 `session-d91a26f9…` 也在前 5。第 6 名起 **37 条**已追加归档，逐条 id/标题/时间在 `tmp/session-cleanup/archive-result.json` 的 `dshAssistant.archived` 及 `archive-added-ids.json`。

## 3. 「未分组」处理：4 条归入清单，518 条旧测试归档

按 `workspace.json` 各工作区主目录归一化比对（大小写/尾斜杠无关）：

| 分类 | 数量 | 处置 |
|---|---:|---|
| 未分组候选（未归属、未归档根会话） | 522 | — |
| cwd 精确匹配已登记工作区 | **4** | **只给归入清单，未自动挂载**（见下） |
| cwd 位于工作区子目录、且为旧测试 | **501** | 已追加归档（RSI 子目录 492、dsh_orb 子目录 9；均 10–11 月活动） |
| cwd 无归属、旧测试/临时 | **17** | 已追加归档（空 cwd 10、profiles\desktop 6、C:\Users\sir_c 1；均 10 月） |
| 非精确匹配但近期仍在用（>=2026-12-01） | **0** | 无保留项 |
| **合计追加归档** | **518** | `archive-added-ids.json` 的 `ungrouped` |

### 3.1 可归入已登记工作区的 4 条（清单，未挂载）

| id | 标题 | cwd | 最近活动 | 对应工作区 |
|---|---|---|---|---|
| `25b32c59-dc64-4831-9818-44aa36f32362` | 再检查下实施计划，有没有纰 | `D:\桌面\无锡商业咖啡机MES项目` | 2026-11-20T11:16:01.054Z | 无锡商业咖啡机MES项目 |
| `2c6f0989-0326-4c98-b2cf-34f3d86a537f` | （无标题） | `D:\Codes\DSH动态流程引擎插件` | 无 lastPrompt（旧未提示会话） | DSH动态流程引擎插件 |
| `session-081ccc2e-55aa-4596-974d-88e377fc9861` | 测试一下 | `C:\Users\sir_c\.dsh\dsh_orb` | 2026-12-08T02:25:04.682Z | dsh_orb |
| `session-887b8cd1-0f0d-4e1f-9462-8cda27db9581` | Continue from session handoff file | `D:\Codes\dsh-tree-harness` | 2026-11-11T06:02:31.939Z | dsh-tree-harness |

- 未自动挂载原因：`workspaceController` 的 Remote 面没有 attach 方法；宿主内部接口是 `workspace.attachSession(sessionId)`（`dsh-workspace`），需宿主侧/管理入口执行。用户确认后可逐条 attach，不改归档状态。
- 492 条 RSI 子目录会话与 9 条 dsh_orb 子目录会话已按旧测试归档（见 §3 表），但仍可在归档视图 unarchive 后处理。

## 4. 运行态核对与生效条件（重要）

- 写回磁盘后立即调用 `assistant_session_list pattern=session-df9a35ed-43ad-4fbd-bc88-0b97bccb6c2a`（该 id 已被追加归档）→ **仍返回 1 条**、未过滤；保留项 `session-2d0c763d…` 正常返回。
- 原因：`lib/tools/dialog.js` 的 `assistant_session_list` 读 `ctx.get('workspaceRegistry').archivedSessionIds`（宿主内存），不是每次读 `workspace.json`；宿主在 19:30 启动时加载了旧 70 条归档集合。因此 **磁盘已生效、运行中宿主未生效**。
- **需重启 DSH**（非仅刷新 Web 页面、非只重载 personal-core）：重启后宿主从 `workspace.json` 重新加载 625 条归档集合，`assistant_session_list`、左侧会话树、浮窗「会话/项目」会隐藏这些会话（个人核心的 staff snapshot 早已按 `archivedSessionIdSet(ctx)` 过滤，见 docs/fix-2026-12-09-archived-sessions.md）。
- **重启前风险**：若在重启前发生会写 workspace 的操作（新建会话、重命名、归档/取消归档等），运行中宿主可能把旧内存状态（70 条）写回并覆盖本次磁盘追加。请尽快重启；若发现被覆盖，按 §5 恢复备份或重新执行 `archive-added-ids.json`。
- 重启后验证建议：`assistant_session_list workspace=D:\DSH助理` 应只剩 5 条非归档根会话；未分组根会话应只剩 4 条（可归入清单）；全局归档数读取磁盘应为 625。

## 5. 恢复方法

1. 先在界面/`unarchiveSession` 恢复单条：归档只进 `archivedSessionIds` 集合，不删会话文件；重启后可在「View options → All conversations / Archived only」看到并取消归档（或由宿主侧 `workspaceRegistry.unarchiveSession(id)`）。
2. 整体恢复：**停止 DSH**，将备份 `D:\Codes\dsh-personal-core\tmp\session-cleanup\workspace.json.bak-20261229-211453` 覆盖回 `$DSH_HOME\storages\workspace.json`，核对 SHA256=`5793ac58…`，再启动 DSH。
3. 不要在运行中直接覆盖 `workspace.json`（同 §4 的内存覆盖风险）。
4. 任何时候恢复都不需要、也不会恢复被归档的会话内容文件——它们从未被删除。

## 6. 2026-12-30 重启后追加核验

- DSH 已再次重启，`workspace.json` 的 `archivedSessionIds` **保住并变为 628 条**（昨日追加的 555 条全在；之后另有 3 条精确匹配项 `session-081ccc2e…`、`25b32c59…`、`session-887b8cd1…` 被追加；仅 `2c6f0989…` 仍未归档）。重启前担心的旧内存覆盖没有发生。
- 重启后首次 `assistant_session_list workspace=D:\DSH助理` 仍返回 count=179：51 个已归档 root 被过滤，但它们的 173 个 subagent 中 48 个属于已归档 root 的后代没有被过滤。**P7.26 已修**（沿 `parent_session_id` 链继承归档状态），热重载后同一查询 **179 → 131**；归档 root 与其后代查询均为 0。剩余 125 个 subagent 均属于保留的 `session-9a7386f5…` 等 root。
- 详见 [docs/65](65-post-restart-verification-2026-12-30.md)。
