# 53 · 参谋长回复再收紧（硬上限 + 附件留痕 + 文件链接）

日期：2026-12-29
版本：0.9.36-p7.17 → **0.9.37-p7.18**
基线文档：[docs/52-chief-prompt-and-md-chain.md](52-chief-prompt-and-md-chain.md)

> 后续修订（2026-12-29）：P7.19 起，给人看的汇报附件改为**交互式 HTML**（由子会话制作、参谋长验收），MD 只用于记录备案、事实源和 agent 会话交互；链接主链从 `.md` 改为 `.html`。硬上限与回复结构不变，详见 [docs/54-chief-html-briefing.md](54-chief-html-briefing.md)。

## 1. 起因：P7.17 首轮测试没有守住 120 字

用户反馈：重启 DSH 后原参谋长会话能用，但回复还是偏长；随后要求「再收紧，详细的东西在附件里面写明留痕迹」，并指出窗口回复里的文件没有显示成链接形式。

先用 `assistant_session_send` 对原参谋长会话 `session-9a7386f5-9a92-4988-8786-e5bf8ad03a0c` 做了两次测试（消息带代转标记，无法撤回）：

1. 自然提问「汇报现在各项目的进展、阻塞和下一步，只汇总给我」→ 回复 **1105 字、5 条列表**，超过当时 `≤3 句 / 约 120 字 / 最多 3 条重点` 的规约；它没有原文转发子会话回报，也确实做了提炼，但为了覆盖所有项目而展开了五条。
2. 纠正「太长了，按规约重说，最多 3 句 / 约 120 字 / 最多 3 条重点」→ 回复 **166 字（含链接）、2 句、3 点**，符合规约。

journal 核对（同一会话）：
- `system/message` seq 1904：本轮已加载 P7.17 新硬规约（`The following replaces ... tool:personal-core:style`，正文 551 字），同时保留了旧 `persona-prefix` 的替换头；说明旧会话重启后确实按新预设重建，不是旧提示词。
- `user/message` seq 1906：`<system-reminder> ... Instructions from: AGENTS.md`，2538 字，含 `DSH助理（参谋长工作区）`；`dsh-agent-instructions` 已在旧会话恢复时生效。
- 结论：**装载链路生效，但模型首轮仍会为了“全量覆盖”而突破字数；需要把例外口子堵死并加重位置权重。**

## 2. 链接为什么没显示成链接

- 旧回复写的链接目标是 `D:/DSH助理/ctx/AGENDA.md`。实测该文件**存在**（7519 字节，修改于 2026-12-28 11:04:45），所以不是目标路径写错。
- DSH 0.4.0-rc.1 的渲染源码（`dsh-client-ui-primitives/src/client/markdown/file-link.ts`、`render.tsx`）：
  - `isExplicitFilePath` 明确接受 `C:/...`、`D:\\...` 等 Windows 驱动盘路径；
  - `renderAnchor` 会把本地 Markdown 链接渲染成 `MarkdownFileLink`（带文件图标的 `<button class=fileLink>`），消息完成后点击回调 `openFile(path)` 打开右侧预览；
  - `dsh-client-ui-chat/README.md` 说明 Assistant Markdown 文件链接在消息落定后于右侧栏打开，绝对路径保留同一 Session 的文件系统访问；缺少 `openFile` 委托时本地链接才退化成纯文本。
  - DSH 文档/源码示例使用 `C:/work/file.ts` 这种**无尖括号**的 Windows 路径；旧回复写成 `[AGENDA.md](<D:/DSH助理/ctx/AGENDA.md>)`（CommonMark 允许尖括号 destination，但用户窗口实测未呈现为链接；本轮不再让模型自由选择写法）。
- **本轮采取的措施**：在硬规约里钉死格式：`[简短名称](D:/绝对路径/文件名.md)`，Windows 正斜杠、**不加尖括号、不放反引号或代码块、不只写裸路径**；并强制「链接前先确认文件已实际写入/存在，不确定就不给链接」。

> 说明：本轮未在 UI 中用鼠标点击该链接做端到端验证；验证依据是 DSH 渲染源码、实际回复的 Markdown 语法、目标附件真实存在，以及下一节的现场回复。

## 3. P7.18 改了什么

### 3.1 `CHIEF_STYLE_BLOCK`（lib/persona.js）

- 标题由「硬约束，优先于其他段落」升级为「**最高优先级；硬上限不可突破**」。
- 首条改为硬上限：
  - 整条回复 **≤3 句、约 120 字（含标点与链接文字）**，最多说 **3 件事**；结论可兼作第一件事。
  - 「无论用户问多少项目、多少人、多少条回报，都不许加长；只挑最重要的最多 3 件，其余不展开。违反任何一项都算不合格。」
  - 默认结构：先一句结论，再按需列最多 2 条重点（进展 / 阻塞或风险 / 下一步与负责人）。
- 新增「**详细内容必须落附件留痕**」：
  - 完整回报、日志、验收清单、代码细节、逐项数据不得写进回复，必须写进当前工作区的报告/附件文件（按当前工作区 `AGENTS.md` 的约定；参谋长工作区默认 `reports/` 或 `briefings/`，文件名带 `YYYY-MM-DD`）；
  - 附件内容要有日期、来源、结论、明细。
- 链接规则固定为 `[简短名称](D:/绝对路径/文件名.md)`，明确禁止尖括号/反引号/代码块/裸路径；发链接前确认文件已存在或写入成功，不确定就不给链接、不编造路径。
- 「用户明确要详细方案时」也改成：只回结论 + 最多 2 条重点 + 附件链接，细节全部写进附件（不再允许以“用户要详细”为由在聊天里展开）。
- 其余派活、语气、称呼、首要职责条目保留；去掉与硬上限冲突的旧「一句结论 + 最多 3 条重点」表述。

### 3.2 工作规则与默认值同步

- `persona/OPERATING.md`、`bundle-v2/persona/OPERATING.md`、运行目录 `$DSH_HOME/personal-core/persona/OPERATING.md` 的「回复风格（与参谋长回复规约一致）」同步改写为同一硬上限、附件留痕、标准 Markdown 链接口径。
- `lib/persona.js` 的 `DEFAULT_OPERATING` 同步。
- 运行目录旧文件备份：`OPERATING.md.bak-20261229-tighten`（P7.17 版本）；更早原始版仍在 `OPERATING.md.bak-20261229-prompt`。

### 3.3 提示词末位权重

- `index.js` 的 `SECTION_ORDERS` 从
  `{ identity: 8900, style: 8940, focus: 8950, operating: 8960, memory: 8970, skills: 8990 }`
  改为
  `{ identity: 8900, focus: 8950, operating: 8960, memory: 8970, skills: 8990, style: 8995 }`。
- 即回复硬规约从 `identity` 后第一个段，移到 personal-core 所有段（含技能索引）之后，减少被 3.2k 字 OPERATING 与 6k 字记忆段压住的概率。主树与 `bundle-v2/index.js` 同步。

## 4. 实测（同一旧参谋长会话，未新开）

- 重载 host 插件后发送（2026-12-29 11:54:50，带代转标记）：
  > 再给我汇报一次现在各项目的进展、阻塞和下一步，让我一眼看清重点；详细的内容写进附件留个记录。
- 参谋长回复（11:55:41，**151 字符、2 句、3 件事**，含链接）：
  > 三条重点：dsh-personal-core 已交回复硬规约和语音修复，待重启验证；元方法论 v1.8 两例联调均因 G-04 报告知识不足而未通过；自我改进已收官（本轮结束）。RSI 暂停、其余项目冻结，详见[项目简报](D:/DSH助理/reports/2026-12-29-项目进展简报.md)。
- 附件真实落盘：`D:\DSH助理\reports\2026-12-29-项目进展简报.md`，**6301 字节**，修改时间 2026-12-29 11:55:28；抬头含「来源：assistant_brief / AGENDA.md / docs / HANDOFF / 项目册动态缓存」，正文按项目分「进展 / 阻塞 / 下一步」，有日期与来源。
- 该轮 journal：`system/message` seq **1944** 含新标题 `## 参谋长回复规约（最高优先级；硬上限不可突破）`、`硬上限：整条回复 ≤3 句`、`最多说 3 件事`、`详细内容必须落附件留痕`、`不要加尖括号`；`assistant/message` seq 1951 正文即上述 151 字符回复。
- 链接语法为无尖括号的 `[项目简报](D:/DSH助理/reports/2026-12-29-项目进展简报.md)`；路径存在、文件名无空格，与 DSH `parseFileLink` 的 Windows drive 路径分支一致。

## 5. 测试与版本

- 目标测试：`prompt-chain` + `chief-chat-behavior` + `chief-context-safety` + `persona` → **38 tests / 38 pass / 0 fail**（新增 style-order 测试 1 项）。
- 全量：`npm.cmd run check` → exit 0；`npm.cmd run selfcheck` → **350 tests / 350 pass / 0 fail**。
- `node devtools/verify-parity.mjs` → `filesA/filesB=122 / 122`、`diff: []`、双树版本 `0.9.37-p7.18`、`dsh equal true`、`hooks []`、`baks []`。
- `git diff --check` → exit 0。
- 变更文件：`lib/persona.js`、`index.js`、`persona/OPERATING.md`、`bundle-v2/lib/persona.js`、`bundle-v2/index.js`、`bundle-v2/persona/OPERATING.md`、`package.json`、`bundle-v2/package.json`、`README.md`、`selfcheck/chief-chat-behavior.test.mjs`、`selfcheck/prompt-chain.test.mjs`、本文件、`docs/52` 顶部修订注记；运行目录 `OPERATING.md` 已同步并留 P7.17 备份。
- 插件已重载；语音 child/helper 正常，测试注入标记未启用。
- **未验证**：在 UI 中用鼠标实际点击新链接打开右侧栏（视觉/点击确认留给用户；语法与目标文件已实测正确）。测试消息和新报告附件留在参谋长会话/工作区，属有意留痕。

## 6. 生效与回滚

- 生效：`CHIEF_STYLE_BLOCK`、`SECTION_ORDERS`、`DEFAULT_OPERATING` 为 host 代码，重载 `@local/dsh-personal-core` 后对新请求生效（本次实测未重启 DSH 即生效）；运行目录 `OPERATING.md` 下次 assembly 读取。`preset-chief` 未改动，旧会话仍可用。
- 回滚：还原上述代码/README/测试/版本与两处 `persona/OPERATING.md`；运行目录可从 `OPERATING.md.bak-20261229-tighten` 恢复；删除本文件、`docs/52` 顶部注记和新增测试即可。无需迁移任何项目数据或记忆；参谋长在测试中写的报告附件如要清理，由用户决定。
