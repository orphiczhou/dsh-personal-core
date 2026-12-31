# 35 后续清查：Proma Bot 证据补全与改进路线修正

> 日期：2026-12-21（第三轮续查，接 `docs/33`、`docs/34`）
> 工作区：`D:\Codes\dsh-personal-core`（`main` @ `6d35f04`；插件 `0.9.32-p7.13.1`）
> 范围：docs/33 与 docs/34 对齐 → 34 关键行号复核 → 上游纯净版 vs 补丁版 → DSH 宿主行为
> 纪律：**只写本仓 docs**（新增本文件 + 在 `docs/33` 末尾追加修订注记）。未改源码、未 commit、未 push，外部路径只读。
> 证据等级：**[代码]** = `tmp/proma-bot-probe/main-pretty.cjs` 或本仓源码可复核；**[纯净]** = `D:\Proma\resources\app.asar`（0.25.6 无补丁）；**[补丁]** = `D:\Codes\proma-patches\PATCHES.md` 等；**[主机]** = `D:\DSHarness\resources\app.asar`（DSH 0.3.0-rc.4）可 grep；**[推断]** = 静态阅读后判断，未运行验证。

---

## 0. 结论

1. **docs/34 的 9 个关键行号全部对上**（见 §3），未发现错位。行号只在 `main-pretty.cjs`（`;` 断行派生副本）内有效。
2. **找到了纯净 0.25.6 对照**：`D:\Proma\resources\app.asar` 与 `D:\Proma-release\resources\app.asar.disabled` 都是 `0.25.6` 且**没有任何 `proma-patch:` 标记**；`D:\Proma-release\resources\app\dist\main.cjs` 与 `D:\Proma-dev` 的 main 是 `0.25.6` + **3 处补丁标记**（`bot-channel-unlock`、`bot-session-tools`、`window-icon-by-instance`）。**Bot 本体（Organizer / 任务 / routine / Supervisor）在纯净版里就有**；34 标注的 `[补丁]` 仅指"渠道解绑"与"会话工具注入"。
3. **DSH 宿主三个未确认项都有答案**（§5）：
   - 子会话 header **会**带 `agentPreset`（`childSessionMeta` 写入）→ **P0-2 的子会话越权是真实缺口**；
   - 完成通知**携带结构化输出**（`Structured result: <JSON>`）→ P0-1 的"验收回执"有了传输通道；
   - 宿主**有** `startActivation().result` Promise 与 `wait_agent` 工具（但 chief preset 未挂载）→ 33 的"没有 wait API"不成立。
4. **docs/33 P0-1「独立 Organizer 验收」错误**：Proma 的 Organizer 是任务负责人（规划 + 派工 + 验收 + 交付一体），prompt 明确劝阻再派「独立验收」（`:30366`）。已在 33 末尾追加修订注记；P0-1 改为「验收契约 + 结构化回执」。
5. **修正后的路线**：**P0-2（root-only 跨会话门，最小）→ P0-1（验收契约/回执）→ P0-3（派发台账 + 幂等键）**；`wait` 从"先不做"改为 **P1 候选**（宿主已具备原语）。

---

## 1. 本轮方法、工具与边界

| 项 | 本轮实际情况 |
|---|---|
| 工具 | 仅 `read` / `grep` / `glob` / `write`；**本会话同样没有 shell**（无 `bash`/`pwsh`/terminal） |
| 外部路径 | `D:\Proma*`、`D:\DSHarness`、`D:\Codes\proma-patches` **只读**；未改任何外部仓 |
| asar | `read` 对 `.asar` 报 `not a regular file`；**`grep` 可读**。本文 `D:\*\*.asar:N` 的 N 是 grep 报告的**全局行号**（binary 内的换行计数），**不是源码行号**，只用于定位 |
| 网络 | `web_fetch https://api.proma.cool/api/v1/updates/latest.yml` → `DeepSeek API error (HTTP 402): Insufficient Balance`（与上一轮相同）→ **版本时效仍未能在线核实** |
| 未做 | 未运行 Proma、未跑 `npm run check`/`node --test selfcheck/*.test.mjs`、未做真机派发验证 |
| 未写 | 未改 `docs/34`（本轮只新增 35 + 在 33 末尾追加注记） |

> 结论边界：所有 DSH 行为结论来自**静态阅读宿主 bundle 的文档/声明**（其中包含大量包 README 文本）；没有启动程序验证。

---

## 2. docs/33 与 docs/34 的冲突（已在 33 末尾追加修订注记）

`docs/33` 原文保留不动；下表是"原文 → 修正"的清单（修订注记见 `docs/33-self-improve-candidates.md` 末尾）。

| # | 33 原位置 | 33 原文口径 | 问题 | 修正（依据） |
|---|---|---|---|---|
| 1 | §0 第 1 条、§1、§6.2（33:12,41,187） | 「仍未找到 Bot 实现」「本地可读的 Proma 源码仍早于 Bot 发布」 | 34 已在商业版 0.25.6 dev 包找到实现 | **已被 34 取代**：Bot 实现在 `D:\Proma-dev\resources\app\dist\main.cjs`（断行副本见 34）；开源 `proma-ai/Proma` 仍无 Bot（34 §0） |
| 2 | §3 P0-1 标题与机制（33:101-104） | 「独立 Organizer 验收环节」「任务完成后由独立角色验收再交付」 | **Proma 没有独立验收角色**；Organizer 自己按 `acceptance` 收尾（:81909），prompt 劝阻再派独立验收（:30366） | 改为「**验收契约 acceptance + 结构化回执**」；"独立验收会话"若要试，只能作为额外的 A/B 变量，不能用 Organizer 的名义 |
| 3 | §3 P0-1 落点（33:109） | 「定义固定 Organizer 任务书」「验收子会话用 assistant_dispatch 起」 | 同上；「验收子会话」不是 Proma 机制 | M0 改为：任务书固定 DoD + `output_schema {pass,evidence,residual}` + 主会话读 `Structured result`（§5.3） |
| 4 | §5 H1（33:172-179） | 「独立 Organizer 验收子会话」的 A/B 假设 | 同上，且"验收者只读"在 DSH 无 guard 支撑 | 假设改写为「验收契约+回执」；验收者写入产物仍需单独 guard 或明示为未证假设 |
| 5 | §2.4（33:79） | 「宿主是否真把 agentPreset 写在子会话 header 上…**标 [推断]**」 | 本轮读到宿主实现 | **已确认**：`childSessionMeta` 计算 `agentPreset = selectedPreset ?? parent 的 preset` 并写入 meta → header（§5.2） |
| 6 | §3 P0-3 / §5（33:145） | 「宿主无可靠等待接口」「wait 先不做，直到宿主能提供可靠完成状态/事件接口」 | 宿主有 `activation.result` Promise、`delivery:'caller'`、`wait_agent` 工具 | **改为**：本仓未实现 wait，但宿主原语存在；wait 可做，列为 **P1**（§5.4） |
| 7 | §3 P0-1 依赖（33:115） | 「完成通知是否包含 structured result…M1 前要真机验证」 | 本轮读到文档明确写了包含 | **已解除**：`Structured result: <JSON>` 在父级完成通知里（§5.3） |
| 8 | §3 P0-3 机制（33:136） | 「没有 dispatch_id、没有幂等键、没有 wait/收敛语义」 | 前三项指本仓仍成立；但"没有 wait"需按 #6 修正 | 保留派发台账 + 幂等键为 P0-3；wait 改 P1 |
| 9 | §4 C3（33:157） | 「Researcher 先补 Goal」 | 34 说明 Proma 的 "Researcher" 是 `role=research`，代码无该词 | 名称对齐（不改变候选本身） |

> 其它 33 内容本轮复核仍成立（工具面 16 个、默认 15、权限/守卫边界、记忆、技能等）；未重复抄录。

---

## 3. docs/34 关键行号复核（`tmp/proma-bot-probe/main-pretty.cjs`，478,626 行）

**逐个 `read` 点读，9 项全部命中，无错位：**

| 34 引用 | 34 的断言 | 点读到的内容 | 判定 |
|---|---|---|---|
| `:29512` | `SUBAGENT_ROLES=["research","work"]` | `SUBAGENT_ROLES = ["research", "work"];`（在 29506-29526 的常量块里） | ✅ |
| `:30366` | prompt 劝阻再派「独立验收」 | 30366 行即「· 执行者自己负责验证，报告里会写它怎么确认的。不要默认再派一个做『独立验收』…」 | ✅ |
| `:68228` | Main 的 allowTools 白名单 | 68228 行 `allowTools: [ASK_USER_TOOL, PROFILE_TOOL, reader.name, ...(deps.taskTools ?? []).map(...), ...deps.web ? [...WEB_TOOL_NAMES] : []]` | ✅ |
| `:80904` | `createTaskRuntime` | `function createTaskRuntime(deps) {` | ✅ |
| `:81416` | `submit_plan` 的 `acceptance` 可选参数 | `acceptance: Optional(String({ maxLength: TASK_LIMITS.acceptance, description: "...看到什么就算完成..." }))` | ✅ |
| `:81909` | `finish_task` 工具 | 对象项从此行开始（`name: ORGANIZER_TOOLS.finishTask, label: "交付结果"`），正文含「有验收就对照验收」 | ✅ |
| `:85528` | `createMainBotService` | `function createMainBotService(store, options2 = {}) {` | ✅ |
| `:92984` | `registerBotIpc` | `function registerBotIpc(showNote, initializeRoutines) {` | ✅ |

**追加抽查（34 其它引用）**：`:30345` `organizerSystemPrompt` ✅、`:30399` `subagentSystemPrompt` ✅、`:30666` `supervisorSystemPrompt` ✅、`:29506` `TASK_STATUSES` ✅、`:29554-29563` `TRANSITIONS` ✅、`:83917` `start()` 起 `setInterval` ✅、`:60839` 补丁标记 ✅、`:60781` `openHostedPiSession` 三分支 ✅、`:46287` `/* proma-patch:bot-channel-unlock */` ✅、`:46591` `PROMA_BOT_CHANNEL_UNLOCK` 首行放开 ✅。

**结论**：34 的行号与结论一致；本轮没有发现错位。

---

## 4. 上游纯净版 vs 补丁版（本轮新证据）

### 4.1 四份 0.25.6 副本

| 位置 | 版本证据 | 形态 | `proma-patch:` 标记 | 判定 |
|---|---|---|---|---|
| `D:\Proma\resources\app.asar` | asar 内 `"version": "0.25.6"`（grep 行 2049401） | packed asar | **0 命中** | **纯净 0.25.6**（新发现） |
| `D:\Proma-release\resources\app.asar.disabled` | 同上（grep 行 2049401） | packed asar（改名停用） | **0 命中** | 纯净 0.25.6（备份） |
| `D:\Proma-release\resources\app\dist\main.cjs` + `package.json` | `package.json:3` `"version": "0.25.6"`；main.cjs 348,717 行 | 解包 app 目录 | **3 处**：32631 `bot-channel-unlock`、42801 `bot-session-tools`、347408 `window-icon-by-instance` | **0.25.6 + 用户补丁（release 构建）** |
| `D:\Proma-dev\resources\app\dist\main.cjs` + `package.json` | `package.json:3` `"version": "0.25.6"` | dev 构建（断行副本 478,626 行） | **3 处**：46287 / 60839 / 476793（同三类） | **0.25.6 + 用户补丁（dev 构建）** |

> `D:\Proma-release\resources\app-update.yml` 与 `D:\Proma\resources\app-update.yml` 的更新源都是 `https://api.proma.cool/api/v1/updates/`；本轮无法联网校验"是否有 0.25.7+"。

### 4.2 纯净 vs 补丁：锚点级对照（能证到多细就写多细）

| 能力 | 纯净 0.25.6（`D:\Proma\resources\app.asar`） | 补丁版（`main-pretty.cjs`） | 结论 |
|---|---|---|---|
| `parseBotModelRoute` | 1568622-1568630：只认 `provider:"proma"` 或 `openai-codex`；`Object.keys(value).some(k => !["provider","channelId","modelId","speed","accountKey"].includes(k))` 直接拒 | 46330-46347：放行 `{provider,channelId,modelId}`（`__promaIsBotChannelRoute`，46288） | **补丁 V3** |
| `canConfigureBotModels` | 1568773-1568775：`return auth2.isAuthenticated && isBotModelOwner(auth2.user?.id)` | 46590-46597：首行 `if (process.env.PROMA_BOT_CHANNEL_UNLOCK !== "0") return getAuthState().isAuthenticated` | **补丁 V1** |
| 用户渠道（`__promaUserChannel`） | **0 命中** | 46372-46379、46629-46631 | **补丁 V2/V4** |
| `botModelChannels` 追加用户渠道 | 干净版本只列 codex 渠道 | 同上 | **补丁** |
| Bot 会话工具注入 | `__proma_getPiSessionTools__` / `PROMA_BOT_SESSION_TOOLS` / `__proma_botSessionGuidance__` **0 命中** | 60839-60857、60830 | **补丁 W** |
| `openHostedPiSession` 模型分支 | 无用户渠道分支 | 60781 三分支 | **补丁 V6** |
| Bot 本体：`organizerSystemPrompt` / `supervisorSystemPrompt` / `createTaskStore` / `createTaskRuntime` / `createMainBotService` / `registerBotIpc` / `RoutineEngine` | **均在**（1557542 / 1557825 / 1576349 / 1592208 / 1595320 / 1600054 / 1569690） | 同在 | **上游自带** |

**结论**：
1. 34 的 `[补丁]` 标注现在有了**独立对照**：这些能力在纯净 0.25.6 里确实不存在，不是"依据 PATCHES.md 的推断"。补丁仓 `PATCHES.md:164-198,228-256` 的 V/W 列表与缺失面对应。
2. Bot 全部功能（多 Bot、任务台账、Organizer/Supervisor、routine、completion 等）**是上游 0.25.6 的正式能力**，与本机补丁无关。

### 4.3 仍未确认（4.x 的限制）

- 仍**不是逐字节 diff**：只做了"锚点存在/缺失"与关键函数体行级对照；不能证明补丁构建里没有"未登记的小改动"。本轮看到的 `proma-patch:` 标记只有 3 处（dev/release 一致），但补丁脚本可能有不带标记的改动。
- 渲染层补丁（`BotWindow.js` 的 W1-W7、W2 归档）**未对照**：纯净 asar 里只有打包的 renderer chunk，未逐文件比对。
- `app.asar.disabled` 与 `D:\Proma` 的 asar 是否逐字节相同未验证（版本行都在 2049401，强烈提示同一构建）。
- 没有确认"当前实际运行的是哪一份"（dev / release / 纯净）——需要启动或看进程，本轮无 shell。

---

## 5. DSH 宿主行为（`D:\DSHarness\resources\app.asar`，DSH `0.3.0-rc.4`）

> 版本：asar 行 5 `"version": "0.3.0-rc.4"`。
> asar 内包含各包 README/类型声明/实现，下列行号均为 **grep 行号**。

### 5.1 startActivation 的契约与能力

| 事实 | 证据（DSH asar 行） |
|---|---|
| `startActivation({ provider, label, name?, prompt, parent, signal, delivery })` 返回 `{ childId, name, messageId?, result, dispose }` | 2216015 |
| `delivery: 'parent'` = 面向模型的完成通知；`delivery: 'caller'` = 不产生父级通知、调用方 await 结果 | 2216015、2216093、2496550 |
| `SubagentStartRequest` 字段：`cwd? / agentPreset? / label? / prompt / parent / signal / agentOptions? / outputSchema? / maxDepth?` | 2221244 |
| `SubagentCapabilities`：`agentOptions / agentPreset / outputSchema / depthLimit` | 2221156 |
| **spawn** 支持独立 `agentPreset`；省略则继承父级组合（fork 不能独立换） | 2476654、2215387、2215412 |
| 传了 `agentPreset` → 子会话追加 `agent-preset/selected` 事件 | 2218732 |
| 结构化输出：`outputSchema` 会挂 `structured_output` 工具；系统提示要求子会话"必须调用 `structured_output`，不要以纯文本结束" | 2217580、2225582、2225608 |
| 结果 Promise：`result` 在清理与通知后完成，携带 `output`/`stopReason`/可选 `structured`/`diagnostic` | 2496550、2216047 |

> 本仓用法：`lib/tools/dispatch.js:376-389` 传 `delivery:'parent'`、`agentPreset:'chief'`、`cwd`、`outputSchema`、`maxDepth`；`:398-421` 只 `activation.result.then(clearTimer)`，**绝不 await**。

### 5.2 子会话 header（P0-2 的关键）

| 事实 | 证据 |
|---|---|
| `childSessionMeta(parent, childDepth, selectedPreset)`：`const agentPreset = selectedPreset ?? parent.ctx.get('agentPresets')?.composedPreset(parent.ctx)` | 2216846-2216848 |
| meta 里有 `agentPreset`（条件展开） | 2216851 |
| meta 里有 `parentSession` / `origin:'subagent'` / `delegationDepth` | 2216852 / 2216853 / 2216854 |
| `SessionHeader` 声明含 `parentSession?`、`origin?`、`delegationDepth?`、`agentPreset?` | 353100 |
| 该 meta 由 spawn provider 传给 `ctx.agents.create` | 2218167（`meta: childSessionMeta(parent, childDepth, spec.agentPreset)`） |

**推论链（[代码]+[主机]，仍为静态）**：
`assistant_dispatch` → `agentPreset:'chief'` → `childSessionMeta(parent, depth, 'chief')` → 子会话 `header.agentPreset='chief'` 且 `header.parentSession` 存在
→ 本仓 `isChiefPresetAgent(agent)`（`lib/assistant-scope.js:65-67`）为 **true**
→ `dialogWhen`（`index.js:172-173`）`isChiefAgent || isRootAgentSession` 为 **true**
→ **子会话会拿到 `assistant_session_read/send/list`**。这与 `index.js:168-170`/`lib/tools/dialog.js:441,495` 注释「子会话不给桥工具」**冲突** —— 33 的推断**成立**。

### 5.3 完成通知与结构化输出（P0-1 的依赖）

| 事实 | 证据 |
|---|---|
| 父级通知内容：子会话非空最终文本；**若 `outputSchema` 有结果，通知里含 `Structured result: <JSON>`**；另有 provider 安全诊断（单独 text block） | 2216157 |
| 如果没有结构化结果 / 没留结尾文字，会写 `It left no closing message.` 等；被用户停止写 `The user stopped this subagent.` | 2216157 |
| 通知总是发给「在线直属父级」（同树）；离线父级不恢复 | 2216157、2216093 |
| 子会话必须以 `structured_output` 工具交回结果才算数 | 2217580、2225582 |

**结论**：33:115 的「M1 前要真机验证通知是否携带 structured result」**已解除**（文档明确写了）。P0-1 的 M0 可以靠"任务书固定 DoD + `output_schema` 三字段 + 主会话读 `Structured result`"闭环；是否真如文档所述，仍需一次真机派发验证。

### 5.4 wait / 完成状态（P0-3 的修订）

| 事实 | 证据 |
|---|---|
| 宿主有 `wait_agent` 工具（`@deepseek-ai/dsh-tool-subagent-control`），等待**调用者收件箱**，带 `timeout_ms`，返回 `{timedOut:false}` 或 `{timedOut:true}`，**不返回消息正文** | 2326537、2326599 |
| `wait_agent` 等待的是"下一步收件箱"（完成通知会作为收件箱输入）；任务板变化不会唤醒它 | 2326537 附近、2278764 |
| **chief preset 未挂载** `dsh-tool-subagent-control`（`cordis.patch.yml:20-56` 插件清单里没有）→ 指挥官会话的模型看不到 `wait_agent` | 本仓 `cordis.patch.yml:32-56` |
| 但插件代码拿得到 `activation.result`（Promise，`dispatch.js:398-421` 已有引用） | 本仓代码 + 2216015 |
| `ctx.subagents.listDescendants()` 存在；本轮读到的行字段说明只有 `path` / 目录父级 / 深度等，**未见 `lastActivityAt`**（`list_agents` 才"通过 live Agent 注册表细化活动状态"）；未逐字段核 | 2216024、2326567 |

**结论**：
- 33 的「没有 wait API」应改为「**宿主有原语，本仓未实现**」。
- 实现路径二选一（或都做）：
  1. 插件侧 `assistant_wait`：保存 `activation.result` Promise + 超时 `Promise.race`；返回 `{status, output?, structured?, stopReason?}`（要求 `delivery:'caller'` 才不会同时给你发通知；若保持 `parent`，通知仍会到，但结果可读）。
  2. 给 chief preset 加 `dsh-tool-subagent-control`（不推荐：会顺带给模型 `send_message`/`interrupt_agent`/`list_agents`，扩大工具面，且与本仓 `assistant_*` 语义重叠）。
- 34-P0-2 的"停滞检测"前提（`list()` 返回 `lastActivityAt`）**未获证实**；若要做，需另找活动时间源（session mtime / 事件流）或确认 `ctx.subagents.list()` 形状——建议继续留 P1。

### 5.5 其它

- `chief` preset 的插件集合见 `cordis.patch.yml:20-56`：persona、tool-fs、tool-fs-search、skill-filesystem、tool-skill、tool-web、tool-todo、tool-ask-user；**没有** `dsh-tool-subagent`、`dsh-tool-subagent-control`。
- 本仓 `isRootAgent`（`lib/assistant-scope.js:92-96`）读 `header.parentSession`，与 host 的 `parentSession` 语义一致。
- `selfcheck/bridge-scope.test.mjs:43-52` 只覆盖 `isRootAgent`/`isChiefPresetAgent` 两个谓词，**没有**覆盖 `dialogWhen` 的组合判定（该判定是 `index.js` 闭包，不可单测）。

---

## 6. 修正后的改进路线（P0 排序 + 每条下一步最小动作）

> 排序口径：能证伪/最小改动 > 直接补缺口 > 依赖已解除。每条都给"下一步最小动作"和验收线；详细设计见 `docs/33` 对应 P0 段（本轮只改口径，不重写设计）。

### P0-A（承 33-P0-2 / 依赖 35 §5.2 确认）root-only 跨会话门

- **为什么先做**：缺口已确认（子会话 header.agentPreset='chief' 且 parentSession 存在）；改动最小（一处判定），且能立刻阻挡"派发子会话乱指挥其它会话"。
- **落点**：
  - `lib/assistant-scope.js`：新增可测纯函数（建议名 `canUseBridgeTools(agent)`，实现 `isRootAgent(agent)`），供 `index.js:172-173` 调用；保留 `isToolDisabled` 在 `index.js`。
  - `index.js:172-173`：`dialogWhen` 改为 `canUseBridgeTools(agent) && !isToolDisabled(toolName)`。
  - `selfcheck/bridge-scope.test.mjs`：新增 3 例——`child+chief → false`、`root+chief → true`、`root 非 chief → true`（按 2026-12-10 既有裁决）。
- **下一步最小动作**：先加纯函数 + 3 条 selfcheck（不改主逻辑），跑 `node --test selfcheck/bridge-scope.test.mjs` 看到"child+chief 现在仍为 true"的红例；再改 `index.js` 使其转绿。
- **验收**：`npm run check` exit 0；selfcheck 全绿；真机派一个会调用 `assistant_session_send` 的子会话，确认拿不到工具（或调用被拒）；根会话仍可用 `assistant_session_list/read`。
- **风险**：若某些历史子会话没写 `parentSession` 会被误当 root（需真机确认 host 版本是否总是写）；`assistant_session_read`（只读）是否也收窄需用户拍板（当前建议一并收窄）。

> **实施记录（2026-12-21，接替会话）**：P0-A 已按上述落点落地（未 commit）。`lib/assistant-scope.js:105-107` 新增 `canUseBridgeTools(agent)`；`index.js:22,172-173` 改为 `canUseBridgeTools(agent) && !isToolDisabled(toolName)`，删除不再使用的 `isRootAgentSession`；`selfcheck/bridge-scope.test.mjs:56-73` 新增 4 条断言（child+chief false / root+chief true / root+default true / root 无 preset true）。实测：`node --test selfcheck/bridge-scope.test.mjs` 5/5 pass；`node --test selfcheck/*.test.mjs` 272/272 pass；`npm run check` exit 0。说明：该测试只 import `assistant-scope.js`，改 index.js 前测试即为绿（红例不可在此测试中观测），`dialogWhen` 接线靠代码复核。`bundle-v2/` 为 2026-12-16 的陈旧镜像（未进 `files` 发布清单），本次未同步。真机验证（派一个尝试调用 `assistant_session_send` 的子会话）仍未做。

### P0-B（承 33-P0-1，口径已改）验收契约 + 结构化回执

- **为什么**：Proma 的真实机制是"任务写 `acceptance`，负责人对照验收"（:81416、:81909），**不是独立验收角色**；DSH 侧 `output_schema` 已可用（`dispatch.js:453`、`run.js:156`），且宿主完成通知会带 `Structured result`（§5.3）——依赖已解除。
- **落点**：
  - M0（零源码）：固定任务书模板加入「验收标准（DoD）：…」「回执：`{pass:boolean, evidence:string[], residual:string[]}`」；`assistant_dispatch`/`assistant_run` 传 `output_schema`。主会话纪律：**未看到 `pass=true` 与可复核 evidence 不宣布完成**。
  - M1（如需固化）：`lib/tools/run.js:179-190` 任务书模板 + 可选 `acceptance` 参数（`:144-159`）；`lib/projects.js` 加 `acceptance` 字段；`lib/persona.js:57-77` DEFAULT_OPERATING 加纪律（注意 `persona.js:339-356` 不覆盖已有 OPERATING.md）。
- **下一步最小动作**：拿 2 个真实小任务，用 `assistant_dispatch` + `output_schema {pass,evidence,residual}` 跑一次，确认完成通知里出现 `Structured result:` 且能被主会话引用；再扩到 6 题 A/B（正常 2 / 缺文件 1 / 伪造证据 1 / 部分完成 1 / 歧义 1）。
- **验收（先写死）**：虚假完成率至少减半；额外耗时/成本 ≤ +30%；任一条"回执证据不可复核"记失败样本；**不再把"独立验收子会话"当通过条件**（若要试，单列变量）。
- **风险**：`Structured result` 由子会话自报，不等于真伪；同模型自评偏差仍在；`assistant_run` 的任务书模板目前没写 DoD（`:179-190`），M0 需要把 DoD 写进 task 文本或先补模板。

### P0-C（承 33-P0-3 / 34-P0-1）派发台账 + 幂等键

- **为什么**：33/34 都确认本仓只有 `last_*` 指针（`lib/tools/run.js:211-215`），无 dispatch_id/幂等键；Proma 的 task/outbox/marker 证明了"派发是状态而不是一次性调用"（34 §6 P0-1 引用）。
- **落点**：新 `lib/dispatch-log.js`（append-only JSONL，`$DSH_HOME/personal-core/dispatch/dispatches.jsonl`）；`run.js:210-215` + `dispatch.js:487-495` 写记录/加 `dispatch_id`、`duplicate`；参数 `run.js:144-159`、`dispatch.js:443-458` 加 `idempotency_key`。
- **下一步最小动作**：只做 M1 幂等（不动 wait）：同 `(parent_session_id, idempotency_key)` + 相同 task_sha256 → 返回原 `child_id` + `duplicate:true`；不同 task → `E_KEY_CONFLICT`；无 key 行为不变。用 mock `startActivation` 计数做单测。
- **验收**：同 key 连调只启动 1 次；不同 task 同 key 报错；记录文件逐行 JSON 可回读；并发一次单测；selfcheck 全绿。
- **风险**：记录轮转；不跨 parent/跨项目全局去重；不自动重派/取消。

### P1（本轮升级/新增）

| 候选 | 理由 | 下一步最小动作 |
|---|---|---|
| **P1-A `assistant_wait`**（新，源于 35 §5.4） | 宿主有 `activation.result` + `delivery`；33 的"先不做"前提消失 | 在 `dispatch.js:398-421` 保存 `{childId: activation}` 到内存 Registry；新工具 `assistant_wait(child_id?, timeout_ms)` 用 `Promise.race([result, timeout])` 返回 `{status:'done'|'timeout', output?, structured?, stopReason?}`；先只支持同会话内派发的 child |
| **P1-B 执行者停滞检测**（34-P0-2） | 34 假设 `ctx.subagents.list()` 带 `lastActivityAt`，本轮未证实（§5.4） | 先查清 `ctx.subagents.list()` 形状（真机/宿主源码）；没有活动时间字段就用会话文件 mtime 或事件流兜底，无源则 `miss()` |
| **P1-C 任务台账 / 状态机**（33 C1） | 结构最大，但 P0-C 落地后可自然演进 | 先复用 dispatch 记录，不新开第二本账 |
| **P1-D 验收者写入 guard**（P0-B 的配套） | Proma 无此机制；DSH 也没有"验收只读"的硬约束 | 若 P0-B 的 A/B 发现验收者改产物，再考虑给验收子会话加工具白名单或工作目录只读 |

---

## 7. 未确认项与限制（下一轮优先补）

1. **版本时效**：`0.25.6` 之后是否有新版本（Proma 更新源存在但网络 402；本机只找到 0.25.6 的三份副本）。`D:\` 下的备份目录未穷举（上一次 glob 全盘超时）。
2. **运行态**：当前实际运行的是哪份（纯净 `D:\Proma` / 补丁 release / 补丁 dev）未验证；`app.asar.disabled` 与 `D:\Proma` 是否逐字节相同未验证。
3. **逐字节 diff 仍缺**：本轮是锚点级/函数体行级对照；补丁构建是否有未登记改动、渲染层 W1-W7 未核。
4. **宿主真机行为**：`childSessionMeta` 的推论链（§5.2）与"完成通知带 `Structured result:`"（§5.3）均为静态证据，**没有启动程序验证**；`ctx.subagents.list()` 的形状（34-P0-2 前提）仍未查清。
5. **chief preset 是否被用户 profile 覆盖**：本轮只看了本仓 `cordis.patch.yml`（没有 `dsh-tool-subagent-control`）；实际 $DSH_HOME 的 profile 可能有叠加。
6. **未运行**：没有 shell，未跑 `npm run check` / selfcheck；`docs/32` 的 271/271 仍是历史记录。
7. **工作树**：只新增本文件 + 在 33 末尾追加；未 commit（无法观察 `git status`，无 shell）。

---

## 8. 附录：本轮检索（等价命令描述）

| 目标 | 检索 | 结果 |
|---|---|---|
| 34 行号 | `read main-pretty.cjs` 9 处 + 追加 10 处 | 全部命中（§3） |
| 补丁标记（dev） | `grep 'proma-patch:' tmp/proma-bot-probe/main-pretty.cjs` | 3 处：46287 / 60839 / 476793 |
| 补丁标记（release） | `grep 'proma-patch:' D:\Proma-release\resources\app\dist\main.cjs` | 3 处：32631 / 42801 / 347408 |
| 补丁标记（纯净） | 同上，路径换成 `D:\Proma\resources\app.asar`、`D:\Proma-release\resources\app.asar.disabled` | **0** |
| 纯净版本 | `grep '"version": "0\.25\.[0-9]+"'` 两个 asar | 2049401: `"version": "0.25.6"` |
| 纯净 Bot 本体 | `grep 'function organizerSystemPrompt|supervisorSystemPrompt|createTaskStore|createTaskRuntime|createMainBotService|registerBotIpc|RoutineEngine'` | 全在（1557542 / 1557825 / 1576349 / 1592208 / 1595320 / 1600054 / 1569690） |
| 纯净补丁能力 | `grep 'PROMA_BOT_CHANNEL_UNLOCK|__promaIsBotChannelRoute|__promaUserChannel|__proma_getPiSessionTools__'` | **0** |
| 纯净模型路由 | `grep 'function parseBotModelRoute|canConfigureBotModels|isBotModelOwner'` | 1568622 / 1568773 / 1568616（只有 codex/官方） |
| DSH 版本 | `grep '"version": "0\.[34]\.'` 首个命中 | 行 5 `0.3.0-rc.4` |
| DSH startActivation | `grep 'startActivation'` | 2216015 契约、2216093 结算、2496550 caller |
| DSH 子会话 meta | `grep 'childSessionMeta|selectedPreset|parentSession: parent'` | 2216846 / 2216848 / 2216851-2216854 |
| DSH 完成通知 | `grep 'completion notice'` | 2216157 含 `Structured result` |
| DSH wait | `grep 'wait_agent'` | 2326537 / 2326599（工具在 `dsh-tool-subagent-control`） |
| DSH 结构化输出 | `grep 'STRUCTURED_OUTPUT_TOOL|structured_output'` | 2217580 / 2225582 |
| 本仓 P0-2 依据 | `read index.js:145-204`、`lib/assistant-scope.js`、`selfcheck/bridge-scope.test.mjs` | `dialogWhen`（172-173）、`isRootAgent`（92-96）、测试无组合闸门 |
| 本仓 wait 现状 | `read lib/tools/dispatch.js:340-430` | 只挂 `activation.result.then(clearTimer)` |

---

**一句话**：Proma 的 Bot 是上游 0.25.6 的真实实现（Organizer 是任务负责人，不是独立验收）；纯净 vs 补丁的边界现在有独立对照；DSH 宿主已确认子会话继承 chief preset、完成通知带结构化输出、并提供 `activation.result`；修正后的顺序是 **root-only 门 → 验收契约/回执 → 派发台账+幂等键**，wait 升为 P1。
