# 48 · chief 上下文安全网 + 水位纪律（2026-12-27 ctx-100 事故落地）

> 事故背景：2026-12-27 参谋长会话 `8e7a4b14` 上下文爬到 100.08% 后 provider 报
> `CONTEXT_WINDOW_EXCEEDED` 报废；取证（`D:\DSH助理\reports\2026-12-27-ctx100-forensics.md` §4.2）
> 证明 `chief` 预设的 plugins 从未挂任何压缩模块，无兜底。本任务补上 DSH 内建压缩安全网，
> 并把分级水位策略（`2026-12-27-ctx-policy-design.md` §2–§3）浓缩进 persona 工作规则。

## 1. 改了什么

| 文件 | 改动 |
|---|---|
| `cordis.patch.yml`（+ bundle-v2 镜像） | `preset-chief.plugins` 末尾新增 `compaction` group（`cordis:group` + `isolate:{compaction,toolResultPruner}`），参照官方 `standard.patch.yml:69-83`：`compaction-basic`（**thresholdRatio: 0.7、headroomTokens: 65536**）、`command-compact`、`tool-result-pruner`（**thresholdChars 8192 / headChars 4096 / tailChars 1024**，同官方默认） |
| `persona/OPERATING.md`（+ bundle-v2 镜像） | 新增「## 上下文水位纪律」节（7 行）：开工/复会先 `session_handoff status` 看水位；35% 起大输出落盘只留「路径+≤3 行结论」、read/grep 带参；50% 按任务状态分流；65% 强制 handoff；≥80% 视为策略失败；>2 次 read/grep 或 shell/测试/GUI 一律派子会话。另把主树已有、bundle-v2 缺失的「找项目会话最小查询链」两条同步进镜像（修既有漂移） |
| `lib/persona.js`（+ bundle-v2 镜像） | `DEFAULT_OPERATING`（缺 live 文件时的回落默认）加同款水位纪律节；`DEFAULT_OPERATING` 改为 `export`（供测试断言） |
| `selfcheck/chief-context-safety.test.mjs` | 新增 5 条测试：chief preset 含 compaction 三模块与关键阈值；主树与 bundle-v2 的 yml/persona/persona.js 字节一致；OPERATING 水位节 ≤12 行且内容断言；DEFAULT_OPERATING 含水位纪律；两树 DEFAULT_OPERATING 同步 |
| `docs/48-chief-context-safety-net.md` | 本文档 |

## 2. 配置解析依据（为什么改这里会生效、不会被覆盖）

1. **运行中 profile 加载的就是本仓库**：`C:\Users\sir_c\.dsh\profiles\desktop\node_modules\@local\dsh-personal-core` 实测为 symlink，`fs.realpathSync` → `D:\Codes\dsh-personal-core`（profile/package.json 里声明的 `link:D:/Codes/DSH小插件/plugin-personal-core` 是陈旧记录，该目录现仅剩空 node_modules，非加载源）。改主树 `cordis.patch.yml` 即改 profile 的 bundle patch。
2. **profile patch 不覆盖 preset-chief**：`profiles/desktop/cordis.patch.yml` 全文 grep 无 `preset-chief` 行（唯一 personal-core 行在 1159-1179，只覆盖 config：`assistant_workspace`/`memory_boot_chars` 等，不碰 plugins）。按官方注释（standard.patch.yml 头部），只有 Web 编辑器保存的同 id 行才按 id 覆盖 `config.plugins`；现在没有 → 仓库声明即最终生效值。
3. **billion-context 关不掉它**：billion-context 不在 `dsh.profile.bundles`（package.json:6-37）；profile patch 里 `bili-native`/`bili-compaction-gate` 均 `disabled: true`（1464-1469）。即使将来重新启用：其 `dsh.bundle.patch.yml:26-39` 的 `auto:false` 目标是 **host-plane** compaction-basic 行（文件自注释：「the running instance lives inside the agent presets, whose nested rows no patch layer can address by id」）；gate 只注入 `preset-standard/ptc/minimal/cordis`，不含 chief。preset 内嵌行 patch 层无法按 id 寻址 → chief 的 compaction group 不受影响。
4. **最终生效阈值**：`floor(min(W×0.7, W−O−65,536))`，O=路由请求头 maxTokens。参谋长当前路由 `opencode/deepseek-v4.1-flash`（W=1,000,000、O=384,000）→ 触发点 **550,464 tokens（55.05%）**；小输出预留路由 → 700,000（70%）。事故时 T20S1=727,421 已越线，宿主会在 step 边界触发自动压缩；`CONTEXT_WINDOW_EXCEEDED` 另有 `maxOverflowRetries:1` 的溢出恢复（dsh-compaction-basic README「调整压缩开始的时机」节，`floor(min(W×ratio, W−O−B))` 公式与默认值核对无误）。pruner 会把 >8192 字符的 tool result 裁成 head4096+tail1024（事故中 33,562 字符的 read 将从 ~16.6k tokens 降到 ~5k 字符）。

## 3. 测试结果（本机实测）

- `npm.cmd run check`：exit 0（全部 node --check 语法通过）。
- `npm.cmd run selfcheck`：**339/339 pass**（含新增 5 条 chief-context-safety 测试）。
- `node devtools/verify-parity.mjs`：dist 122=122 文件、onlyA/onlyB/diff 全空、pkg versions `0.9.33-p7.14.1` 一致、hooks/baks 空。
- `git diff --check`：clean。未 git commit（仓库另有大量他人未提交改动，保持原样）。

## 4. 生效条件（需重启）

- **cordis.patch.yml 属 bundle patch，宿主启动时装配 → 必须重启 DSH** 才会把 compaction group 挂进 chief preset。重启后可用一条平凡长会话验证 journal 出现 `compaction/*` 事件（或大 read 被 pruner 裁剪）。
- persona 侧：`buildOperatingBlock` 每轮 prompt 构建时直接读盘 `$DSH_HOME/personal-core/persona/OPERATING.md`（无缓存），**live 文件**改动下一轮即生效；但本任务按约束只动仓库。live 文件已存在（M0 版），优先于 `DEFAULT_OPERATING`，所以**水位纪律要对现有参谋长生效，还需一步手动同步**：把 `D:\Codes\dsh-personal-core\persona\OPERATING.md` 覆盖/追加到 `C:\Users\sir_c\.dsh\personal-core\persona\OPERATING.md`（仓库版是 live 的超集：live 缺「找项目会话最小查询链」两条与水位节）。此步留给用户或后续任务执行。

## 5. 回滚步骤

1. `cordis.patch.yml` / `bundle-v2/cordis.patch.yml`：删掉 `preset-chief.plugins` 里整段 `- id: compaction`（含上方 8 行注释）到 `tailChars: 1024` 的块。
2. `persona/OPERATING.md` / `bundle-v2/persona/OPERATING.md`：删「## 上下文水位纪律」节（7 行）；bundle-v2 若要完全还原还需删「找项目会话最小查询链」两条（但那是修镜像漂移，建议保留）。
3. `lib/persona.js` / `bundle-v2/lib/persona.js`：删 DEFAULT_OPERATING 的水位节 6 行；`export const DEFAULT_OPERATING` 可退回 `const`（测试将失效，同步删 `selfcheck/chief-context-safety.test.mjs`）。
4. 删 `selfcheck/chief-context-safety.test.mjs` 与本文件；重启 DSH。
5. ⚠ 不要整文件 `git checkout --`：`lib/persona.js`、`persona/OPERATING.md` 等混有其他任务的未提交改动（git status 有 35 个改动文件），整文件回滚会连带回滚它们。

## 6. 风险与未决点

- **未决（需人工）**：live persona 同步（§4）未做，现有参谋长会话的 OPERATING 注入仍是 M0 版；重启 DSH 前 compaction 也不生效。
- 重新启用 billion-context 会叠一层压缩代理（其 compress 工具与宿主 compaction 并存）；卸载/停用它按取证报告建议当高危变更处理。
- 若 chief 未来路由到 ≤65,536 窗口的小模型，需按 dsh-compaction-basic README 用 `modelPolicies[].headroomTokens` 调小余量，否则该路由 compaction 配置报错（仅告警不阻断启动）。
- apply_patch 工具在本仓库多次解析失败（方言问题），本次用逐文件 edit 完成；改动前后主树与 bundle-v2 镜像 hash 一致性由新增测试守护。
