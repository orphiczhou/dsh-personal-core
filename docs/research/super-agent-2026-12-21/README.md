# 自构造（Proma Bot → 自我改进）

> 工作区：`D:\Codes\dsh-personal-core\docs\research\super-agent-2026-12-21`　建立：2026-12-21
> 第一轮状态：**完成**（只读盘点 + 源码解析；未改动任何外部仓库）

## 为什么有这个项目

Proma（`proma.cool`）在 2026-12-20 发了《Proma Bot，关于 Bot/Super Agent 的架构设计》，把 Agent 产品从「单会话」推进到「常驻 Bot」：用户随时发任务，Bot 判断任务关系并派 Subagent，Organizer 验收交付，定时任务结果回流同一个 Bot；作者明确说该架构可以继续扩展记忆、Skills，甚至「只针对用户自己场景的 RSI（递归自我改进）」。

本项目要回答的问题是：**这套 Bot/Super Agent 架构里，有哪些机制值得搬进 DSH 的「参谋长 + 子会话 + assistant_*」体系，用来做自我改进（自构造 / RSI）？** 因此第一轮做两件事：把既往相关素材收拢成索引，再把能拿到的 Proma 代码读到文件/行号级别。

## 结论先行（2026-12-21）

> 第二轮补记（同日晚）：已在**商业版 0.25.6 dev 包** `D:\Proma-dev\resources\app\dist\main.cjs` 找到 Bot 实现并完成实现级解析（见 [docs/34-proma-bot-implementation.md](../../34-proma-bot-implementation.md)）。下面第 1–4 条是**第一轮**结论（只针对两份开源仓），保留作历史记录；开源版 `proma-ai/Proma`（main=86d9dfb，2026-09-26，`git ls-remote` 2026-12-21）仍无 Bot。

1. **本地没有找到 Proma Bot / Super Agent 的实现代码。** 两份可读源码（`Proma-upstream`、`Proma-Easy`）的最新提交都在 Bot 发布之前；`Proma-upstream` 全仓检索不到 `Organizer` / `Researcher` / `Super Agent` / Bot 模式，`Proma-Easy` 的 `Researcher` 仅出现在旧设计文档里（Claude SDK 时代的内置子 Agent 名），不是 Bot 的 Researcher；`Bot` 的命中全部是飞书/钉钉/Slack 的 IM bot 桥接，与 Bot/Super Agent 不是一回事。
2. **能核实的只有「Bot 之前」的底座**：协作子会话委派（`mcp__collaboration__delegate_*`）、跨会话指挥（`mcp__session__*`）、定时任务（Automation）、工作区记忆刷新、Proactive 设计稿。它们足以支撑对 Bot 架构的**机制级**对照，但不能当作 Bot 的实现细节引用。
3. **商业版未在本机安装**：常见安装目录无 Proma/PromaBot 的 `app.asar`；仅发现数据目录 `C:\Users\sir_c\.proma`（配置/工作区/会话数据，非代码）。
4. 文章本身是唯一权威的 Bot 描述，已存档；文中的「接下来要做」（记忆整合、手机端等）**无法用代码验证**。

## 交付物

| 文档 | 内容 |
|---|---|
| [docs/prior-index.md](docs/prior-index.md) | 既往工作索引：Proma 双仓、RSI 盘点、文章、DSH 历史会话、参谋长/树 harness 等，每条给出绝对路径、是什么、关系、状态 |
| [docs/proma-bot-architecture.md](docs/proma-bot-architecture.md) | 代码版本核实、模块地图（绝对路径:行号）、数据流、角色边界、与 DSH 参谋长体系的对照、可借鉴点候选 |
| [docs/34-proma-bot-implementation.md](../../34-proma-bot-implementation.md) | 第二轮（2026-12-21 晚）：商业版 0.25.6 dev 包 `main.cjs` 的**实现级**解析——多 Bot 落盘、pi SDK 绑定、四类会话工具面、Organizer/Supervisor/routine、任务状态机、配额与门禁、与本仓 16 工具的对照、3 条 P0 |

## 当前进度

| 步骤 | 状态 | 证据/备注 |
|---|---|---|
| 文章正文与发布时间固定 | ✅ | `D:\DSH助理\reports\wx_proma_bot.txt`（40 行）；HTML 内 `createTime='2026-12-20 15:53'` |
| 既往素材收拢 | ✅ | `docs/prior-index.md` |
| Proma-upstream 版本/分支核实 | ✅ | 分支 `feat/session-command-tools` @ `be37fc23`（2026-12-16，会话指挥工具） |
| Proma-Easy 版本/分支核实 | ✅ | 分支 `win-port` @ `981be891`（2026-11-07） |
| Bot 代码定位 | ✅（第二轮，商业版 0.25.6 dev 包 `main.cjs`） | 见 [docs/34-proma-bot-implementation.md](../../34-proma-bot-implementation.md)；开源版 `proma-ai/Proma` 仍无 Bot（`git ls-remote` 2026-12-21，main=86d9dfb） |
| DSH 侧对照 | ✅（基于工具面 + personal-core 文档） | 见解析报告 §6 |
| 可借鉴点候选 | ✅ 12 条（P0/P1/P2 分级） | 见解析报告 §7 |
| 外部仓库改动 | 无 | 全程只读（read/glob/grep） |

## 下一步（需要决策）

1. **取得 Bot 实现**（才能把解析从「机制级」升级到「实现级」）：✅ 已完成——商业版 0.25.6 dev 包 `main.cjs` 已解包并解析（`docs/34-proma-bot-implementation.md`）；剩余未确认项见该文 §7（上游纯净版 vs 补丁、0.25.6 之后版本）。
2. **先做低风险试点**（不依赖 Bot 代码）：从可借鉴点候选里选 1–2 条在 DSH 侧做 A/B，例如「独立 Organizer 验收」「任务关系判断/任务台账」「会话指挥的归属校验」。
3. **与 RSI 对接**：把每条候选转成可检验的 harness 变更假设，交给 `rsi_improve` 的改进环验证，而不是直接改 prompt。

## 边界与纪律

- 本项目对 `D:\Codes\Proma-upstream`、`D:\Codes\Proma-Easy`、`D:\Codes\RSI`、`D:\Codes\DSH小插件` 等外部路径**只读**；不搬移大仓库，只索引必要路径。
- 所有「未找到 / 未验证」结论都在文档中显式标注，不用文章描述冒充代码事实。
- 本工作区仅存放索引、解析与后续实验设计；真正的插件改动落在各自代码仓，不在本项目内。
