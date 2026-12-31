# 46 · 记忆习惯升级 P0：同工作区线程实时共享 + 待确认候选提示

> 日期：2026-12-27 · 需求：用户「记住关键事情，快速扩散」· 参谋长派活（以最终更正口径为准）
>
> **范围更正记录**：曾讨论过的「扩大到 chief preset/所有会话」「新增 `memory_inject_scope` 开关」「按会话 cwd 匹配项目注入」均已撤回。最终确认：**参谋长的记忆只在参谋长工作区 `D:\DSH助理` 的多个思考线程（该工作区的参谋长会话）之间共享，不扩散到其它工作区会话**；注入范围保持现状 `isAssistantSession`（cwd === assistant_workspace，或旧 `identity_scope='all'` 开关），不新增任何记忆配置项。

## 1. 改动（仅两条）

### 1.1 P0-1 同工作区各思考线程实时共享（MemoryStore revision + 缓存失效）
- `lib/memory.js`：
  - `MemoryStore` 新增只读单调 `revision`（实例内从 0 开始）；成功写入/修改才 +1：
    - `remember` 新条目（`append` 落盘成功）+1；
    - 候选 `remember` 后再次以同文 `confirm=true` 记录：原地升级该候选为 `verified`（`writeAll` 落盘）+1；这是原来提示「确认后 confirm=true 重新记录」的真实生效路径；
    - `touch`（最近使用改了）、`writeAll`（全量重写/删改）、`compact` 实际搬走条目（内部 `writeAll`）均 +1；
    - 重复且无变化的 remember、校验失败/落盘失败、`touch` 未命中、`compact` skipped **不**增加 revision。
  - 新增只读 `pendingCandidates({ limit = 5 })`：取 `status==='candidate'`，按 `updated_at/created_at` 降序、同时间按插入顺序较新优先，返回副本、上限 5（可调 1–20），不修改状态。
- `lib/persona.js` `buildMemoryBlock`：
  - 注入范围与旧行为完全一致：先 `isAssistantSession(context, config, workingDirectory)` 判定；非参谋长工作区返回 `''`。
  - `variableCache` 仍按 `sessionId` 存，但缓存值改为 `{ revision, projectId, projectLabel, maxChars, block }`；每次 prompt 构建（宿主每轮组装）读取 `memoryStore.revision` 与当前 active project 等比对，**revision 或项目/标签/上限变了就重建**；未变则缓存命中不重复 `boot()`。
  - 因为同一插件进程内所有参谋长工作区线程共用同一个 `MemoryStore` 实例，任一 store 实例的写入在内存中把 revision 推进；各线程下一次构建各比对自己的缓存版本，于是**同一线程下一条消息 / 其它思考线程下一轮**都能立即看到新 verified 记忆，无需新开会话。
  - 块内容仍严格 `memoryStore.boot(activeProjectId, maxChars)`：只含 `verified` 且（scope=user 或 project_id=当前 active project）；candidate 永不进入开场块；标题保持旧格式 `## 已确认记忆（用户级 + <当前项目>）` / `## 已确认记忆（用户级）`。
- `lib/tools/memory.js`：未改参数/工具面（仍仅 chief 可写），候选确认沿既有 `confirm=true` 语义即可；`assistant_remember` 的提示仍指向 confirm 重记路径。

### 1.2 P0-3 候选不失踪（assistant_brief 顶部待确认提示）
- `lib/tools/brief.js`：
  - 顶部标题行 `（assistant_brief · 时间）` 下新增一行：
    - 0 条：`待确认记忆：0 条`
    - N>0：`待确认记忆：N 条（最近 K 条：id「摘要」；id「摘要」…）`
  - 最近候选最多列 5 条（`pendingCandidates` 按最近更新降序）；摘要压成单行、超过 36 字符加 `…`，保留完整 id；只读展示，**不自动 confirm**、不改 revision。
  - 仅参谋长工作区会话显示：工具执行如有 `exec.agent`，用 `isAssistantSession({agent}, config, workingDirectory)` 判定；非参谋长会话（含其它工作区的 chief 调用）不输出该行；无上下文的直接工具调用/旧测试保持出提示（向后兼容）。`index.js` 将 `workingDirectory` 投影传入工具 deps 供判定。
  - 旧/残缺 memory 对象无 `pendingCandidates/all` 时仅给「待确认记忆：N 条」，不抛错。
- 记忆统计行「记忆：共…候选 N」保持原有，brief 其它区块不变。

## 2. 测试

新增 `selfcheck/memory-injection-v2.test.mjs`（5 项）：
1. `MemoryStore.revision`：新 remember、confirm 同文升级 candidate→verified、新增 verified、`touch`、`writeAll`、`compact` 各自 +1；无变化重复/skipped/漏命中不增；confirm 升级落盘可重载；
2. `buildMemoryBlock`：候选不进块；同文 confirm 后同会话与另一线程（不同 sessionId 缓存）均在下一次构建看到；同 revision 缓存命中不重复 boot；新增 verified 后两线程各自重建；candidate 仍不进；切换 active project（revision 不变）也会重建标题与项目记忆；无 active 只用户级；
3. 注入范围保持旧行为：其它工作区 chief 会话不注入；`identity_scope='all'` 旧开关仍有效；
4. `assistant_remember`：候选同文 `confirm=true` 升级 verified，随后同工作区新线程开场块可见；
5. `assistant_brief`：顶部 `待确认记忆：N 条`、最近候选 id/摘要、长摘要截断、不自动确认；参谋长工作区投影/header 显示、非参谋长隐藏；旧 fake memory 降级不抛。

验证命令（本次自检）：
- `npm.cmd run check` → exit 0
- `npm.cmd run selfcheck` → **330/330**（原 325 + 新增 5）
- `node devtools/verify-parity.mjs` → `filesA/filesB=122`、`diff: []`、pkg version `0.9.33-p7.14` 双树一致、hooks/baks 空
- `git diff --check` → exit 0

## 3. 回滚与限制

- **回滚**：撤回 `lib/memory.js` 的 `_revision/revision/pendingCandidates` 及 confirm 升级、`lib/persona.js` 的缓存结构还原为字符串缓存、`lib/tools/brief.js` 的顶部候选行与 `index.js` 的 `workingDirectory` deps 传递，并同步 `bundle-v2/` 对应文件；`memory.jsonl` 行格式/字段未变（confirm 只改已有条目 status/updated_at 后重写），无需数据迁移。旧版本读取该文件不受影响。
- **配置**：本次**没有**新增配置项/profile 改动；无需把任何 profile 配置改成 all（该方案已撤回）。
- **已知边界**：`revision` 为进程内实例计数，不落盘；插件/宿主重启时缓存本身重新创建，不会使用旧缓存。若外部程序直接改 `memory.jsonl` 文件而不经 `MemoryStore`，当前实例不会自动感知 revision（仍以 store 内存为准；重启后加载）。
- **未做**：跨工作区会话注入、按 cwd 匹配项目、`memory_inject_scope` 配置、记忆工具权限下放均未实现（按最终口径撤回/保持原状）。插件需重载 DSH 后生效；本次为纯单测/静态自检，未在运行中 DSH 做界面/会话实测。
