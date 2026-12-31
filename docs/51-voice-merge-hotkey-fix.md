# 51 · 语音连续合并失效 + 右 Ctrl 热键冲突修复（P7.16）

日期：2026-12-28
版本：0.9.34-p7.15 → **0.9.35-p7.16**
运行环境：DSH **0.4.0-rc.1**，personal-core 已启动（0.9.34-p7.15 升级修复后）。

## 1. 用户报障与结论

1. 「语音会话模式里自然说话的这种语音，之前让你合并安排合并的功能，现在这个合并功能好像不管用」
2. 「之前微信语音输入法热键，和你现在新的热键逻辑冲突——按住右边的 Ctrl 键，调出微信说话的功能没了」

结论：

- **合并不是没加载、也不是配置被关**：运行中的 helper 是 `D:\Codes\dsh-personal-core\dist\helper\lib\main.js`、voice child 是 `dist\voice\child.js`，profile `voice_chat` 开着且运行视图 `voice_chat.merge_enabled=true / merge_quiet_ms=1000 / merge_max_ms=9000 / merge_max_chars=600`；日志确有 `merge open/append/flush`。真正失效点是 **mode 策略 + maxWait 时机**：
  - `listenMode()` 在 `agentBusy || bodyBusy` 时把收音切到 `interject`（助手一开始思考就切，不等播报）。旧 `onUtterance` 把 interject 一律 `cancelMerge("interject")` + `interject()` 即时插话；所以第一条 command 触发助手后，用户自然接着说的所有话都变成逐段 interrupt，绕开合并。
  - `maxWait` 原先在 VAD 还在说话 / ASR 在途时也强制 flush（`tick` 先判 maxWait）。长段话说到第 9 秒会把前面已到达的短段提前提交成半句，后续 ASR 到达再开新批/被 interject 取消。
- **右 Ctrl 不是被新热键的 accelerator 抢走**：语音对话新热键（`CommandOrControl+Alt+V`，设置可改可留空）只注册自己的 `globalShortcut`，并未绑定右 Ctrl；但 helper 的右 Ctrl 轮询仍是 `const control = focused && ...`，且失焦分支会重置 `controlDown`。新的独立语音对话/折叠态 Alt 使用户不在 helper 聚焦状态时，按住右 Ctrl 根本不发 `orb:voice-hotkey`，所以微信注入不启动。
- DSH 0.4.0-rc.1 升级没有破坏 voice chat/merge：`docs/50` 的引擎/工作区兼容修复已让个人核心插件激活；上述 mode 逻辑是合并功能实现时就有的缺口，升级只是重启后把问题暴露出来。

### 实机日志证据（2026-12-28 10:33–10:38，修复前；`%TEMP%\dsh-orb-voice-debug.log`）

- 10:33:58–10:34:04 无助手忙时，`那个` → `喂` → `处理这个` 被合并：`merge open segments=1 chars=2` → `merge append segments=2 chars=4` → `merge append segments=3 chars=9` → `merge flush reason=quiet` → `command submit chars=9`（证明合成本身可用）。
- 10:34:04.799 提交后 10:34:04.858 assistant 轮次开始，child 立即 `listen command->interject`；随后每条自然话音都是 `host utterance mode=interject`，无 merge，直接 `host interject busy=true`（10:34:13、10:37:48、10:38:14…）。
- 10:37:30.985 `merge open segments=1 chars=2`（“那个”）；用户持续说到 10:37:41；旧逻辑在 10:37:40.095 仍 `merge flush reason=maxWait` 提前提交 “那个”，10:37:43.790 长句到达时只能新开批，10:37:48 又被 interject 取消（`merge cancel reason=interject segments=1 chars=67`）。

## 2. 修复

### 2.1 连续合并（Host + 纯聚合器）

- `lib/voice-turn-merge.js` `VoiceTurnMerger.tick(now,{quiet})`：`quiet:false`（VAD 在说话或 ASR 在途）时 **quiet 与 maxWait 都暂停**；恢复后若已超过 openedAt+maxWait 则 `flush('maxWait')`，否则静默窗满 `flush('quiet')`。不再在用户说话中提交半句；真正静音后仍受 maxWait 上限约束。
- 同文件新增纯函数 `shouldMergeThinkingInterjection({mode,chatActive,mergeEnabled,agentBusy,keyword,explicitInterject,bodyBusy,mergeActive})`：仅当语音对话开启、合开启、助手思考中、非显式打断词、非播报（或已有缓冲）时返回 true。
- `dist/host/index.js` `VoiceController`：
  - `onUtterance` 的 `mode==="interject"` 分支：先处理空段/退下词；普通话音且 `shouldMergeThinkingInterjection` 为 true → `pushMergeUtterance(spoken)`（不再 cancel），后续段 `merge append`，静默满统一 `command` 提交（`onPrompt → preempt`，与旧 command 同一下游）。
  - 若已有缓冲且助手正文已开始播报（`bodyBusy`）：新句仍先并入，然后立即 `flushMergeForExit("interject")` 提交整批并抢占播报，**不丢前文**；无缓冲的播报中插话或显式打断词（`keyword`/`interjectKeyword`/`bargeInAny`）仍即时 `interject()`。
  - `canSubmitMergedBatch()` 去掉 `this.agentBusy !== true` 限制：思考阶段的合并批到期可提交（`options.command` 的 `onPrompt`/`preempt` 会安全取消旧轮再开新轮）。
  - 配置 `voice_chat.merge_*` 默认值与设置页字段保持不变；`merge_enabled=false` 仍走旧逐段路径。

### 2.2 右 Ctrl 微信语音注入与新语音对话热键隔离（Helper main）

- `dist/helper/lib/main.js` `startVoiceHotkeyPolling()`：
  - `VK_RCONTROL` 改为独立全局按住轮询：`control = (state & 0x8000) || (state & 0x0001)`，不受 `win.isFocused()`/`lastViewExpanded` 影响；在 Alt 焦点分支之前处理；不再在失焦分支清掉/伪造 `controlDown`。
  - 右 Alt 的折叠态全局切换、展开态旧手势逻辑保持；`globalShortcut` 的 `voice_chat.hotkey` 仍只注册独立组合键（空则注销），不消费右 Ctrl 事件。
- `ipcMain.handle("orb:voice-http-start")`：在真正启动 WeChat Injector 前 `win.show(); win.focus()`，确保全局右 Ctrl 从未聚焦 helper 启动时，微信听写仍落到 helper composer（原有失焦停录由 renderer `blur` 处理保留）。
- 注：右 Ctrl 仍是原来的「按住 → 合成 Ctrl+Win 调微信语音；松开 → 提交」语义；语音对话仅由独立热键/按钮控制，不再要求 helper 聚焦才能用右 Ctrl。

### 2.3 同步与版本

- 同步：`lib/voice-turn-merge.js`、`dist/host/index.js`、`dist/helper/lib/main.js` → `bundle-v2/` 镜像；`package.json`、`bundle-v2/package.json` → `0.9.35-p7.16`；README 版本行。
- 设置页/配置 schema/默认值未改；profile 未改。

## 3. 测试

- `selfcheck/voice-turn-merge.test.mjs`：
  - 更新 R1/R5：`tick(...,{quiet:false})` 在超过 maxWait 时也返回 null；`quiet:true` 后 `maxWait` 一次 flush；
  - 新增 `shouldMergeThinkingInterjection` 矩阵（思考中 true；显式关键词/false、播报中无缓冲 false、已有缓冲 true、merge 关闭/非对话 false）；
  - 更新 host 接线静态断言：`shouldMergeThinkingInterjection` 调用、思考中 interject 先 `pushMergeUtterance`、`bodyBusy` 且有缓冲立即 flush、`canSubmitMergedBatch` 无 `agentBusy !== true`。
- `selfcheck/voice-send.test.mjs`：新增右 Ctrl 接线回归（全局 `control` 无 `focused &&`、在 Alt 焦点分支之前轮询、`orb:voice-http-start` 在 `callVoiceRoute("start")` 前 `win.show/focus`、语音对话用独立 `globalShortcut.register(next)` 且空热键注销）。
- `selfcheck/chief-chat-behavior.test.mjs`：更新 interject 显式关键词/`bargeInAny` 分支断言。
- 实际结果（2026-12-28）：`npm.cmd run check` exit 0；`npm.cmd run selfcheck` **344/344**；`node devtools/verify-parity.mjs` `filesA/filesB=122, diff:[], pkg versions 0.9.35-p7.16 0.9.35-p7.16 dsh equal true, hooks [], baks []`；`git diff --check` exit 0。

### 3.1 本地 PCM 注入实机闭环（DSH 0.4.0-rc.1，host 重载 + helper 重启后）

方法：`devtools/voice-test-arm.ps1 -Action arm`（仅临时标记 + 重启 voice child）→ `devtools/voice-test-inject.mjs`（SAPI 合成语音，走真实 `onAudio → VAD/KWS → Doubao ASR → host`）→ 查看 `%TEMP%\dsh-orb-voice-debug.log`；结束后 `-Action disarm`。运行 `floating-session.json` 指向参谋长会话 `session-9a7386f5…`（测试语音投给参谋长；非本执行会话）。

**验证 A：思考阶段继续说话不再变成逐段 interject，而是合并**

- 03:01:38.383 `host voice-chat command submit chars=9`（首条「只回答一个字，好。」）→ 03:01:38.384 `host beginTurn` → 03:01:38.388 `child listen command->interject`。
- 03:01:42.476 `host utterance mode=interject ... text=这是第一句补充说明。` → **`host merge open segments=1 chars=10`**。
- 03:01:45.339 `host utterance mode=interject ... text=这是第二句补充说明。` → **`host merge append segments=2 chars=21`**。
- 03:01:46.542 `host merge flush reason=quiet segments=2 chars=21` → 03:01:46.543 `host voice-chat command submit chars=21`（一条合并消息）；期间没有 `host interject busy=true` / `merge cancel reason=interject`。

**验证 B：长句说话中 maxWait 不再提前切段（1.4s 自然停顿两段后接 15.5s 连续长句）**

- 03:02:20.682 `host utterance ... text=那个` → **`host merge open segments=1 chars=2`**（后面 VAD/ASR 仍在路上）。
- 03:02:21.236 `child vad open=true mode=command` → 03:02:36.899 `vad open=false`（连续说话 15.663s，跨过 openedAt+9s=03:02:29.683）；期间**没有** `merge flush maxWait`。
- 03:02:40.057 长句 ASR final → 03:02:40.060 `host merge append segments=2 chars=71` → 同一毫秒 `host merge flush reason=maxWait segments=2 chars=71` → `host voice-chat command submit chars=71`（一次提交两段完整内容；总等待约 19.4s，但用户在说话中未被切半句）。

**清理**：注入结束发「退下吧。」→ 03:05:25.026 `host dismiss busy=false`、`child listen command->wake`（语音对话已退出）；`voice-test-arm.ps1 -Action disarm` 最终 `markerPresent:false, endpoint:null`。期间多次重启 child 触发 host `restarts=3` 后 disarm 未能自行拉起 child；由 `plugin_manager set_bundle @local/dsh-personal-core false→true` 重载恢复（03:06:22 helper/child 新 PID，无测试标记/端口，voice child 正常在 wake 状态）。当前运行态已加载新 host/helper。

### 3.2 未做/限制

- 右 Ctrl 修复由静态契约测试覆盖，**未用真实键盘全局按下右 Ctrl 做端到端**（会实际弹出微信语音并可能录音；需要用户在重启后亲手按住右 Ctrl 验一下）。代码路径：helper 全局 `GetAsyncKeyState(VK_RCONTROL)` → `orb:voice-hotkey control` → shell `voiceGesture` → `startVoice/focusComposer` → `orb:voice-http-start`（新 `win.show/focus`）→ VoiceInjector。若仍不行，请先确认当前 helper 进程已用新 main.js 重启。
- 合并实机闭环使用 SAPI 合成 + 调试 PCM 注入（真实 VAD/ASR/host），不是真人麦克风；真实环境噪声/微信同时占用音频设备等未覆盖。

## 4. 生效条件与回滚

- **生效条件**：`dist/host/index.js`、`lib/voice-turn-merge.js` 由 host 插件加载；`dist/helper/lib/main.js` 是 Electron helper 主进程，**必须重启 DSH（或像本次一样 `plugin_manager set_bundle` 使 orb-host 重载并把 helper 带起重启）才加载新代码**；只刷新 Web 页面/只重载设置页无效。voice chat 配置不变，无需用户改设置。
- **回滚**：还原以下文件到本轮前版本：`lib/voice-turn-merge.js`、`bundle-v2/lib/voice-turn-merge.js`、`dist/host/index.js`、`bundle-v2/dist/host/index.js`、`dist/helper/lib/main.js`、`bundle-v2/dist/helper/lib/main.js`、`package.json`、`bundle-v2/package.json`、`README.md`；并还原 `selfcheck/voice-turn-merge.test.mjs`、`selfcheck/voice-send.test.mjs`、`selfcheck/chief-chat-behavior.test.mjs`、`docs/51`、`docs/39` 追加节。无需数据迁移；回滚后旧右 Ctrl 行为（要 helper 聚焦）与旧合并/截断行为恢复，插件仍可在 DSH 0.4.0-rc.1 启动（引擎声明未动）。
