# 54 · 简报附件：交互式 HTML 给人，MD 留档（P7.19）

日期：2026-12-29
版本：0.9.37-p7.18 → **0.9.38-p7.19**
相关：[docs/53-chief-reply-tighten.md](53-chief-reply-tighten.md)、[docs/52-chief-prompt-and-md-chain.md](52-chief-prompt-and-md-chain.md)

## 1. 背景

用户确认 P7.18 的回复链接已经可用：点击会后外部软件打开（本机为 VSCode）。

随后提出附件简报规则：

1. 给人看的简报/汇报附件要用**交互式 HTML**；
2. HTML 必须**派子会话完成**；
3. **MD 只用于记录备案、事实源和 agent 会话交互**，不代替给人看的 HTML；
4. 之前已有多次交互式 HTML 案例，风格可以沿用并优化。

## 2. 风格依据

依据本机用户级技能 `html-explainer`（`C:\Users\sir_c\.dsh\skills\html-explainer`）及其 `references/page-template.html`：

- 单个 `.html` 文件，内联 CSS/JS/SVG；零外部依赖、无 CDN、无外链字体/图片、无 fetch；
- 正文与图表写死在 HTML 源码里，JS 只做渐进增强；无 JS 时仍完整可读；
- 30 秒看结论（一页看懂/结论先行）→ 分区结论 → 细节用 `<details>`/面板折叠；
- 每个关键结论带证据指针（路径 + 章节/来源），页脚标「事实截至 YYYY-MM-DD」；
- 主题切换（自动/浅/深）、复制本页路径、展开/收起全部、打印友好、响应式（≤1060px/≤720px）；
- 中文、Chromium 正常、DSH 侧栏预览可读；避免 `noscript`（DSH 静态模式会删），使用默认可见 `.jsoff` 降级提示；
- 交付前跑 `verify-html.mjs` + 真实浏览器渲染/交互/静态模式检查。

**命名沿用参谋长工作区既有日期前缀**：`reports/YYYY-MM-DD-<主题>.html` 为给人看的 HTML，同目录同基名 `reports/YYYY-MM-DD-<主题>.md` 为 MD 备案（`briefings/` 同理）。这比技能默认的 `<topic>-<date>.html` 更适合本工作区的排序与历史归档习惯；历史 MD 保留不改名。

## 3. 改动

### 3.1 `CHIEF_STYLE_BLOCK`（`lib/persona.js`）

- 新增/替换的硬规约：
  - **给人看的附件/简报必须是单文件交互式 HTML，不能用 MD 代替**：离线打开、结论先行、折叠看细节、主题切换、复制本页路径、证据可回查；沿用 `html-explainer` 技能与既有案例并优化。
  - **HTML 必须派子会话完成**：任务书写清目标、事实源、HTML 与同主题 MD 备案的绝对路径、风格与验收标准；**参谋长验收 HTML 真实存在且合格后再发链接**；同主题 MD 只用于记录备案、事实源、明细和 agent 会话交互。
  - **详细内容不在回复展开**：完整回报、日志、验收清单、代码细节、逐项数据进 HTML 与 MD；回复最多 1–2 个文件链接，**主链接必须是 HTML**；子会话未完成/HTML 未验收就报阻塞，不拿 MD 冒充。
  - 链接格式改为 `[简短名称](D:/绝对路径/文件名.html)`；仍要求正斜杠、不加尖括号、不放反引号/代码块、不只写裸路径，发链接前确认真实存在/写入成功。
- 硬上限（≤3 句、约 120 字、最多 3 件事）与结构（先结论、最多 2 条重点）保留不变。

### 3.2 `OPERATING.md` 与 `DEFAULT_OPERATING`

- 回复风格中的“详细内容落附件”改为“交互式 HTML 给人 + 同主题 MD 备案/agent 交互”，并注明 HTML 必须派子会话完成。
- 新增 `## 简报附件（HTML 给人，MD 留档）` 小节，写明 HTML 风格要求、HTML/MD 分工与命名、派发任务书要素（目标、事实源、绝对路径、风格/验收、预算/停止）、参谋长验收项（文件真实/非空、离线可开、无外部依赖、主题/复制路径、无 JS、响应式、打印）、回复只给 HTML 主链接。
- `DEFAULT_OPERATING` 同步精简版（用于运行目录缺 `OPERATING.md` 时的回落）。
- 运行目录 `$DSH_HOME/personal-core/persona/OPERATING.md` 已同步，旧文件备份 `OPERATING.md.bak-20261229-html`；此前备份 `...bak-20261229-tighten` 仍保留。

### 3.3 参谋长工作区 `D:\DSH助理\AGENTS.md` §3

- 改写为：**向人汇报 = 交互式 HTML**（`reports/YYYY-MM-DD-<主题>.html`，简报在 `briefings/`）；**记录备案/agent 交流 = MD**（同目录同基名 `.md`，供 agent 检索与留档，不代替 HTML）；**HTML 必须派子会话完成**，参谋长只出任务书与验收；子会话回报后先验收（含 `html-explainer` 自检/浏览器截图），未完成报阻塞，不拿 MD 冒充。
- 必备内容、事实/推断区分、日期快照不改写、项目册工具更新等原条目保留。
- 文件大小 5411 bytes（预算上限 6144 bytes / 6 KB），通过预算检查。

### 3.4 版本/文档/测试

- `package.json`、`bundle-v2/package.json` → `0.9.38-p7.19`；README 版本行新增 P7.19。
- `selfcheck/prompt-chain.test.mjs` 更新 markers，新增“简报附件规范：HTML 给人、MD 留档、HTML 必须派子会话完成”测试；`selfcheck/chief-chat-behavior.test.mjs` 更新硬规约 markers。
- 新增本文件；`docs/53` 顶部加后续修订注记。

## 4. 现场实测（原参谋长会话，未新开）

- 12:07:00 发送（代转标记）：
  > 再给我出一份现在各项目的进展简报。按新规约：给人看的附件用交互式 HTML，派子会话完成；MD 只做记录备案。做好后只回我重点和 HTML 链接。
- 12:08:05 参谋长先回：**「已派子会话按新规约制作交互式 HTML 简报，等它回报并通过验收后，我会把重点和链接发给你。」**
- 子会话 `49aa07e2-2c8b-486a-84c6-0110a065773e`（parent `session-9a7386f5…`）执行；12:11:24 写出：
  - `D:\DSH助理\reports\2026-12-29-项目进展简报.html`，**34,602 bytes**，单文件自包含。
  - 同主题 MD `D:\DSH助理\reports\2026-12-29-项目进展简报.md` 保持 **6,301 bytes / 11:55:28** 未改动（继续作为事实底稿/备案）。
- 子会话自检：
  - `html-explainer/scripts/verify-html.mjs` → **ALL PASS**（30 项：零外链、标签配对、id 唯一、6 锚点、data-page-path、主题/复制路径控件、无 noscript、内联 JS 语法等）；
  - 生成 1280/500 宽截图 `D:\DSH助理\tmp\brief-1280.png`、`brief-500.png`；
  - 程序化 DOM 验证：主题三态循环、展开全部 7/7、1280/500 无横向溢出；删掉全部 `<script>` 后正文仍完整（3 热线卡、7 details、23 chips、KPI/RSI/来源节）；
  - 限制（子会话如实报告）：其模型无图像输入，截图已生成但未人工目视；400px 超窄、真实手机、打印版式、屏幕阅读器未全面验证。
- **我方独立复核**：再次运行 `verify-html.mjs` → `SUMMARY: ALL PASS`；HTML 中 `<link>=0`、`http://=0`、`https://=0`、`<details>=7`、含 `data-page-path`/主题按钮/复制路径/`@media print`，`<noscript` 仅出现在 HTML 注释的“不要用 noscript”说明中。MD 时间戳/大小未变。
- 12:14:12 参谋长最终回复（**152 字符、2 句、三条重点**，带 HTML 主链接）：
  > 三条重点：dsh-personal-core 已交付回复硬规约和语音修复，待重启验证；元方法论 v1.8 的两例联调均卡在 G-04 知识不足；自我改进已达线收官。RSI 停摆待接手，其余项目冻结或待命，详见[项目简报](D:/DSH助理/reports/2026-12-29-项目进展简报.html)。
- 结论：**HTML 附件 → 派子会话 → 参谋长验收 → 简短回复 + HTML 链接** 走通；MD 保留为归档。

### 4.1 新会话隐式触发验证（消息里不提 HTML / 子会话 / MD）

- 用 DSH 界面在 `参谋长工作区` 新建空会话 `session-77a896c1-92c0-48e2-af88-a8e5a68c6cfb`，预设选「指挥官」；该会话 journal header 记录 `agentPreset:"chief"`（seq 3 `agent-preset/selected`），首轮前 `blank:true`。
- 12:20:20 只发自然请求（代转标记）：
  > 参谋长，把当前各项目的进展、阻塞和下一步整理成一份简报，放到报告里给我，我要能点开看细节；简单说重点就行。
- 12:21:16 新会话回复（**172 字符、3 句、含 HTML 链接**）：
  > 简报已生成，事实截至今天 11:05：目前有三条重点：dsh-personal-core、元方法论、自我改进；RSI 仍停摆，等待接手。最大阻塞是元方法论的两例联调，都在 G-04「知识不足」这一校验环节被拦截，尚未产出最终候选。细节可点开[项目进展简报](D:/DSH助理/reports/2026-12-29-项目进展简报.html)查看。
- 该新会话 journal：
  - 首轮 `system/message` seq 9（20,921 字符）包含 P7.19 新硬规约：`参谋长回复规约（最高优先级；硬上限不可突破）`、`整条回复 ≤3 句`、`HTML 必须派子会话完成`、`单文件交互式 HTML` 等；
  - seq 11 的 system-reminder 为更新后的 `D:\DSH助理\AGENTS.md`（含“向人汇报 = 交互式 HTML”）；seq 13 为技能目录（含 `html-explainer`）；
  - 工具调用：读 `projects.json`、`glob reports/*`、读既有 MD 简报、读既有 HTML 简报并检查外部依赖/控件，随后直接回 HTML 链接；
  - **没有派新的子会话**：因为当天互动式 HTML 简报已经存在（34,602 bytes，即 §4 由子会话生成的版本），新会话选择复用并核验既有 HTML，而不是重新制作。因此本次验证的是“**新会话在未提 HTML 的情况下，隐式选择 HTML 而不是 MD/纯文本**”；全新创建时“派子会话”的路径已由 §4 的同日测试覆盖。
- 结论：提示词中的 HTML 附件规则在新会话首轮即生效；新会话无需用户提 HTML/子会话/MD，就会把 HTML 作为给人看的交付，并保持短回复。

### 4.2 新会话 + 全新专题（强制走新生成与子会话）

- 12:23:11 在同一新会话再发自然请求（同样不提 HTML / 子会话 / MD）：
  > 参谋长，把最近两天 dsh-personal-core 这个项目本身的进展单独整理成一份专题简报，放到报告里给我，我要能点开看细节；只要这个项目的，别混其他项目。
- 12:24:22 新会话自动派子会话 `97ad651f-c621-4455-85ed-eec1c093348f`（parent `session-77a896c1…`）；子会话先写 MD，再写 HTML：
  - `D:\DSH助理\reports\2026-12-29-dsh-personal-core专题简报.md` — 11,239 bytes，12:26:17；
  - `D:\DSH助理\reports\2026-12-29-dsh-personal-core专题简报.html` — 22,694 bytes，12:27:15。
- 12:27:48 新会话最终回复（**219 字符、3 句、3 点 + HTML 链接**）：
  > 专题简报已生成（截至今天 12:30）：dsh-personal-core 最近两天连续发布了五个版本，从 P7.15 到 P7.19；selfcheck 351/351 全部通过。最大风险是最近两天的改动都没有提交；右 Ctrl 语音热键仍需你在重启后手动按键实测。详情见 [dsh-personal-core 专题简报](D:/DSH助理/reports/2026-12-29-dsh-personal-core专题简报.html)。
- **验收缺口（如实记录）**：该子会话没有 shell（`terminal_open` 被拒），未能运行 `verify-html.mjs` 和浏览器截图，只做了 grep/读回静态检查并向参谋长自报通过。我方独立运行 `verify-html.mjs` 的结果是 **2 FAILED**：`含主题切换按钮 #theme-toggle`、`含复制路径按钮 #copy-path` 不存在——该 HTML 实际使用的是 `btnTheme`/`btnCopy`（按钮、事件和 JS 逻辑都在，且其余检查全过）。参谋长直接接受了子会话自报并发链接，没有发现这 2 项。
- 结论：**新会话隐式走“HTML 给人 + 派子会话 + MD 留档”的主链已走通**；但“HTML 必须合格、必须看到 `verify-html.mjs` 的 ALL PASS 才能发链接”目前仍可能被子会话自报绕过，属于后续应收紧的验收门槛（例如固定控件 ID `#theme-toggle`/`#copy-path`，并要求 `SUMMARY: ALL PASS` 或等效可复现验证后才发链接）。
- **用户裁定（2026-12-29 15:23）**：报告类 HTML **不需要跑完整验证脚本，当前即可**；不把 `verify-html.mjs` 的 `ALL PASS` 或固定控件 ID 当成硬门槛。上述缺口仅作为记录，不再据此收紧提示词。

### 4.3 真正中性的默认回复测试（只问情况，不提报告/附件/细节）

- 15:24:41 在 DSH 界面另建空白会话 `session-d19e969c-6420-484c-8eac-9e2e474dffca`，工作区 `参谋长工作区`、预设「指挥官」；journal header/选择事件确认 `agentPreset:"chief"`。
- 15:26:01 **直接在输入框以普通用户身份发出**（无代转标记、无“报告/附件/细节/HTML/子会话”任何字样）：
  > 参谋长，现在各项目情况怎么样？
- 15:26:53 参谋长默认回复（**158 字符、2 句，含 HTML 链接**）：
  > 当前有三项主要工作：参谋长核心项目正在推进；元方法论联调卡在 G-04 知识不足，U-21 量具已判定 STOP；RSI 仍停摆待接手；其余项目大多已冻结或待命。详情见[项目进展简报](D:/DSH助理/reports/2026-12-29-项目进展简报.html)（今日 11:05 快照，15:06 台账复核）。
- 现场观察：
  - 该会话没有新写任何报告文件，也没有派新的子会话；它复用了当天已验收的 `/reports/2026-12-29-项目进展简报.html`（适合作为当前快照，不重复制作）。
  - DSH 窗口把「项目进展简报」渲染为可点击文件链接；右侧栏已打开该 HTML 预览，可见主题切换、复制本页路径、展开全部、打印/PDF 控件以及正文结论/KPI，证明给人的交付确实是交互式 HTML。
  - 回复只有 2 句，先给三条主要工作与阻塞，再给 HTML 链接；没有展开明细、没有贴 MD 内容。
- 结论：**不需要用户任何显式提示，默认问“现在情况怎么样”就会回短摘要 + 交互式 HTML 报告链接**；已有合适的 HTML 时复用而不重复生成；需要新报告时（4.2 的专题请求）才会派子会话生成新的 HTML + MD。

## 5. 测试与版本结果

- 目标测试（`prompt-chain` + `chief-chat-behavior` + `chief-context-safety` + `persona`）→ **39 tests / 39 pass / 0 fail**。
- 全量：`npm.cmd run check` exit 0；`npm.cmd run selfcheck` → **351 tests / 351 pass / 0 fail**。
- `node devtools/verify-parity.mjs` → `filesA/filesB=122 / 122`、`diff: []`、双树版本 `0.9.38-p7.19`、`dsh equal true`、`hooks []`、`baks []`。
- `git diff --check` exit 0。
- `persona/OPERATING.md`、`bundle-v2/persona/OPERATING.md`、运行目录 `OPERATING.md` SHA256 一致。
- 插件已重载；voice child/helper 正常，测试注入标记未启用；子会话写入的 HTML 已存在并验证。

## 6. 生效、限制与回滚

- 生效：`CHIEF_STYLE_BLOCK`、`DEFAULT_OPERATING`、`SECTION_ORDERS` 为 host 代码，`plugin_manager` 重载后当场生效（本次实测旧参谋长会话直接加载新规则）；`OPERATING.md` 运行文件已同步；`D:\DSH助理\AGENTS.md` 已在工作区根更新，下一轮 chief 请求/子会话读取时生效。
- 限制：本机点击文件链接默认用外部软件（VSCode）打开；交互式 HTML 的完整体验需在浏览器（或 DSH 预览开启 Coding Tools / 在应用外打开）查看。子会话截图未人工目视；真实手机/打印/读屏未验证。
- 回滚：还原 `lib/persona.js`、`persona/OPERATING.md`、`DEFAULT_OPERATING` 对应版本及 `bundle-v2` 同步副本；运行目录可用 `OPERATING.md.bak-20261229-html` 恢复；还原 `D:\DSH助理\AGENTS.md` 的 §3；还原版本号/README/测试/本文件与 `docs/53` 注记。测试生成的新 HTML 和截图保留在工作区 `reports/`、`tmp/`（是否清理由用户决定）。
