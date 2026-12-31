# 52 · 参谋长提示词硬规约与 MD 载入链路

日期：2026-12-29
版本：0.9.35-p7.16 → **0.9.36-p7.17**
相关：[docs/39-voice-chat-implementation.md](39-voice-chat-implementation.md)、[docs/50-dsh-0.4-upgrade.md](50-dsh-0.4-upgrade.md)、[docs/51-voice-merge-hotkey-fix.md](51-voice-merge-hotkey-fix.md)

> 后续修订（2026-12-29）：本文件记录的是 P7.17 的状态；P7.18 的进一步收紧见 [docs/53-chief-reply-tighten.md](53-chief-reply-tighten.md)。其中 `section:style` 的 order 已由 8940 调整为 **8995**（位于 identity 8900 / focus 8950 / operating 8960 / memory 8970 / skills 8990 之后），硬规约与 OPERATING 回复风格正文以 P7.18 为准。

## 1. 本次改动（用户 2026-12-29 确认「按你的想法改」）

### 1.1 回复硬规约

`lib/persona.js` 的 `CHIEF_STYLE_BLOCK` 改为**硬约束，优先于其他段落**（同时注入任意工作区的 `chief` preset 会话；`assistant_workspace` 内的非 chief 会话也生效）：

- 明确「你是用户唯一对外界面；经理、team leader、子会话的回报不得原文转发，必须先判断、去重、提炼」。
- 默认只输出「一句结论 + 最多 3 条重点（进展 / 阻塞或风险 / 下一步与负责人）」，**总长 ≤3 句、约 120 字以内**；语音回复 **1–2 句**。
- 没有真正需要用户决定的事不要求用户拍板；原始回报、日志、验收清单、代码细节只留工作区文件，回复最多附 1–2 个可点击的绝对路径链接；用户追问再展开。
- 不用表格或步骤清单撑篇幅；旧的「≤6 行 / ≤200 字」口径从运行中的 `OPERATING.md`、仓库模板 `persona/OPERATING.md`、`bundle-v2/persona/OPERATING.md` 与代码缺省 `DEFAULT_OPERATING` 全部移除并对齐。

### 1.2 提示词装载的两处结构问题（本次一并修）

1. **身份块被注入了两遍**：`cordis.patch.yml` 的 `preset-chief` 原来在 `dsh-persona` 的 `prefix` 里写了 `{{personal_core_identity}}`，而 `personal-core` 自己也注册了 `section:identity`（同样 `{{personal_core_identity}}`，order 8900）。2026-12-28 的参谋长会话 journal（`session-9a7386f5…`）`system/message` seq 11 中因此出现两段 `## 你是谁`（分别约 2590 与 2259 字符），既浪费上下文又稀释后面的简短规约。
   - 修复：从 `preset-chief` 的 persona `prefix` 移除 `{{personal_core_identity}}`，原附加说明保留并加标题 `## 指挥官会话补充`；身份块只由 `personal-core` 的 `personal_core_identity` section 注入一次。`cordis.patch.yml` 与 `bundle-v2/cordis.patch.yml` 同步。
   - 顺带把该附加说明里的「先给结论，再给必要的证据（文件路径+行号）」改为「先给结论；证据只在必要时附，最多 1–2 个路径或链接」，避免与硬规约抢篇幅。
2. **`D:\DSH助理\AGENTS.md` 从未进入参谋长会话**：`preset-chief` 的插件列表没有 `@deepseek-ai/dsh-agent-instructions`；实测 2026-12-28 的参谋长 journal 全事件检索「DSH助理（参谋长工作区）」为 **0 次命中**。DSH 的 AGENTS.md 是由这个原生插件作为**持久 user/message 基线**注入，不是 `systemPrompt` 变量，`personal-core` 不会自动读它。
   - 修复：给 `preset-chief.plugins` 增加
     ```yaml
     - id: agent-instructions
       name: '@deepseek-ai/dsh-agent-instructions'
       config:
         maxBytes: 65536
     ```
     由 DSH 原生链路在会话首个 pre-step 读取当前 cwd 及项目根链上的 `AGENTS.md` / `CLAUDE.md`。D:\DSH助理 无 `.git` 时插件的 `findProjectRoot` 回落到 `cwd`，因此会读取该目录的 `AGENTS.md`。

## 2. MD / 提示词的真实载入链路（决定「有没有效」）

### 2.1 自动进入参谋长提示词的块

| 块 | 源 | 机制 / 顺序 | 作用域 | 修改后如何生效 |
|---|---|---|---|---|
| DSH 基础系统/开发指令、工具说明 | DSH 安装（`app.asar`） | 宿主系统/开发消息 | 全部会话 | 升级 DSH |
| `## 你是谁`（IDENTITY + SOUL + RELATIONSHIP） | **运行目录** `C:\Users\sir_c\.dsh\personal-core\persona\{IDENTITY,SOUL,RELATIONSHIP}.md` | `personal_core_identity` variable → `section:identity` order **8900**（唯一注入） | 仅 `isAssistantSession`（cwd=assistant_workspace 或 `identity_scope=all`） | 读运行目录文件；改仓库 `persona/` **不会**覆盖已有运行文件（`ensurePersonaFiles` 仅在缺失时复制模板，且只管这三件）。需要同步复制到运行目录（或删掉运行文件后重启插件让它从模板重建）。 |
| `## 参谋长回复规约（硬约束，优先于其他段落）` | `lib/persona.js` 的 `CHIEF_STYLE_BLOCK`（**不是 MD 文件**） | `personal_core_style` variable → `section:style` order **8940** | `isAssistantSession` 或任意 `agentPreset==='chief'` | 改代码后重载 host 插件；每次 assembly 重新取 variable（已有会话下一轮也取到新文本） |
| `## 当前聚焦` | `$DSH_HOME/personal-core/projects.json` 的 active project | `personal_core_focus` variable → order **8950** | 仅 `isAssistantSession` | 改 projects.json/active project |
| `## 工作规则`（含回复风格） | **运行目录** `C:\Users\sir_c\.dsh\personal-core\persona\OPERATING.md`；文件缺失时回落 `lib/persona.js` 的 `DEFAULT_OPERATING` | `personal_core_operating` variable → order **8960** | 仅 `isAssistantSession` | 每次 assembly 读取运行文件，无缓存；仓库 `persona/OPERATING.md` **不会自动部署**（`ensurePersonaFiles` 不复制 OPERATING），必须同步到运行目录或依赖代码默认值。 |
| `## 已确认记忆` | `$DSH_HOME/personal-core/memory.jsonl` 中 `verified` 且（user 或当前 active project）；`memory_boot_chars` 默认 2000 / profile 配 6000 | `personal_core_memory` variable → order **8970**，按 `MemoryStore.revision` 失效 | 仅 `isAssistantSession` | `assistant_remember` 或文件变更 → revision 变 → 下一轮重建；**candidate 不进开场块**（只 `assistant_recall` 可见） |
| `## 专属技能（仅指挥官会话可见）` | `$DSH_HOME/personal-core/skills/` 已 confirmed 的索引（最多 20 条 name+描述） | `personal_core_skills` variable → order **8990** | 仅 `isAssistantSession` | 技能正文不进 prompt，按需 `assistant_skill op=read`；改技能需 confirm |
| `## 指挥官会话补充`（chief preset 自有说明） | `cordis.patch.yml` 的 `preset-chief` persona `prefix` 字面量 | DSH `@deepseek-ai/dsh-persona` 在 Agent 创建时装配 | `chief` preset | 改 `cordis.patch.yml`，需重载 bundle/重启；定义只影响**新创建的 Agent** |
| `D:\DSH助理\AGENTS.md` | 工作区 AGENTS.md | DSH `@deepseek-ai/dsh-agent-instructions` 在首个 pre-step 注入为持久 **user/message** 基线（带标题 `Instructions from: AGENTS.md`），非 system 段；`maxBytes: 65536`；`$DSH_HOME/AGENTS.md` 若存在先注入 | 新 chief 会话（插件加入 preset 后） | 本轮修复后的新 chief 会话生效；会话中 read/write/edit 触达新目录会补载更具体 AGENTS.md；会话恢复会对账；**旧会话/本轮之前启动的 Agent 不会自动补挂插件** |

### 2.2 不会自动进入提示词的文件

- **仓库 `docs/*.md`（本轮统计仓库内共 609 个 `.md`，新增 docs/52 前为 608 个；含 docs/、persona/m0、各种报告）**：没有任何 prompt builder 自动读取它们；只有模型主动 `read`/`grep`/`session_search` 或用 `skill` 载入对应技能时才成为上下文。文档写得再好，不读就影响不了模型。
- **`persona/m0/**`、`persona/persona/**`**：归档/旧资料，不是运行来源；`lib/persona.js` 只读运行目录 `$DSH_HOME/personal-core/persona/`。`persona/m0` 仅被 OPERATING 文本引用为“原文存档”，不注入。
- **`D:\DSH助理` 的 briefings/、reports/、HANDOFF-*.md、tmp/**：只是工作区文件；本次接入 `agent-instructions` 后也只有根 `AGENTS.md`/`CLAUDE.md` 链会自动注入，其他 md 仍须按需读。
- **每日日志 `memory/daily/YYYY-MM-DD.md`**：不会自动进记忆块；OPERATING 要求需要近日上下文时自行读取今天+昨天。
- **`bundle-v2/` 与 `dist/`**：发布/运行产物不是额外提示词来源；运行态实际加载的是 `dist/host/index.js` + `dist/helper/**` + 运行目录 persona 文件（本次已同步双树并验证 parity）。

### 2.3 注入作用域（按人/会话）

- `isAssistantSession(context, config, workingDirectory)`：`workingDirectory` 投影优先，其次 `header.cwd`；等于 `assistant_workspace`（`D:\DSH助理`）或 `identity_scope='all'` 时为 true，否则为 false。
- 身份 / 聚焦 / 工作规则 / 记忆 / 技能：**仅 `isAssistantSession`**；其他工作区（例：项目根 `standard` 会话）不会自动看到这些内容。
- `CHIEF_STYLE_BLOCK`：`isAssistantSession` **或** `header.agentPreset==='chief'` 都注入；因此 `D:\DSH助理` 的 chief 会话与其它工作区的 chief 会话都有回复规约。
- 非参谋长工作区且非 chief：上述 personal-core prompt 段均返回空串，由宿主丢弃，不污染普通项目会话。

### 2.4 实测证据（journal）

- 文件：`C:\Users\sir_c\.dsh\sessions\--D-DSH~52A9~7406--\session-9a7386f5-9a92-4988-8786-e5bf8ad03a0c\session.v4.jsonl.zstd`（修复前 2026-12-28 参谋长会话）。
- `system/message` seq 11：26 个 text，总 **37364 字符**；其中：
  - `## 你是谁` 出现 **2 次**（2590 + 2259 字符）——`preset-chief` 的 persona prefix 与 `section:identity` 重复；
  - `## 参谋长回复规约` 1 次（414 字符，旧版 1–3 句/约 120 字）；
  - `## 工作规则` 1 次（2312 字符，旧版含 `## 回复风格（浮窗）≤6 行/≤200 字`）；
  - `## 当前聚焦` 228、`## 已确认记忆` 6042 字符；
  - 全事件检索 `DSH助理（参谋长工作区）` = **0**、`Instructions from: AGENTS.md` = **0** → 当时工作区 AGENTS.md 没有进入过参谋长 prompt。
- 修复后：新 chief 会话应只有 **1 段** `## 你是谁`、新的硬规约/工作规则，并出现 DSH 注入的 AGENTS.md 基线（见 §4 验证；旧会话仍保留旧 preset，需要新开会话）。

## 3. 变更文件

- `lib/persona.js`、`bundle-v2/lib/persona.js`：`CHIEF_STYLE_BLOCK` 硬规约；`DEFAULT_OPERATING` 回复风格对齐。
- `persona/OPERATING.md`、`bundle-v2/persona/OPERATING.md`，以及**运行目录** `$DSH_HOME/personal-core/persona/OPERATING.md`（原件备份为同目录 `OPERATING.md.bak-20261229-prompt`）：回复风格对齐硬规约（≤3 句约 120 字 / 语音 1–2 句 / 不原文转发）。
- `cordis.patch.yml`、`bundle-v2/cordis.patch.yml`：移除重复 `{{personal_core_identity}}`；加 `agent-instructions`（`maxBytes: 65536`）；措辞对齐。
- `package.json`、`bundle-v2/package.json`、`README.md`：版本 0.9.36-p7.17。
- `selfcheck/chief-chat-behavior.test.mjs`：硬规约新 markers；新增 `selfcheck/prompt-chain.test.mjs`（硬规约/OPERATING/DEFAULT_OPERATING 对齐、身份单次注入、`agent-instructions` 接线、作用域不扩散）。

## 4. 测试与生效条件

- 2026-12-29 验证结果：
  - `npm.cmd run check` → exit 0
  - `npm.cmd run selfcheck` → **349 tests / 349 pass / 0 fail**（基线 344 + 新增 `prompt-chain.test.mjs` 5 项）
  - `node devtools/verify-parity.mjs` → `filesA/filesB=122 / 122`、`diff: []`、双树版本 `0.9.36-p7.17`、`dsh equal true`、`hooks []`、`baks []`
  - `git diff --check` → exit 0
  - 定向测试曾跑 `prompt-chain` + `chief-chat-behavior` + `chief-context-safety` + `persona` → 37/37。
- **生效条件**：`CHIEF_STYLE_BLOCK`、`DEFAULT_OPERATING` 属 host 代码，需重载 `@local/dsh-personal-core`（plugin_manager set_bundle 或重启 DSH）；`OPERATING.md` 运行文件下次 assembly 即读取。`cordis.patch.yml` 的 preset 定义（身份去重、`agent-instructions`）只影响**新创建的 Agent/会话**；已有参谋长会话需要新开一个会话（或重启 DSH），旧会话不会自动补 AGENTS.md。
- **现场验证范围**：本次完成了修复前 journal 审计、单测、全量 selfcheck 与插件重载；**未在 GUI 中现场新开一个参谋长会话**做端到端请求验证（避免占用用户当前窗口）。因此“新会话中身份只出现一次、`AGENTS.md` 以 user/message 基线注入”目前由配置接线、DSH `dsh-agent-instructions` 文档（`.git` 标记缺失时回落 cwd、默认读 `AGENTS.md`/`CLAUDE.md`）与单测支撑，**新会话 journal 实测待补**。
- **回滚**：还原上述文件（`lib/persona.js`、`bundle-v2/lib/persona.js`、两处 `persona/OPERATING.md` 与运行目录文件可用 `.bak-20261229-prompt` 还原、两处 `cordis.patch.yml`、版本号/README），删除 `selfcheck/prompt-chain.test.mjs`、`docs/52`；运行目录备份仅是恢复用，不需要迁移任何记忆/项目数据。
