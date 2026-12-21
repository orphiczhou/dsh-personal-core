# 既往工作索引（Proma / 自我改进）

> 盘点时间：2026-12-21　方式：只读（`read` / `glob` / `grep` + 会话元数据查询）
> 原则：只索引与摘录必要路径，不搬移/复制任何大仓库，不改外部仓库内容。

## A. Proma 代码仓

| # | 位置 | 是什么 | 与本次解析的关系 | 当前状态 |
|---|---|---|---|---|
| A1 | `D:\Codes\Proma-upstream` | Proma 上游开源版；remote `upstream=https://github.com/proma-ai/Proma.git`，`origin=https://github.com/orphiczhou/Proma.git`（`.git/config:8-16`） | 本轮主解析对象；Bot 出现前的最新开源底座 | **只读**。当前分支 `feat/session-command-tools`（`.git/HEAD:1`），HEAD `be37fc23`（`.git/refs/heads/feat/session-command-tools:1`），提交 `feat(agent): 会话指挥工具（mcp__session__*）`（`.git/logs/HEAD:26`）；`apps/electron/package.json:3` 版本 `0.19.59`。工作树 44k 级文件（含 node_modules） |
| A2 | `D:\Codes\Proma-Easy` | Proma 商业 fork（`origin=orphiczhou/Proma-Easy`），南大 nanju 实验的改造基座 | 对照/移植源；含 nanju 专用门禁，可看 Proma 扩展方式 | **只读**。当前分支 `win-port`（`.git/HEAD:1`），HEAD `981be891`（`.git/logs/HEAD:8`，2026-11-07），`apps/electron/package.json:3` 版本 `0.17.139`。Bot 相关实现不存在（见解析报告 §2） |
| A3 | `D:\Codes\Proma-upstream\docs\proactive-scheduler-monitor-design.md` | Proma Proactive Center 设计稿 Draft 1（2026-05-18），把定时任务/Monitor/Memory/Routine 合并成主动协作系统 | Bot 出现前的「主动协作」设计预演，可对照 Bot 的定时回流/组织者思路 | 设计稿：§1 背景 `:7-19`，§2 产品目标 `:21-39`，§3 设计原则 `:51-88`；§2.3 非目标明确写「云端 always-on agent」不在第一阶段（`:43-49`，具体 `:46`）。**未落地**：当前 upstream 源码 `grep -r proactive apps/electron/src` 仅 1 处无关命中（`agent-recommend-tool.ts:77`） |
| A4 | `D:\Codes\Proma-upstream\docs\linux.md` | Linux 发布目标说明（Ubuntu 22.04） | 说明官方分发形态（.deb/AppImage），判断本机是否有商业版安装痕迹时参考 | 现存，未细读 |

### A 组注记

- upstream 的本地 `main` 指向 `79327978`（`.git/packed-refs:2`）；远端指针 `origin/main=d04598e`（`:29`）、`upstream/main=86d9dfb`（`:221`），`v0.19.62` 标签指向 `4e96c5e`（`:307`）。**这些更新的 ref 未检出**，本轮的源码结论以工作树（`be37fc23`）为准，未读取未检出的更新内容。
- 分支名中没有 bot/super-agent 相关分支；最接近 Bot 方向的分支名有 `feat/proactive-collaboration-trigger`、`agent-scheduled-task-prompt`、`feat-automation-collab-create`、`fix-delegation-completion-notify`、`move-agent-child-sessions` 等，均为未检出 ref，只做线索登记、不据此推断实现。
- Proma-Easy 的工作树相对 upstream 多了大量 nanju 相关文件（如 `nanju-router-gate.ts`、`nanju-delegate-guard.ts`、`nanju-phase-gate.ts`），说明它是项目定制 fork，不是 Bot 分支。

## B. 文章与原始页

| # | 位置 | 是什么 | 与本次解析的关系 | 当前状态 |
|---|---|---|---|---|
| B1 | `D:\DSH助理\reports\wx_proma_bot.txt` | 《Proma Bot，关于 Bot/Super Agent 的架构设计》纯文本（40 行） | 本轮唯一权威的 Bot 架构描述：Bot 任务关系判断/追加（`:20`）、Organizer 验收交付（`:21`）、定时任务回流（`:22`）、三层架构（`:24`）、Researcher/Worker 两类子 Agent（`:27`）、RSI 扩展（`:28`） | 已存档。**所有 Bot 语义引用均以此为准** |
| B2 | `D:\DSH助理\reports\_wx_proma_bot.html` | 同一文章的原始 HTML（63,418 行） | 校验发布时间与来源：`createTime='2026-12-20 15:53'`（`:22793`），`oriCreateTime='1797753236'`（`:22792`）；公众号昵称 `erlich.fun`（`:46513`）；文中作者自述「我是 Proma Agent 和 Proma Bot 的开发者 Erlich」（正文 `:1`） | 已存档，未做 DOM 解析（只取元数据） |

> 文章时间关系：文章 2026-12-20 15:53 发布；upstream 最新提交 2026-12-16；Proma-Easy 最新提交 2026-11-07。**两份本地源码都早于 Bot 发布**。

## C. RSI / 环境盘点素材

| # | 位置 | 是什么 | 与本次解析的关系 | 当前状态 |
|---|---|---|---|---|
| C1 | `D:\Codes\RSI\README.md` | Harness² / 递归自我改进素材库（2026-10-20 建立），含主论文 `2610.14224`、11 篇论文、开源项目 clone、DSH 插件可行性评估 | 自我改进（RSI）的方法论来源；Bot 作者所说「RSI」的技术参照 | 现存；`README.md:5` 给一句话（不改模型权重，让 Agent 递归改写 harness） |
| C2 | `D:\Codes\RSI\dsh-harness-rsi` | DSH 的 Harness²/RSI 插件实现与实验（`plugin/`、`spike/`、备份等） | 后续把「可借鉴点」转成 RSI 实验的落点 | 现存（`plugin/package.json` 等可见） |
| C3 | `D:\Codes\RSI\docs\env-evo\inventory.md` | 2026-11-28 本机环境盘点（30 个 `D:\Codes` 目录 + 问题清单） | 给仓库地图与双 fork 决策；Proma 条目见 `:63`（multi-agent-collab-platform）、`:66`（Proma-Easy）、`:68`（Proma-upstream）、`:72`（tree-harness）、`:145-148`（P10 双 fork）、`:205`（P10 待决策） | 历史快照。**其中 3 个路径本轮已读不到**（见 F 组） |
| C4 | `D:\Codes\RSI\docs\env-evo\REPORT.md` | env-evo 结论与路线图 | `:70` 把「Proma 双 fork 去留」列为需人工决策项（P10） | 历史结论；与本次 Bot 解析无直接代码关系 |

## D. DSH 自身（对照对象与改进落点）

| # | 位置 | 是什么 | 与本次解析的关系 | 当前状态 |
|---|---|---|---|---|
| D1 | `D:\Codes\DSH小插件\plugin-personal-core` | 「冷静参谋长」插件 `@local/dsh-personal-core 0.9.32-p7.13.1`（`README.md:5`），13 个 `assistant_*` 工具（`README.md:16-30`）：project/goal/dispatch/run/continue/remember/recall/brief/skill/skill_index/skill_run/watch/lan | **对照主体**：解析报告 §6 把 Bot 的 Bot/Organizer/Researcher/Worker 与参谋长/子会话/assistant_* 逐项对照；§7 的落地点也以它为主 | 活码（README `:38-46` 说明以 link/junction 装入 desktop profile）；本轮只读 |
| D2 | `D:\Codes\DSH小插件\plugin-personal-core\README.md` | 参谋长能力与边界说明 | 身份条件注入「仅有效 cwd=`D:\DSH助理` 的会话」见 `:34`；记忆/值守/跨会话桥的版本沿革见 `:5-8` | 现存 |
| D3 | `D:\Codes\DSH小插件\plugin-personal-core\docs\00-design.md` | 参谋长 P0 设计稿 | 派发/续聊/记忆的最小闭环见 `:13-14`、工具树 `:32-33`；`assistant_continue` 的跨树限制（P0）见 `:271`；派发计划 mroute 对接见 `:384` | 现存 |
| D4 | `D:\Codes\dsh-tree-harness` | DSH 树形任务分解执行 Harness + 插件集合（MIT，2026-11-15 实测快照，`README.md:3-14`） | 「验收/审计/子会话树」的现成落点：`tree_*` 9 工具、`tree_verify` 路由与对抗式验证（`README.md:22`）、`session_handoff`（`:24`） | 现存；活体运行中（`README.md:28`） |
| D5 | `D:\Codes\nanju-dsh` | 南大 Nanju 双脑协作 → DSH 桌面插件（`README.md:3-5`），架构建在 `dsh-tree-harness` 之上 | Proma-Easy → DSH 的一次完整移植先例与教训（规划/交接/验收链） | 现存（最新交接 2026-11-06，`README.md:20`） |
| D6 | `D:\Codes\multi-agent-collab-platform` | 南大「Agent 编程方法论实验」平台，基于 Proma 源码构建（代号 nanju，`README.md:3`、`:10`、`:34`），内带 `proma-source/` | 证明 Proma 已被二次开发；本轮未读其内部代码 | 现存 |
| D7 | `D:\Codes\DSH小插件\README.md` | 插件 monorepo 的 mroute 说明（多子会话模型路由，advisory-only，`:3-9`、`:34-50`） | 说明 DSH 侧已有「跨项目/多子会话派发 + 模型路由」能力，与 Bot 的调度层部分重合 | 现存 |
| D8 | `D:\DSH助理\reports\2026-12-21-人格记忆助手会话调研.md` | 对「造出参谋长」的会话与代码的调研（2026-12-21） | 给出 DSH 侧事实底账：13 个 `assistant_*`（`:24`）、记忆/值守/跨会话桥（`:26-28`）、未决限制（`:34-36`） | 现存，本轮复核引用 |

> DSH 侧「assistant_*」的权威事实来源是 personal-core 的 README 与当前会话 system prompt 的工具面；本项目不改它，仅在解析报告中做对照。

## E. DSH 历史会话（只读引用，不搬移）

| # | 会话 | 时间 / cwd | 内容与关系 | 当前状态 |
|---|---|---|---|---|
| E1 | `session-612e61f6-dd66-4fc4-801f-b3c16832530c`「解析Proma机器人代码备改进」 | 2026-12-21；cwd `D:\DSH助理` | **本项目的父会话**：拿到文章正文、建 `D:\Codes\dsh-personal-core\docs\research\super-agent-2026-12-21` 并派首轮子会话；记录两次派发（glm-5.3 429、claude-fable-5-2 不支持 effort=high）与重派 | 存在（`live=true`，未在跑）；其中确认「selfconstruct2 未产出文件」——本轮即该任务的重做 |
| E2 | `session-732500a0-adc2-4248-93df-d0908099ab3b`「Proma-Easy功能移植DSH插件可行性评估」 | 2026-10-16；cwd `…\default-workspace` | 记录四仓关系：`tree-harness`（源码资产）→`dsh-tree-harness`（产线）→`nanju-dsh`←`proma-easy-dsh`（冻结基线）；含 nanju 移植计划与交接 | 存在（持久化） |
| E3 | `session-4fc7cbfd-5bc0-4e82-92b1-c70235d2f1eb`「配置 Gemini MCP 到 VS Code 和 Proma」 | 2026-11-02；cwd 在 `.dsh\dsh_orb\…proma…` 工作区 | 本机 Proma 使用环境的 MCP 配置痕迹；与 Bot 架构无直接关系 | 存在（持久化） |
| E4 | `07000ae6-8abf-4934-a22f-1c025f401163`「你是 nanju-dsh 项目的 Proma-Easy」 | 2026-10-18；cwd `D:\Codes\nanju-dsh`，subagent | Nanju/Proma-Easy 移植链上的子会话 | 存在（持久化） |

> 会话元数据来源：`assistant_session_list(pattern="Proma")`；内容来源：`assistant_session_read`。

## F. 盘点落差 / 未找到（2026-12-21 实测）

| 位置 | 来源记录 | 本轮实测 | 处理 |
|---|---|---|---|
| `D:\Codes\proma-dist\README.md` | inventory `:65` 记为「Proma 部署项目」 | `read` README 报 not found；`glob` 该目录报「系统找不到指定的文件」（目录不存在） | 记为**路径已失效**，未继续递归排查；不复制/不补建 |
| `D:\Codes\proma-easy-dsh\README.md` | inventory `:67` 记为「Proma-Easy → DSH 插件规划存档（已冻结 v1.7-draft）」 | 报 not found；E2 会话中仍以「冻结基线」被引用 | 记为**路径已失效**；规划内容可能已并入 `Proma-Easy\docs\DesignDoc`（该目录确有 02_UX/03_ARCHITECTURE 等，见解析报告 §2 证据）但未逐一核对 |
| `D:\Codes\tree-harness\README.md` | inventory `:72` 记为「Proma 商业版改造，多 Agent 树形会话执行体系 v0.17.0」 | `grep` 报 path 不存在 | 记为**路径已失效**；现役等价物是 `D:\Codes\dsh-tree-harness`（D4） |
| 商业版安装目录 | 任务书要求查 `%LOCALAPPDATA%\Programs` 等 | `C:\Users\sir_c\AppData\Local\Programs\Proma`、`…\AppData\Roaming\Proma`、`C:\Program Files\Proma`、`C:\Program Files\PromaBot`、`C:\Users\sir_c\AppData\Local\Programs\PromaBot`、`D:\Program Files\Proma` 均不存在 | 记为**未安装**；见解析报告 §2 |
| `C:\Users\sir_c\.proma` | — | 存在：`agent-workspaces/`、`default-skills/`、`attachments/`、`conversations/*.jsonl` 等 10,822 个文件（仅数据，未见 `app.asar`/应用代码） | 作为「本机用过 Proma」的证据登记；不做代码分析 |

## G. 一句话索引

- **要理解 Bot 架构**：先读 `B1`（文章）→ 再看解析报告 §4/§5 的角色与数据流。
- **要看代码**：看 `A1` 的 `apps/electron/src/main/lib/agent-collaboration-tools.ts`、`agent-session-command-tools.ts`、`automation-scheduler.ts`（解析报告 §3 给了行号）。
- **要落地到 DSH**：看 `D1`（personal-core）与 `D4`（dsh-tree-harness）；候选见解析报告 §7。
- **要理解方法**：看 `C1`/`C2`（Harness² / RSI）。
