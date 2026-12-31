# 参谋长自我改进候选（Proma Bot 第二轮）

> 日期：2026-12-21　基线：`main` @ `6d35f04`（`.git/logs/HEAD:8`，本仓）
> 范围：Proma Bot/Super Agent 最新性核实 → 对照本仓现状 → 从第一轮 12 条「可借鉴点候选」筛出 P0 3 条
> 纪律：本轮只新增本文档，**未改源码、未改外部仓库、未 push、未 commit**（本执行子会话无 shell/git 权限）
> 证据分级：**[代码]** = 本仓源码可复核；**[外部元数据]** = 只读外部仓库 `.git/` 文本；**[文章]** = 仅文章描述；**[推断]** = 需真机/宿主源码验证

---

## 0. 结论（先看这三行）

1. **「最新」未能重新核实**：本会话不能运行 git（`terminal_open` 被拒、无 bash），`web_fetch`/`web_search` 访问 GitHub 遇宿主侧 HTTP 402（Insufficient Balance）；本地 `Proma-upstream` 元数据仍指向 Bot 发布之前，**仍未找到 Bot/Super Agent 实现代码**。远端 2026-12-16 之后是否有新提交/分支，见 §6 未确认项。
2. **本仓工具面实际是 16 个 `assistant_*` 工具（watch 默认关闭时实挂 15 个）**，不是 README 写的 13 个，也不是 `index.js` 头注释写的 15 个；差额来自 P7.1/P7.5.2 的 3 个 `assistant_session_*`。详见 §2.1 与 §2.7。
3. **本轮 P0 只留 3 条**：**P0-1 独立 Organizer 验收（C2）**、**P0-2 跨会话工具的来源边界/递归封口（C4，缩窄版）**、**P0-3 派发收敛契约 + 幂等键（C5）**。其余 9 条降为 P1/P2（§4），下一步 RSI 假设见 §5。

---

## 1. 「最新」核实：实际做了什么、看到什么

### 1.1 实际尝试（均未绕过权限限制）

| 尝试 | 结果 |
|---|---|
| `terminal_open`（想在 `D:\Codes\dsh-personal-core` 执行 `git ls-remote`） | 拒绝：`Subagents cannot open terminals because the user cannot see them; use bash for shell commands instead.`；本会话工具面无 `bash`/`pwsh` 可调用 |
| `web_fetch https://api.github.com/repos/proma-ai/Proma/branches?per_page=100` | `DeepSeek API error (HTTP 402): Insufficient Balance (request_id: ba82d6ca-2d1e-4c33-a181-77ddf0f206f0)` |
| `web_fetch https://api.github.com/repos/proma-ai/Proma/commits?per_page=20` | 同上：`HTTP 402 … (request_id: 02264a43-1228-4415-b82e-53f2bb01d10e)` |
| `web_search`（Proma/GitHub/Bot 关键词） | 同上：`HTTP 402 … (request_id: 7bd8a2d1-9adf-4964-b306-cc7e9c1e8178)` |
| MCP `gemini-web` 资源列表 | `mcp-client(gemini-web): server is disconnected` |

因此：**未创建 `tmp/proma-probe/`、未浅克隆、未 fetch、未改外部仓库**；`tmp/proma-probe` 不存在（本仓 `tmp/` 仅有历史 QA 脚本）。

### 1.2 本地只读元数据（可复核，但不是远端现状）

| 事实 | 证据 |
|---|---|
| 工作树分支 `feat/session-command-tools`，HEAD `be37fc23a38aa1a10deb5ae288bdaf11acf731e7`；最后一次操作是该分支上的 `commit (amend): feat(agent): 会话指挥工具（mcp__session__*）— 让 Agent 列出/读取/新建/发送/归档其它会话`，时间戳 `1797396337`（2026-12-16） | `D:\Codes\Proma-upstream\.git\logs\HEAD:23-26`；`.git\refs\heads\feat\session-command-tools`（第一轮已核） |
| 本地 `main` = `79327978`；`refs/remotes/origin/main` = `d04598e`；`refs/remotes/upstream/main` = `86d9dfb`；`v0.19.62` = `4e96c5e` | `D:\Codes\Proma-upstream\.git\packed-refs:2,29,221,307` |
| 本地 `FETCH_HEAD` 共 233 行，包含约 200 个远端分支；**没有任何 bot/super-agent/organizer/researcher 分支名**（仅 `ErlichLiu/fix-dingtalk-bot-session-loss`，是钉钉 IM bot） | `D:\Codes\Proma-upstream\.git\FETCH_HEAD:1-233`（命中的 `:33`） |
| 待核 ref 的代码内容仍未读：`upstream/main`、`v0.19.62` 等只存在 ref 指针，未检出/未读源码 | 同第一轮 `docs/research/super-agent-2026-12-21/proma-bot-architecture.md:28-32,371` |

**结论（写清边界）**：截至本轮，本机可读的两份 Proma 源码仍早于 Bot 发布（2026-12-20 15:53），**仍未找到 Bot 实现**；但这只是本地 `.git` 快照能证明的范围，**不等于远端在 12-16 之后没有新提交**。要把它升级成确定结论，需要一次有网络+shell 的只读 `git ls-remote` / `git fetch --dry-run` 或浅克隆（不要改 `D:\Codes\Proma-upstream` 工作树）。

---

## 2. 本仓现状核对（全部 [代码] 可复核）

### 2.1 工具面：实际 16 个，默认挂 15 个

注册入口：`index.js:266-275`（核心 8）、`:301-326`（技能 3，含始终注册的 `assistant_skill_run`）、`:333-346`（跨会话 3）、`:350-377`（watch，仅 `watch.enabled=true` 才挂）、`:381-409`（lan，始终尝试挂）。

| 组 | 工具 | 注册/条件 | 证据 |
|---|---|---|---|
| 核心 8 | `assistant_project`、`assistant_goal`、`assistant_dispatch`、`assistant_run`、`assistant_continue`、`assistant_remember`、`assistant_recall`、`assistant_brief` | `chief` preset | `index.js:264-275` |
| 技能 3 | `assistant_skill`、`assistant_skill_index`、`assistant_skill_run` | `chief` preset；`skills_enabled=false` 时前两个不注册、第三个仍注册但在执行期拒绝 | `index.js:301-326`；`lib/skills/tools.js:93-125`；`lib/skills/run.js:91-110` |
| 跨会话 3 | `assistant_session_read`、`assistant_session_send`、`assistant_session_list` | `chief` preset **或** root 会话 | `index.js:172-173`、`:328-346`；`lib/tools/dialog.js:439,493,763` |
| 值守 1 | `assistant_watch` | `chief` preset；且须 `watch.enabled=true`（默认 `false`） | `index.js:350-377`；`lib/config-schema.js:145-173` |
| LAN 1 | `assistant_lan` | `chief` preset | `index.js:381-409` |
| 合计 | **16 个定义；默认（watch 关）实挂 15 个** | | `index.js` 上述行；`package.json:3` 版本 `0.9.32-p7.13.1` |

> 文档漂移：`README.md:5-8,14` 仍写「十三个工具」且工具表只列 13 行（无 `assistant_session_*`）；`index.js:5-6` 头注释写「15 个：核心 8 + 技能 3 + 值守 1 + LAN 1 + 跨会话 2」，漏了 `assistant_session_list`；`docs/27-g1-dialog.md:28-35` 写 `dry_run` 默认 true/`session_send_confirm` 默认 true，而现码是 `dry_run` 默认 false、`session_send_confirm` 默认 false（`lib/tools/dialog.js:538,580-586`；`lib/config-schema.js:86-88`）。**以代码为准。**

### 2.2 权限 / 区域 / 守卫边界（现状）

- **两个不同口径**：`chiefWhen` 只按 `agentPreset==='chief'` 决定工具可见性（`index.js:152-161`；`lib/assistant-scope.js:65-67`）；`isAssistantRegionAgent` 只按有效 cwd==`assistant_workspace` 决定 fs 写 guard、执行开关、工具开关等限制是否生效（`index.js:163-166,457-507,572-641`；`lib/assistant-scope.js:77-83`）。**其他工作区里的 chief 会话也看到 `assistant_*` 工具，但 guard/执行开关不跨区生效**（用户 2026-12-10 裁决，见 `docs/27-g1-dialog.md:1-6` 与 `index.js:163-166` 注释）。
- **fs 写 guard**：默认 `fs_guard_writes=true`，只在参谋长区域生效，允许根 = 参谋长工作区 + `dispatch.allow_cwd_roots` + 项目册路径 + `$DSH_HOME/personal-core`（`index.js:460-481`；`lib/fs-guard.js`）。
- **执行类工具**：`pwsh/bash/terminal_*` 等默认被限制/阻断；`allow_exec=true` 才放行（`index.js:185-189,486-507`；`lib/config-schema.js:43-49`）。`SESSION_TOOL_NAMES` 里的 `read/write/edit/glob/grep/pwsh/...` 走执行级 guard；其他工具用 `tools.restrict` 隐藏（`index.js:177-181,572-604`）。
- **子会话能力上限**：`startChild` 固定 `agentPreset:'chief'`、`delivery:'parent'`、权限上限=父会话；无 per-call 权限/sandbox 参数（`lib/tools/dispatch.js:353-396,423-429`）。模型路由受 `allowed_models`、cwd 受 `allow_cwd_roots` 约束（`dispatch.js:205-232,289-327`）。
- **身份注入**：仅有效 cwd==`assistant_workspace` 的会话注入人设/聚焦/记忆段（`lib/assistant-scope.js:50-62`；`lib/persona.js:391-431,434-452`）；`identity_scope='all'` 才全量注入（`config-schema.js:21-22`）。

### 2.3 派发与续聊边界

- `assistant_run`：在项目目录起执行子会话；任务书自动带项目目标/下一步（`lib/tools/run.js:179-190`）；启动后只把 `last_session_id/last_child_name/last_run_at` 写回项目（`:211-215`）。**每项目只有一个 last 指针，没有任务/派发台账**（`lib/projects.js:75-91,98-111`）。
- `assistant_dispatch`：通用派发，支持 provider/model/effort、cwd、output_schema、max_depth（1..3）、timeout_sec（60..3600）；返回 `{ok,child,description,route,cwd,note}`（`lib/tools/dispatch.js:436-497`）。**没有 wait、没有 dispatch_id、没有幂等键**；`startChild` 的 `activation.result` 绝不 await，超时只尽力 dispose，完成通知由宿主自动回父会话（`dispatch.js:397-421`；`run.js:5-8`）。
- `assistant_continue`：只按项目 `last_session_id` 投递（`run.js:254-271`）；跨树被拒时用 `ctx.agents.resume/get` + `followup/steer` 降级（`run.js:91-128,264-268`）。**没有「是否完成/是否收敛」查询**。

### 2.4 跨会话桥的现状与一个明确缺口

- 目标**全局可见**、不做工作区白名单（用户 2026-12-10 裁决；`lib/tools/dialog.js:286,441`；`README.md:8` 也写「作用域仅参谋长/对端根会话」）。`assistant_session_send` 默认直接投递（`dry_run` 默认 false），只有设置 `session_send_confirm=true` 才要求 `confirmed_by_user=true`（`dialog.js:538,580-586`；`config-schema.js:86-88`）；同目标 60s 内最多 3 条；写 `audit/session-send.jsonl` 审计（`dialog.js:38-40,100-126,651-669`）；首行强制加「代用户转达」标记（`dialog.js:76-78,543-551`）。
- **缺口（需真机确认）**：`dialogWhen` 对 `isChiefAgent(agent) || isRootAgentSession(agent)` 放行（`index.js:172-173`），而 `startChild` 给所有子会话传 `agentPreset:'chief'`（`dispatch.js:385`）。按 `isChiefPresetAgent` 读 `session.header.agentPreset`（`assistant-scope.js:65-67`）推断：**派发出来的子会话也会拿到 3 个 `assistant_session_*` 工具**，并可向任意会话发送——这与代码注释宣称的「子会话不给桥工具、仅参谋长/第一层会话可用」（`index.js:168-170`；`dialog.js:441,495`）不一致。`isRootAgent` 已存在（`assistant-scope.js:92-96`，`!header.parentSession`），但当前 `dialogWhen` 没有排除「有 parentSession 的 chief」。宿主是否真把 `agentPreset` 写在子会话 header 上，本轮未读宿主源码，标 **[推断]**。

### 2.5 值守（watch）边界

- 只读 6 种 check：`fs-changed/git-dirty/job-failed/subagent-pending/goal-stale/schedule-due`（`lib/watch/checks.js:22-29,296-314`）；check 5s 超时（`:32,58-69`）；单 tick 串行，空 tick 不调 LLM/不写文件（`runner.js:534-569` 与文件头 `:1-17`）。
- 命中后依次：静默时段 → fingerprint 冷却 → 单 watcher 日上限 → 每日唤醒预算（默认 20）→ 投递（`runner.js:673-707`；`watch/state.js:39-44`；`watch/runner.js:32-35`）。失败退避 60→120→300→900s，第 5 次自动禁用（`runner.js:34-35,89-92,628-651`）。
- 投递目标是**专用值守会话**（优先 `watch.session_id`/title 查找，没有则新建 root 会话，`runner.js:162-200,257-391,420-485`），不是项目主会话/参谋长会话；`watch` 默认关闭（`config-schema.js:145-173`；`index.js:350-377`）。**没有「定时结果回流项目/参谋长入口」的通道**，也没有写操作/对外发送/花钱/批 gate 的自动路径红线（`watch/tools.js:14-15`）。
- `subagent-pending` 只是 `subagents.list()` 中 running 状态计数（`checks.js:218-230`）；`dialog.js:354-372` 的 `pendingAskOf`（检测卡在 `ask_user_question` 的 callId）**没有被 watch 使用**。

### 2.6 记忆、人设、技能边界

- 记忆：append-only `memory.jsonl`；`remember` 默认 candidate，`confirm=true` 才 verified（`lib/memory.js:413-442`；`lib/tools/memory.js:32-88`）；召回为 BM25 关键词 + 128 维字符 3-gram 哈希向量的混合分（`memory.js:473-537`）；boot 只注入 verified 且按 session 缓存、截 `memory_boot_chars` 默认 2000（`memory.js:452-464`；`persona.js:434-452`；`config-schema.js:24`）；容量 2000，超出搬到 `memory-archive.jsonl` 只搬不删（`memory.js:33-34,578-605`）；每日日志单日 ≤64KB，`promoteDaily` 近 7 天出现 ≥2 次升级为 candidate（`memory.js:612-637,644-708`；`index.js:113-125`）。**没有周期性的整合/合并/去重/过期确认流程**。
- 人设：三文件 + `OPERATING.md`；只读 + `hash.json` 基线；`verifyPersona` 只告警漂移，不自动改回/不阻断（`persona.js:302-333,339-367`）；`buildOperatingBlock` 把 `OPERATING.md` 正文注入参谋长会话（`persona.js:410-415`）。注意：默认 `OPERATING` 只在文件缺失时复制/写入，已有 `$DSH_HOME/personal-core/persona/OPERATING.md` 不会被新默认值覆盖（`persona.js:339-356`）。
- 技能：`assistant_skill` 改正文/脚本/描述后 status 回落 `pending`，必须人工 `confirm`；`assistant_skill_run` 需要 `confirm:true` + `confirmed` + realpath 在技能目录内 + 只跑 node + 超时 5–120s + 审计 `skills/runs.jsonl`（`lib/skills/tools.js:93-101`；`lib/skills/run.js:69-110,115-132`；`lib/skills/prompt.js`）。这是「写入—确认—执行—审计」的现成先例，Organizer/记忆整合可复用其形态。
- P7.13.1 鉴权修复（`docs/32-p7.13.1-helper-auth-401.md:15-59`）只涉及 helper→host 路由 auth，不影响上述工具/记忆/派发边界；当前插件版本 `0.9.32-p7.13.1`（`package.json:3`）。

---

## 3. P0 候选（3 条，按本轮筛选口径）

**筛选口径**：直接服务「自我改进闭环」（可产出可验证的验收/收敛证据）＞ 有本仓可复核的明确缺口 ＞ 最小改动不依赖 Bot 实现 ＞ 不与 2026-12-10 用户既有裁决冲突。C1/C6-C12 见 §4。

### P0-1（C2）独立 Organizer 验收环节

- **机制（[文章]）**：任务完成后由独立角色验收再交付，验收与执行分离（`D:\DSH助理\reports\wx_proma_bot.txt:21,27`）。Proma 代码里**没有** Organizer 实现，只有「父子会话 + 结果通知」底座（第一轮报告 §3.1-§3.2、§5）；因此本条是**机制级借鉴**，不是照搬代码。
- **DSH 当前差距（[代码]）**：`assistant_run` 的任务书只有「完成后用一段话汇报」（`lib/tools/run.js:179-190`）；派发虽支持 `output_schema`（`dispatch.js:146-160,387,460-462`），但没有「独立验收角色/验收契约/验收产物」，验收默认由父会话或参谋长自评；本仓没有 `tree_verify`（`tree-*` 是外部 `D:\Codes\dsh-tree-harness` 的能力，不在本仓）。「完成通知」= 子会话结束，**不等于交付物通过验收**（`dispatch.js:13-14` 只说明自动回父会话）。
- **落点（文件:行号）**：
  - 零代码 M0：`$DSH_HOME/personal-core/persona/OPERATING.md`（注入路径 `lib/persona.js:410-415`）+ 固定验收任务模板；`assistant_dispatch` 的 `output_schema` 已可用（`lib/tools/dispatch.js:446-462`），验收子会话用 `assistant_dispatch` 起（`dispatch.js:464-496`）。
  - M1 如需固化：`lib/tools/run.js:144-159`（`assistant_run` 参数加可选 `acceptance`/`dod`）与 `lib/tools/dispatch.js:443-458`；新工具/流程放 `lib/tools/` 并在 `index.js:266-275` 注册；项目级台账可先复用 `lib/projects.js:101` 的 `last_*` 字段之外新增只读记录文件（不要直接改 `assistant_goal` 语义）。
- **最小实现与验收**：
  1. **M0（不改源码，先验证）**：定义固定 Organizer 任务书——输入 = 原始任务 + 验收标准（DoD）+ 产物路径；输出用 schema `{pass: boolean, evidence: string[], residual: string[], checked_at: string}`；明令「验收者只读，不改产物」；主会话规则「没有 PASS 证据不得向用户宣布完成」。
  2. 用 6 个受控任务（正常产物 2、缺文件 1、伪造证据 1、部分完成 1、歧义需求 1）跑 base（父会话自评） vs treatment（独立验收子会话）；记录：虚假完成率、返工次数、额外 token/时间、验收者是否写入文件（用 `git status --porcelain`/目录 mtime 核对）、PASS 证据是否逐条可复核。
  3. 通过线（建议，先写死再跑）：treatment 虚假完成率较 base 至少减半，且额外耗时/成本 ≤ +30%；任一条「验收者改动产物」即判违规。
- **风险 / 不做清单**：
  - 不做：不自动回滚/不自动改用户文件；验收者不允许写产物（只读，沿用 `assistant_dispatch` + 提示纪律，必要时再加 guard）；不把「验收通过」当作用户最终确认；不对「只读问答/纯信息查询」强制加 Organizer；不用 Proma 文章的「Organizer」名字冒充已核实实现。
  - 风险：同模型自评仍有偏差（需换独立上下文 + 固定检查项，不是换个名字）；验收增加成本；`DEFAULT_OPERATING` 改动不会自动覆盖已有 `OPERATING.md`（`persona.js:339-356`），M0 要显式修改实际 home 文件或做成 `assistant_skill` 技能，否则线上不生效。
  - 依赖：验收结论回传依赖宿主完成通知携带结果（`dispatch.js:13-14,397-421`）；本轮未读宿主，无法确认通知是否包含 structured result，M1 前要用真机验证。

### P0-2（C4，缩窄版）跨会话工具的来源边界 / 递归封口

- **机制（Proma [代码]）**：`mcp__session__*` 写操作校验调用方 ownership（只允许自己/祖先/后代/直接下级/同父兄弟的 send）；委派子会话不注入本工具组；`MAX_SESSION_COMMAND_DEPTH=10`（`D:\Codes\Proma-upstream\apps\electron\src\main\lib\agent-session-command-tools.ts:11-18,40`）。这是「自动运行 Agent 不乱指挥其它会话」的护栏。
- **DSH 当前差距（[代码]+[推断]）**：`dialogWhen` 同时放行 `isChiefAgent` 与 `isRootAgentSession`（`index.js:172-173`）；子会话 spawn 时固定 `agentPreset:'chief'`（`dispatch.js:385`），按 `isChiefPresetAgent` 的判定（`assistant-scope.js:65-67`）→ **chief 子会话也会看到跨会话 3 工具**，与 README/代码注释的「子会话不给桥工具」（`dialog.js:441,495`；`index.js:168-170`）冲突。`assistant_session_send` 的 `resolveTarget` 只按 id/title 查表（`dialog.js:405-426`），**没有 parent/lineage ownership 校验**；目标白名单/工作区限制已在 2026-12-10 用户裁决中取消（`dialog.js:286,441`）。
- **落点（文件:行号）**：
  - `index.js:172-173`：`dialogWhen` 改为仅在「第一层 root 会话」放行（`isRootAgentSession`，定义 `lib/assistant-scope.js:92-96`；保留现有 `isToolDisabled`）。
  - 自检：`selfcheck/dialog.test.mjs` / `selfcheck/bridge-scope.test.mjs` 增加 gate 判定用例（当前已存在桥范围测试，先核对是否覆盖子会话）。
  - 不改 `dialog.js` 的目标选择逻辑（保留 12-10 用户裁决）；**目标 ownership 校验**（Proma 式）与「第一层可读写任意会话」的既有裁决冲突，若要加必须让用户重新决策，不放进本次最小改动。
- **最小实现与验收**：
  1. 只改一行条件（root-only）并补 3 条 selfcheck：child+chief preset → `assistant_session_*` 不可见；root+chief → 仍可见；root 非 chief → 按现行用户裁决仍可用（若产品希望只给参谋长，另行决策）。
  2. 真机：派一个会尝试调用 `assistant_session_send` 的子会话，确认它拿不到/调用被拒；同时确认根会话仍能 `session_list/read`，watch 投递路径不受影响（watch 用的是 `subagents.sendMessage`/`sessionController.create`，见 `runner.js:296-338,428-444`，不走 dialog 工具）。
  3. 回归：`npm run check` exit 0、`node --test selfcheck/*.test.mjs` 全绿（当前基线见 `docs/32-p7.13.1-helper-auth-401.md:85-86` 的 271/271 记录，改前先重跑确认本机基线）。
- **风险 / 不做清单**：
  - 不做：不恢复工作区白名单（用户已撤销）；不改 `dry_run`/`session_send_confirm` 默认值（代码现为默认直接投递，见 `dialog.js:538`；要与用户确认才能改）；不限制「第一层 root 会话之间」的既有全局桥；不改 `assistant_session_read` 的只读语义（除非先证明子会话读取是风险）。
  - 风险：`isRootAgent` 依赖 `header.parentSession` 存在；若宿主对某些嵌套会话不写该字段，会误判为 root，需真机探一次；本改动只封住「子会话」这一层，**目标会话之间的所有权**仍未校验（属于 P1，需用户重裁）。
  - 价值：这是 P0 中最低风险、最快能验证的一条；建议先于 Organizer/RSI 试验落地。

### P0-3（C5）派发收敛契约 + 幂等键

- **机制（Proma [代码]）**：`delegate_agent` 立即返回，但要求调用方在回复/决策依赖子会话时先 `wait_for_delegations`（`mode=all|any`、`minCompleted`、`timeoutSeconds`，`agent-collaboration-tools.ts:880,947-987`）；`toolCallId + parentSessionId` 的幂等缓存防止 provider 重放重复建会话（`agent-collaboration-utils.ts:33-56`）。
- **DSH 当前差距（[代码]）**：`assistant_run`/`assistant_dispatch` 均在 `startActivation` 后立刻返回（`dispatch.js:374-396,397-421`；`run.js:192-223`）；**没有 dispatch_id、没有幂等键、没有 wait/收敛语义**；重复工具调用会再次 spawn；项目只保留 `last_session_id`（`run.js:211-215`；`projects.js:101-102`），无法区分「派出去」和「已完成/已验收」。CI/值守场景下这会污染成本与 RSI 样本统计。
- **落点（文件:行号）**：
  - 独立幂等/派发记录：新增只读+追加文件（建议 `$DSH_HOME/personal-core/dispatch/dispatches.jsonl`，路径约定参照 `lib/paths.js:13-45` 与 `memory.js:349-374` 的 append 模式）；不放进 `projects.json`（`projects.js` 是原子重写且字段白名单在 `:101`）。
  - 参数：`lib/tools/run.js:144-159` 与 `lib/tools/dispatch.js:443-458` 增加可选 `idempotency_key`；`startChild` 成功后在 `run.js:210-215` / `dispatch.js:487-495` 之前写记录；返回体加 `dispatch_id`、`duplicate:false`。
  - 收敛纪律：`lib/persona.js:57-77`（默认 OPERATING 的「代理指挥者」段）加一条「依赖子会话结果时必须等完成通知/读到产物后再宣布完成」；M1 若做 wait 工具，需先查清宿主提供什么等待/事件接口（本仓目前未发现可用 wait API）。
- **最小实现与验收**：
  1. M0（只改提示与返回字段）：返回体补 `dispatch_id`（= childId 或独立随机 id），项目写 `last_*` 不变；不动等待语义；用 2 个任务看「主会话是否还会在通知前宣称完成」（人工/半自动标注）。
  2. M1（幂等）：`idempotency_key` + `(parent_session_id, key, task_sha256)` → 已有记录则直接返回原 `child_id` 且 `duplicate:true`，不调 `startActivation`；同 key 不同 task/parent → `E_KEY_CONFLICT`；无 key 时行为不变。验收用 mock `ctx.subagents.startActivation` 计数：同 key 连调两次只启动 1 次；不同 task 同 key 报错；记录文件逐行 JSON 可回读；并发两次的串行/竞争行为至少有一次测试；回归 selfcheck 全绿。
  3. wait：**先不做**，直到宿主能提供可靠完成状态/事件接口（当前 `dispatch.js:397-421` 只挂 `activation.result.then(clearTimer)`，未把完成态暴露给工具调用方）。
- **风险 / 不做清单**：
  - 不做：不自动重派、不自动取消、不改 `timeout_sec`/`max_depth` 默认值；不把幂等键做成跨 parent/跨项目的全局去重（同一任务在不同参谋长会话可能合法重跑）；不记录任务全文（记 sha256 + 预览，参照 `dialog.js:663-664` 审计不落正文）；不把「收到完成通知」当成「验收通过」（那是 P0-1 的事）。
  - 风险：幂等记录需管理生命周期（按日/大小轮转，避免无限增长）；M1 之前若宿主对同一 `activation` 重放的行为未知，可能与宿主重试叠加；wait 若强行用轮询 `subagents.list()` 可能引入噪音和竞态，先不做。

---

## 4. 其余候选处置（本轮不做 P0 的原因）

| 候选 | 处置 | 理由（代码/证据） |
|---|---|---|
| C1 任务台账 + 任务关系判断 | P1 | 改动面最大（项目册只有 `last_*`，`projects.js:75-91,98-111`；要重开/续聊/完成状态机）；先做 P0-3 的派发记录，再升级成任务台账，避免两套账 |
| C3 Researcher 先补 Goal | P1（下一候选） | 现 `assistant_run` 已注入项目 goal/next（`run.js:182-184`），最小形态是任务书写法；等 P0-1 的验收契约/产物格式稳定后再加 `goal.md`，否则会多一套无人消费的产物 |
| C6 子会话阻塞上浮 | P1 | `pendingAskOf` 已存在（`dialog.js:354-372`）但 `watch` 的 `subagent-pending` 只看 running 计数（`checks.js:218-230`）；可复用 P0 后的 watch 改造，但涉及提问/权限事件协议，需真机验证 |
| C7 定时结果回流同一入口 | P1 | 现 `watch` 只投到专用值守会话（`runner.js:257-391,420-485`），无项目 inbox；加回流要过通知预算/静默/去重，且有用户打扰风险，另行设计 |
| C8 记忆整合（周期、邀请制） | P1 | 已有 `compact`（2000 条只搬不删）与 `promoteDaily`（≥2 次升级 candidate）（`memory.js:578-605,644-708`），但没有合并/去重/过期确认；需要用户确认门，不能自动删（`persona`/技能先例可复用） |
| C9 来源/角色/血缘结构化记录 | P1 | `header.parentSession`/`isRootAgent` 已有，但 `assistant_run` 只记 `last_child_name`（`run.js:211-215`）；并入 P0-3 的记录格式即可 |
| C10 定时/常驻任务上下文阈值复用 | P2 | 依赖 C7/C9 的常驻任务身份；DSH 的 `session_handoff` 是会话级外部能力，本仓不控制 |
| C11 会话「毕业」与用户接管 | P2 | 无「任务自动注入会话」的写路径（watch 只读），暂无冲突面；等有自动化执行再谈 |
| C12 Proactive 可审计模型 | P2 | Proma 自身也未落地（第一轮报告 §3.7，设计稿 `proactive-scheduler-monitor-design.md` 未实现）；DSH 现有 watch 事件流已可审计，先积累数据 |

> 第一轮的 12 条完整定义见 `docs/research/super-agent-2026-12-21/proma-bot-architecture.md` §7（`:298-362`）；本轮不重复抄录。

---

## 5. 下一步一条试验建议（可交给 RSI 验证）

**假设（H1，P0-1 的最小可证伪版）**：
> 在参谋长派发流程中增加「独立 Organizer 验收子会话」（输入 = 原任务 + DoD + 产物路径；输出固定 `{pass,evidence,residual}`；只读产物），并在主会话规则中要求「未收到 `pass=true` 的证据前不得向用户宣布完成」，可以把受控任务集上的**虚假完成率**较「仅父会话自评」降低 **≥1/3**（例如 6 题从 ≥3 题降到 ≤1 题），同时额外耗时/token 增幅不超过 **30%**。

**试验设计（RSI/AB 可直接采用）**：
- 任务：6–10 个本仓/工作区真实小任务，预先标注 ground truth 与 3 类坏样本（产物缺失、证据伪造、部分完成）；每个任务带固定 DoD 与产物路径，主模型固定，分别跑 base（父会话自评）与 treatment（+独立验收会话）。
- 指标：`false_done_rate`（主会话宣布完成但 ground truth 不通过）、`evidence_valid_rate`（证据可复核）、`rework_count`、`wall_time`、`tokens`、`verifier_write_violation`（验收者是否改了产物，必须为 0）。
- 通过/否决：上述通过线达标 → 采纳并进入 M1 固化（`run.js`/`dispatch.js` 加 `acceptance` 字段、验收结果入项目记录）；只降虚假完成但成本 >50%，或验收者写入产物 → 否决并记录失败样本。
- 前置：先落地 P0-2（root-only 跨会话门），避免验收/worker 子会话在试验期间越权发送消息；P0-3 的 `dispatch_id` 用来给每个样本生成稳定 run id。
- 备注：RSI 的 `rsi_improve` 只写 `runs/<runId>/`，采纳需人工 `rsi_accept`（见 `D:\Codes\RSI\README.md:5` 与 RSI 技能说明）；不要把本试验结果自动写回经验库。

---

## 6. 未确认项与限制（后续会话先补这些）

1. **远端最新性未核实**：本会话无 shell/git 且 web 工具 402（§1.1）。需有网络+shell 的会话执行只读 `git ls-remote https://github.com/proma-ai/Proma.git` 或 `git fetch --dry-run`；不得改 `D:\Codes\Proma-upstream` 工作树。**在完成前，不得宣称「远端没有 Bot 代码」**。
2. **Bot 实现仍不可得**：本地可读的 Proma 只到 `feat/session-command-tools @ be37fc23`（2026-12-16）与 `Proma-Easy @ win-port 981be891`（2026-11-07）；文章 `wx_proma_bot.txt:20-28` 是唯一 Bot 描述。
3. **宿主行为未读**：`startActivation` 是否把 `agentPreset:'chief'` 写进子会话 `header.agentPreset`（决定 P0-2 缺口是否真触发）；完成通知是否携带 `output_schema` 结构化结果（决定 P0-1 M0 是否可自动收结论）；是否存在可等待子会话完成/事件的 API（决定 P0-3 wait 是否可做）。本轮只读了本仓代码，**没有读宿主源码**。
4. **本轮未运行测试**：因无 shell，未执行 `npm run check` / selfcheck；`docs/32` 的 `271/271` 是 2026-12-16 的历史记录，不是本轮实测。
5. **工作树状态**：只新增本文件；未能 `git add/commit`（无 shell）。需要父会话/带 shell 的会话决定是否提交。

---

## 修订注记（2026-12-21，第三轮续查；详见 `docs/35-followup-audit.md`）

> 原文保留不动。以下为与 `docs/34`（Proma Bot 实现级解析）及 `docs/35`（后续清查）对齐后的更正与补充。**正文若与本注记冲突，以本注记与 35 为准。**

1. **§0 第 1 条 / §1 / §6.2「仍未找到 Bot 实现」「本地可读源码早于 Bot 发布」→ 已被 34 取代。** Bot 实现在商业版 0.25.6 包（`D:\Proma-dev\resources\app\dist\main.cjs` / 断行副本 `tmp/proma-bot-probe/main-pretty.cjs`）；开源 `proma-ai/Proma` 仍无 Bot。35 §4 另给出**纯净 0.25.6**（`D:\Proma\resources\app.asar`）与补丁版的对照，Bot 本体属上游、补丁 V/W 属用户补丁。
2. **§3「P0-1（C2）独立 Organizer 验收环节」→ 机制描述错误，整条改写为「验收契约 + 结构化回执」。** Proma 的 Organizer 是**任务负责人**（规划+派工+验收+交付一体），没有独立验收角色；`finish_task` 自己对照 `acceptance` 收尾（`main-pretty.cjs:81909`），prompt 明确劝阻再派「独立验收」（`:30366`）。§3 P0-1 的机制句、落点中的「Organizer 任务书/验收子会话」、§5 H1 的 A/B 假设均按此更正；「独立验收子会话」只能作为单列变量，不得以 Organizer 名义。
3. **§2.4 的 [推断] 已确认。** DSH 宿主的 `childSessionMeta()` 把 `agentPreset`（显式传入，否则继承父级）与 `parentSession` 写入子会话 header（`D:\DSHarness\resources\app.asar` grep 行 2216846-2216854；`SessionHeader` 353100）。本仓 `assistant_dispatch` 传 `agentPreset:'chief'`（`lib/tools/dispatch.js:385`）→ 子会话仍是 chief preset → `dialogWhen`（`index.js:172-173`）放行 → **P0-2 的子会话越权是真实缺口**。
4. **§3 P0-3 / §5「没有 wait API / wait 先不做」→ 更正为「宿主有原语，本仓未实现」。** 宿主 `startActivation()` 返回 `result` Promise（2216015）并区分 `delivery:'parent'|'caller'`；另有 `wait_agent` 工具（`dsh-tool-subagent-control`，等调用者收件箱，`timeout_ms`，返回 `{timedOut}`，2326537/2326599），但 chief preset 未挂载（`cordis.patch.yml:20-56`）。wait 改为 **P1**，不再是"先不做"。
5. **§3 P0-1 的依赖（完成通知是否带 structured result）已解除。** 宿主父级完成通知明确包含 `Structured result: <JSON>`（2216157），子会话被要求用 `structured_output` 工具交回（2217580/2225582）。
6. **路线顺序改为：P0-2（root-only 跨会话门）→ P0-1（验收契约/回执）→ P0-3（派发台账+幂等键）→ P1 wait。** 详见 35 §6。
7. **§4 C3「Researcher」命名**：Proma 代码里没有该词，对应 `SUBAGENT_ROLES=["research","work"]`（`main-pretty.cjs:29512`）；候选内容不变。
8. 本轮仍未做的：跑 selfcheck、真机验证、网络核实 0.25.6 之后是否有新版本。
