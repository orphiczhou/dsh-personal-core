# 39 · 豆包语音对话 A 方案落地记录（余额/套餐核验 + 真实协议探针 + 代码）

> 日期：2026-12-26（北京时间）· 状态：代码已落地并通过静态/单测/真实协议探针；**真机设置页填 Key 与麦克风端到端仍待用户填写后验证（UNVERIFIED）**
> 方案：用户已拍板「先走 A」= 豆包流式 ASR 2.0 负责听 + DSH 参谋长回答 + 豆包 TTS 2.0 负责播报；独立面板按钮 + 可配置热键；密钥在设置页由用户填写。
> 相关：[37-voice-chat-task-brief.md](37-voice-chat-task-brief.md)、[38-voice-realtime-assessment.md](38-voice-realtime-assessment.md)、[36-voice-doubao-research.md](36-voice-doubao-research.md)。

## 1. 余额 / 套餐核验（真实 API，2026-12-26 18:30–18:48 北京时间）

使用密钥文件 `D:\桌面\AI专栏\字节火山.txt` 中的 AccessKeyId / SecretAccessKey 调火山费用中心 OpenAPI（凭据仅进程内存读取，不写入仓库、不输出、不写日志）：

| 检查 | 真实返回（脱敏） | 结论 |
|---|---|---|
| `billing:QueryBalanceAcct`（Version 2022-01-01） | `AvailableBalance: "20"`, `CashBalance: "20"`, `ArrearsBalance: "0"`, `CreditLimit: "0"`, `FreezeAmount: "0"`, `Currency: "CNY"` | **可用余额 20 元现金，无欠费、无冻结**；与用户说充值 20 元吻合 |
| `billing:ListResourcePackages`（`ResourceType: "Package"`, MaxResults 字符串 `"20"`，翻页） | 每页 `List: []`，`NextToken: "0"` 无有效资源包 | **当前账户未查到已购买/生效的资源包**。不像是买错了语音套餐，更像只充值余额、未购买资源包；不擅自花钱购买 |
| 真实调用豆包语音（旧版控制台凭据） | ASR 2.0 与 TTS 2.0 均成功（见 §2）；调用前后余额仍 20 | 至少当前旧版控制台应用可用；是否走免费试用/后付费及扣费延迟需以控制台账单为准；**20 元余额足以先按量试用，不要急着买套餐** |

> 没有发生购买/扣款操作，也没有修改火山控制台配置。若之后要买包，先区分：ASR 2.0 小时包/并发包 vs TTS 字符计费/音色/并发；当前未查到资源包，充值余额在费用中心。

## 2. 真实协议探针（用密钥文件，不在文档/日志露出密钥）

### 2.1 认证结论

- 密钥文件包含的是**旧版控制台**的语音应用凭据（流式语音识别 API ID/Access Token；语音合成 APP ID/Access Token），另有一个个人令牌/Ark Key，但**没有新版豆包语音控制台 `X-Api-Key`**。
- 用个人令牌、旧版 token/secret 尝试新版 `X-Api-Key` 调 TTS 均返回 HTTP 401 `{"code":45000010,"message":"Invalid X-Api-Key"}`。
- 按官方《旧版控制台鉴权参考示例》改用旧版 headers 后**真实成功**：
  - TTS 2.0：`X-Api-App-Id`（语音合成 APP ID）+ `X-Api-Access-Key`（语音合成 Access Token）+ `X-Api-Resource-Id: seed-tts-2.0`
  - ASR 2.0：`X-Api-App-Key`（流式语音识别 API ID）+ `X-Api-Access-Key`（流式语音识别 Access Token）+ `X-Api-Resource-Id: volc.seedasr.sauc.duration`
- 因此设置页必须支持两种认证并可切换：**旧版（APP ID + Access Token）**、新版（API Key）。本次调试密钥文件请选 **旧版控制台**。旧版两个应用（ASR/TTS）的 APP ID 与 Access Token 可能不同，设置页分别填写；不要把 Access Token 当新版 API Key。

### 2.2 豆包 TTS 2.0（真实成功）

- 请求：`POST https://openspeech.bytedance.com/api/v3/tts/unidirectional`，headers 旧版认证 + `X-Api-Resource-Id: seed-tts-2.0`，`X-Api-Request-Id` UUID，`X-Control-Require-Usage-Tokens-Return: *`；body `speaker: zh_female_vv_uranus_bigtts`, `audio_params: {format:"pcm", sample_rate:24000}`, text 测试句。
- 结果：HTTP 200 `text/plain`，JSONL 流；多个 `code:0,message:""` 音频块（Base64 PCM 16-bit 24 kHz mono），末尾 `code:20000000,message:"OK",usage:{text_words:20}`。测试句“你好，这是豆包语音测试。今天天气怎么样？”产出 182,188 字节 PCM ≈ 3.80 秒（24 kHz×16 bit）。首个短句探针约 1.1 s 得到完整响应。
- 实际 `dist/voice/child.js` 的 `doubao` 后端再次实测（临时脚本、`ttsVolume:0` 不噪声）：真实子进程收到 `playback start`（约 1.35 s，含探针 0.4 s 延迟）→ `playback end`（约 4.06 s），成功流式播放。
- 真实账号/Key 的 TTS 2.0 可用；**没有实测 TTS 3.0 / 其他音色**，界面仅开放 2.0 资源与音色 ID 输入。

### 2.3 豆包流式 ASR 2.0（真实成功）

- 请求：`wss://openspeech.bytedance.com/api/v3/sauc/bigmodel_async`，旧版 ASR headers + `X-Api-Resource-Id: volc.seedasr.sauc.duration`，二进制 gzip 协议：full client request（`format:"pcm","codec":"raw",rate:16000,bits:16,channel:1`，`model_name:"bigmodel"`, `enable_itn/punc`, `show_utterances`）+ 200 ms 音频帧 + 负序号末包。
- 测试音频：把上面 TTS 的 24 kHz PCM 重采样为 16 kHz 单声道（3.795 s）。
- 结果（200 ms 实际节奏发送）：逐字增量返回；最后帧 `last` 的最终文本 **“你好，这是豆包语音测试，今天天气怎么样？”**，连接 199 ms 开，最终约 4.3 s。改为发送中每 20 ms 发 200 ms 帧（VAD 已拿到整段后追进度）仍成功，最终约 1.64 s，文本一致；无错误。
- 新 worker `dist/voice/doubao-decode-worker.mjs` 用真实样本+真实凭据单跑：**1.49 s 返回同一最终文本**（`WORKER_RESULT {"id":1,"text":"你好，这是豆包语音测试，今天天气怎么样？"}`）。
- 采用的资源 ID：小时版 `volc.seedasr.sauc.duration`；并发版 `volc.seedasr.sauc.concurrent` 未真实测试，但保留可选。ASR 1.0 未作为目标。

## 3. 本次代码落地（A 方案）

### 3.1 配置与密钥

- `lib/config-schema.js` 新增 `voice_chat` volatile 对象：`enabled`（默认 false）、`auth_mode`（`legacy`/`api_key`）、`asr_app_id`、`tts_app_id`、`asr_resource_id`、`tts_enabled`、`tts_resource_id`、`tts_voice`、`hotkey`（默认 `CommandOrControl+Alt+V`）。**不含任何 API Key/Access Token 字段**。
- 新 `lib/voice-chat-config.js`：非秘密规范化、运行视图 `$DSH_HOME/personal-core/voice-chat-runtime.json` 写入/读取；只包含开关、资源、App ID、热键等，密钥永不进此文件。
- `index.js` 启动及收到 `settings/document-updated`（`personal-core`）时刷新该运行视图。
- 新增凭据引用名：`DOUBAO_SPEECH_API_KEY`（新版 API Key）、`DOUBAO_SPEECH_ASR_ACCESS_KEY`（旧版 ASR Access Token）、`DOUBAO_SPEECH_TTS_ACCESS_KEY`（旧版 TTS Access Token）。真实值通过设置页「保存密钥」写 `ctx.remote.credentials.set(ref, value)`（只写）；宿主 `ctx.credentials.resolve/get` 解析到 host 内存后经私有 stdin 给语音子进程。
- `client.js` 的设置页新增「语音对话（豆包听/说 · 参谋长回答）」区：启用、播报开关、认证方式、热键、ASR 资源、音色、旧版 ASR/TTS App ID、密码框密钥（保存/清除、只显示已配置/未配置，不回显）。`exports.inject` 加入 `remote.credentials`。

### 3.2 听 / 说 / 独立触发

- `dist/voice/doubao-decode-worker.mjs`（新增）：worker 内用全局 WebSocket 连豆包 ASR 2.0；将 VAD 整段 Float32→s16le→200 ms 帧，首包握手后 20 ms/帧上传并在末包负序号收终；解析二进制帧/gzip/最终文本；错误脱敏。旧 `decode-worker.mjs`（本地 SenseVoice）保留。
- `dist/voice/child.js`：`configure` 按 `asrBackend`/认证变化重建识别 worker；`ensureAsr` 支持云端就绪（不再要求本地 SenseVoice 模型，但仍需 Silero VAD 文件）；新增 `speakWithDoubao`（TTS HTTP JSONL 流→PCM24k→原播放器）与 `cancelDoubao`；`stopSpeak` 同时取消。
- `dist/host/index.js`：`ttsReady` 支持豆包；`OrbRuntime` 合并运行视图 + 异步解析 credentials 后 `voice.applySettings()`；启用且凭据齐全时以 `asrBackend/ttsBackend:"doubao"`、`wakeEnabled:false`、`commandEnabled:true` 启用原语音状态机（默认关键词「大肥鱼」、退下短语「退下吧/退下」）；监听 `settings/document-updated` 刷新。原微信注入状态机/热键完全没有改。
- `dist/helper/`：`floating.html` 新增独立 `#voice-chat-button`；`shell.js` 独立开关（开始=展开并 pin，让 host 进入原 pinned+idle 的 command 连续听；再点/退出=unpin）；`preload.cjs` 增加 `orb:voice-chat-toggle` 转发；`lib/main.js` 每 1 s 读取非秘密运行视图，按 `voice_chat.hotkey` 注册/注销 Electron 全局热键，触发 `orb:voice-chat-toggle`；`floating.css` 样式。右 Ctrl / 右 Alt / 麦克风按钮仍走微信注入。
- 所有 `lib/`/`dist/`/`client.js` 改动已同步到 `bundle-v2/`。

## 4. 验证结果（本轮实际执行）

| 验证 | 结果 |
|---|---|
| `npm.cmd run check` | exit 0 |
| 新 `selfcheck/voice-chat.test.mjs` | 4/4 通过：配置规范化/替换；运行视图不含凭据；凭据格式；客户端表单包含 voice_chat、可保存、非法热键拒绝 |
| `npm.cmd run selfcheck` | **276/276 通过**（原 272 + 新 4） |
| `node --check` 修改/新增 JS（child、host、helper main/preload/shell、client、worker） | exit 0 |
| `node devtools/verify-parity.mjs` | `diff: []`、122/122、版本一致、hooks/baks 空（先前已有 CSS/其他 stale 已被本次镜像同步消除） |
| 真实火山费用 API / TTS HTTP / ASR WS / 实际 worker / 实际 child TTS | 均成功（§1–§2） |
| 设置页 UI 渲染/密钥保存/DOM 交互 | **UNVERIFIED**（未在运行中 DSH 桌面做点击验收；代码静态通过，单测只覆盖 `__pc` 纯函数） |
| 真机麦克风→VAD→豆包 ASR→helper→参谋长→豆包 TTS 整链 | **UNVERIFIED**（未把密钥写入 profile；需要用户在设置页填密钥/重载插件后实测） |
| 真实扬声器回声/无 AEC 门控/提问卡/插话/退下 | **UNVERIFIED**（逻辑沿用上游，新增后端未做真实声学环境验收） |

## 5. 用户接下来要做的（一次设置）

1. 让 DSH 重载本插件（设置页/DSH 重启；仅重开设置页可能未加载新代码）。
2. 打开「设置 → 参谋长 → 语音对话（豆包听/说 · 参谋长回答）」。
3. 认证方式保持 **旧版控制台 · APP ID + Access Token**。
   - ASR API ID / APP ID：密钥文件「流式语音识别大模型」段的 API ID。
   - TTS APP ID：密钥文件「语音合成，服务接口认证信息」段的 APP ID。
   - 密钥区分别贴入 **ASR Access Token** 与 **TTS Access Token**，点「保存密钥」；页面只显示「已配置」。
   - 资源保持 `volc.seedasr.sauc.duration`、音色 `zh_female_vv_uranus_bigtts`，启用开关打开，点底部「保存」；热键默认 `CommandOrControl+Alt+V`（可改/可空）。
4. 回到浮球面板，点新增的「语音对话」按钮或用热键；开始说话。停止再点按钮/热键。现有微信语音按钮保持原行为。

> 安全：不要把 Access Token/API Key 贴到聊天、文档或提交到仓库；填在设置页密码框即可。余额 20 元目前可用；不建议现在猜着买套餐，先以控制台账单/用量确认。

## 6. 2026-12-26 19:26–19:32 后续：用户配置新版 Key 的实测

- 检查 `voice-chat-runtime.json` 发现当时仍为 `enabled:false, auth_mode:"legacy"`（只有密钥写入，配置开关/认证方式未保存）。19:29 通过运行中的 DSH 设置页（CUA）把认证改为 `api_key`、启用语音对话并点「保存」，运行视图已更新为 `enabled:true, auth_mode:"api_key"`；设置页密钥区显示「API Key（新版控制台）：已配置」。
- **重要：当前配置的密钥被豆包语音服务端拒绝**。按宿主凭据实现解析 `DOUBAO_SPEECH_API_KEY`（不输出明文；仅在临时探针内存中使用）后实测：
  - 形态：36 字符 UUID（小写字母/数字/4 个连字符）。
  - TTS：HTTP 401 `text/plain? application/json`，`{"header":{"code":45000010,"message":"Invalid X-Api-Key"}}`，无音频。
  - ASR：握手 HTTP 401，`{"error":"Invalid X-Api-Key"}`（`X-Tt-Logid` 已留，未在文档写入密钥）。
  - 结论：不是资源/播放问题，也不是鉴权模式选错；**填进 `DOUBAO_SPEECH_API_KEY` 的值不是有效的豆包语音新版 API Key**。可能是 API Key 的 ID/其他产品密钥/复制不全，需要用户在豆包语音新版控制台 → API Key 管理重新复制完整可用 API Key，替换后点「保存密钥」，再点页面底部「保存」触发宿主刷新（或重载 DSH）。
- 同时补上 `OrbRuntime` 对 `credentials/reference-updated` 的监听：后续版本保存密钥即可自动刷新凭据缓存与语音配置（对当前已启动宿主，最稳妥仍是保存密钥后再点一次「保存」或重载 DSH）。
- 当前 **真机麦克风→参谋长→TTS 整链仍未验证**：被上述 401 阻塞；旧版控制台密钥路径此前已真实验证可用（§2），但用户新版 Key 尚需替换为有效值。

## 7. 2026-12-26 20:54 用户换好有效新版 Key 后复测

- 同样经宿主凭据实现解析 `DOUBAO_SPEECH_API_KEY`（不打印值）：仍为 36 位 UUID，但已可用。
- **真实 API 复测通过**：
  - 豆包 TTS 2.0：HTTP 200 `text/plain`，`code:0` 音频块 + `code:20000000/message:"OK"`；本次测试短句产出 56,586 字节 24 kHz PCM。
  - 豆包 ASR 2.0（deployment worker、新版 API Key 模式）：WebSocket 握手成功；同一测试音频最终文本 **“你好，这是豆包语音测试，今天天气怎么样？”**，耗时约 1.6 s。
- 运行中旧宿主仍缓存上一把无效 Key；20:55:57 通过设置页再次点「保存」，`voice-chat-runtime.json` 的 `updatedAt` 更新，触发 `refreshVoiceChat()` 重新解析当前有效 Key。
- 修复一个热替换缺陷：`dist/voice/child.js` 的 `workerKey` 之前只记录 Key 是否存在，换 Key 若认证方式/资源未变不会重建 ASR worker；现改为记录 Key 的 SHA-256 短指纹（不写日志/不落盘），Key 变化时重建 worker。已镜像 `bundle-v2`，`verify-parity` 仍 `diff: []`。宿主随后重启 helper/voice 子进程（20:56 的新进程）加载修正。
- **尚未做**：真实点击浮球面板「语音对话」按钮/按热键后的麦克风→VAD→ASR→参谋长→TTS 整链、回声/插话/退下。CUA 对 Electron helper 的访问确认超时被拒绝，未重试；需用户点按钮说话验证或直接用语音回复结果。

## 8. 2026-12-26 21:00–21:06 用户点语音对话按钮「说话没有反应」定位

- 新 Key 本身有效（§7 已实测）；问题出在**运行中的 DSH 桌面 host 仍是旧内存模块**：
  - DSH 主进程 24272 于 19:23:42 启动，而 `dist/host/index.js` 的语音合并逻辑最后修改时间为 19:33:24；helper（20:56:00）与 voice child（20:56:38 / 20:56:31 文件改动）是新的，**但 host 插件没有重载**。
  - 打开临时 opt-in 调试标记（`%TEMP%/dsh-orb-voice-debug.on`）后重放设置保存，日志明确显示 host/child 仍使用旧路径：`host apply-settings live=true tts=false enabled=false` / `child configure backend=qwen key=yes voice=Cherry ... tts=false`——即运行 host 仍读旧的 `orb-voice.json`、没有合并 `voice_chat`；所以按钮虽点了，host 不进入豆包语音模式、也不开麦。
- 另发现并修复时序竞态：`settings/document-updated` 监听中 host 同步读取与 root 写入 runtime mirror 的顺序不保证；现在 host 延后 60 ms 读取，确保看到刚保存的 enabled/auth。并在事件路径中增加 `credentials/reference-updated` 自动刷新（前次已加）。
- 为强制 host 刷新临时把热键改为 `CommandOrControl+Alt+Shift+V`、再恢复为默认 `CommandOrControl+Alt+V`；配置最终为 `enabled:true, auth_mode:api_key, tts_enabled:true, hotkey:CommandOrControl+Alt+V`，runtime 已确认。旧 host 内存不重载仍不会读到，所以**必须重载插件或重启 DSH**（仅保存设置不够；本次未由 agent 重启整个 DSH，避免中断当前会话）。
- 下一步：用户重启 DeepSeek Harness（或插件管理器重载 personal-core）后，再点「语音对话」/按 Ctrl+Alt+V 试说；`%TEMP%/dsh-orb-voice-debug.log` 将用于继续排障，验证后会清理临时调试文件。

## 9. 2026-12-26 21:38 用户重启后仍无反应：host 未注入 credentials 服务

- 新 DSH 主进程 9164（21:38:39）已加载新的 host 文件；但 21:38:57 调试仍为 `host apply-settings live=true tts=false enabled=false` / `child configure backend=qwen key=yes voice=Cherry ... tts=false`。
- 原因：orb-host 的 Cordis `inject` 清单原本没有 `credentials`；在未声明注入时 `this.ctx.credentials ?? this.ctx.get("credentials")` 在宿主插件隔离上下文取不到凭据服务，`refreshVoiceChat` 得到空 creds，`voiceSettingsForChat` 判定未就绪而回落旧 `orb-voice.json`（qwen + 关闭）。
- 修复：`dist/host/index.js` 导出 `inject` 增加 `"credentials"`；并在 `refreshVoiceChat` 写脱敏调试（enabled/auth_mode/credentialsService 布尔、api/asr/tts 是否解析到，不记录值）。已镜像 `bundle-v2`，`npm.cmd run check` exit 0、`verify-parity` diff `[]`。
- 需要用户再次完全重启 DSH 以加载包含 inject 修复的 host 模块；尚未在重启后复测，**UNVERIFIED**。

## 10. 2026-12-26 晚 可对话后增强：打断 / 常驻唤醒 / 右 Alt 双语义 / 按钮统一 / 参谋长风格

### 已验证现状与根因
- 用户确认新 host 重启后已可完整对话（真实调试日志：`child configure backend=doubao`、`child mic open source=native aec=true`、`child speak backend=doubao`、VAD/ASR 文本与 `playback-end` 均有记录）。
- 无法语音打断的根因：说话期间子进程已在 `interject` 模式并打开 VAD（AEC=true），但 `VoiceController.onUtterance` 只在识别到 `interjectKeyword`（默认「大肥鱼」）时调用 `interject()`；普通话音（日志 `keyword=false`）被丢弃。语音对话需支持“开口即打断”，保留关键词快捷键语义给旧路径。

### 本次实现
- **独立语音会话态 `chatActive`**：与 `pinned` 解耦；`VoiceController` 新增 `setChatActive`。折叠球由唤醒词/右 Alt/热键进入时 **不 pin、不展开**；展开面板按按钮启动才临时 pin（停止后恢复未 pin 并可按指针规则收起）。
- **语音打断**：host 合并配置 `bargeInAny: true`；`onUtterance` 在 interject 模式接受任意非空话音（先处理退下短语），`interject()` 停播并 preempt 当前 turn；`interjectEnabled` 同时认 `bargeInAny`。
- **仅在语音会话态播报**：`ttsOn()` 要求 `chatActive`；`setChatActive`/唤醒时同步队列 `enabled`，普通文字会话不朗读；退出语音对话会停播并静音当前 turn 剩余播报（不强行取消工具执行）。
- **折叠球本地常驻唤醒**：`voiceSettingsForChat` 合并 `wakeEnabled = collapsed`、`wakeWords = ["参谋长","大肥鱼","狗头参谋"]`、`wakeReply = "我在"`、`dismissPhrases` 含退下/结束/停止对话。`onWake` 改为 `chatActive=true` 且不发 pin；KWS 由既有本地 sherpa-onnx 模型处理（无云端唤醒请求）。
- **helper 展开态协议**：新增 `reportViewState({expanded})` → `orb:view-state` → helper socket `view-state`；host `setViewExpanded` 仅在折叠时启用唤醒；面板展开即退出折叠球语音会话，释放麦克风。`pinned` 不再单独触发命令监听（避免在面板里打字时误开麦），`listenMode`/`holdsDevice` 仅 `chatActive` 时 command/interject。
- **右 Alt 双语义**：`shell.js` 的 `onVoiceHotkey` 在 `!expanded && key==='alt' && down` 时改为 `toggleVoiceChat()` 并 return；展开后走原 voiceGesture（右 Ctrl 保持原逻辑）。`main.js` 轮询在 `lastViewExpanded === false` 时即使 helper 未聚焦也把右 Alt 的 tap 发给 renderer（折叠球可全局开关对话）；展开后仍需 helper 聚焦，和原录入一致。独立语音会话状态由 host 广播 `voice-chat-state` 校准按钮/退出。
- **全局热键/按钮**：`api.voiceChatToggle()` 经 `ipcMain('orb:voice-chat-toggle')` → host `toggleVoiceChat`；就绪检查 `voiceChatReady()`，未就绪广播脱敏 error。按钮的旧 `showWorkPanel`/强制 pin 路径移除。
- **视觉统一**：`floating.css` 末尾新增 `#composer #voice-chat-button`：和麦克风、停止控件共用 `--voice-size` 的宽高/圆角，`top: 0`，位于麦克风右侧 6px，图标 24px，按下反色；`#prompt` 左侧 padding 为两枚 tile 加间距，避免遮挡输入区。全局原 26px 角标规则仅用于非展开面板隐藏态。
- **参谋长风格提示词**：`lib/persona.js` 新增 `CHIEF_STYLE_BLOCK` / `buildChiefStyleBlock`；`index.js` 注册 systemPrompt section `tool:personal-core:style`（order 8940）与变量 `personal_core_style`，对参谋长工作区以及任意工作区 `agentPreset='chief'` 会话自动注入，普通会话为空。规约强调：首要职责是掌握项目进展、调度各项目工作区根会话；先结论；默认 1–3 句/≤约 120 字、语音更短；项目汇报只讲进展/阻塞/下一步；派活明确目标、根会话、验收与回报点；不寒暄不堆表格；自称参谋长、用户称呼你；三个唤醒别名只用于唤起。

### 验证
- `npm.cmd run check` exit 0；`npm.cmd run selfcheck` **281/281**；新增 `selfcheck/chief-chat-behavior.test.mjs` 5 项（chief preset/assistant 注入 gating 与文案、listenMode/holdsDevice 的折叠唤醒/打断纯函数、host/helper wiring、按钮 CSS 几何）。`verify-parity` `diff: []`。
- **UNVERIFIED（需真机重载）**：上述新功能尚需 DSH/helper/host 重新加载后，真机验证本地唤醒词、折叠态右 Alt 开关、展开态右 Alt 原录入、语音打断与仅语音态播报；以及 wechat 注入交互无回归。

## 11. 2026-12-26 22:17 ASR 碎片根因与修复；打断后的聆听恢复保证

### 根因证据（长句真实 API 对比，凭据经 DSH 解析且不打印）
- 用豆包 TTS 合成 25.84 s 长段（文本与用户反馈结构相似的连续项目讨论）重采样 16 kHz，分别跑 ASR 试验：
  - 原 `bigmodel_async` + 200ms 包 / **20ms 发送间隔**：总耗时 9.24 s，`utterances` **49 个确定分句**（每 1–3 字一个 `。`，如「接下来。把。每个。项目的。」），`result.text` 183 字碎片化。复现用户现象。
  - 同端点改 200ms 发送间隔：总耗时 26.58 s，`utterances` **1 条**、144 字，句子连贯标点正常；证明不是 punc/itn 参数错，而是**发包节奏相对音频时长过快**（官方文档建议双向流式 200ms 包 / 100–200ms 间隔，不能过小）。
  - 改 `bigmodel_nostream`（流式输入模式，适合 VAD 已完成整句）+ 仍 20ms 快传：总耗时 **6.12 s**，6 个句子、146 字，连贯有标点且把「根会话」识别正确（async 曾误成「跟会话」）。
  - `bigmodel_nostream` + 10.6 s 口语重复样本：2.45 s 返回 2 句；`enable_ddc=true` 对 TTS 合成的「这个这个/后台后台」没有明显删改（DDC 不是文本重写器），但可用于真实犹豫/口吃顺滑；同时发现 DDC 可能让子句间缺标点并在 `result.text` 插空（「进展 阻塞和」）。

### 修复
- `dist/voice/doubao-decode-worker.mjs`：
  - 端点改为 `wss://openspeech.bytedance.com/api/v3/sauc/bigmodel_nostream`；仍每 200ms 音频（6400 samples PCM16）一包、20ms 定时快传，最后负包；总超时 20s → 30s。
  - 请求参数：`enable_itn:true`、`enable_punc:true`、`enable_ddc:true`、`show_utterances:true`、`enable_nonstream:false`、`result_type:'full'`，并带 `context` 热词：参谋长/大肥鱼/狗头参谋/工作区/根会话/项目进展/动态列表/派发/调度/语音对话。
  - 最终只取最后帧的完整 `result.text`（缺省时用 `utterances[].text` 兜底）；新增 `tidyTranscript` 只做安全排版：清理控制符和多余空白、CJK 标点后空格去除、把 DDC 在中文之间留下的裸空格恢复为逗号；不改写词义，不引入二次模型调用。
  - 输出：`DOUBAO_ASR_ENDPOINT` / 参数/热词为具名常量，worker 真实验证（旧版凭据短句 1.28 s；当前新版 API Key 短句 1.61 s，文本「你好，这是豆包语音测试，今天天气怎么样？」正确）。
- **打断后聆听状态**：`chatActive` 与 `interject` 生命周期独立；`VoiceController.interject()` 不关闭会话、不清除 `chatActive`。`beginTurn()` 在新回合重置 `stopping/muted` 并重新 `pushListen`；`onInterject` 失败/cancel 失败已有回滚。新增 `interject` 回调外层 `.catch` → `resumeAfterInterjectFailure()`，防 `onInterject` 任意异步异常让 `stopping=true` 卡住监听。纯链路测试已断言 `interject` 不写 `chatActive=false` 及失败恢复钩子存在；**真机打断后恢复听**仍需重载后实测。
- **关于文本化参数**：`enable_itn`（数字/书面规范）+ `enable_punc`（标点）+ `enable_ddc`（语义顺滑）能改善可读性，但 API 没有可靠的口语语义重写能力；需要删除“这个这个/然后呢”等口头禅或重排成正式句子，应另加可选 LLM 后处理（本实现未自动改写用户话术，避免改坏项目名/命令）。本次主要收益来自发包端点/节奏修正。
- 验证：`npm.cmd run check` exit 0；`npm.cmd run selfcheck` **292/292**；`verify-parity` `diff: []`、版本一致、hooks/baks 空。新增 3 条 ASR/恢复回归测试。**当前运行中的 host/helper 早于 22:05–22:14 的改动，需再次重启后真机验证唤醒/打断/ASR。**

## 12. 2026-12-26 22:35 热键能送文字却不播报 / 折叠球 Alt 无状态提示

### 现场证据（新 host 22:25 启动后日志）
- 22:30/22:33 用户热键启动：`host voice-chat set active=true source=helper pinned=true`，随后 `child listen off->command`、VAD 开/关、ASR 识别成功、`host beginTurn` 均出现；说明快捷键、麦克风和 ASR 都工作。
- 但 `voice-prompt` 仍走旧 helper 链路：`VoiceController.onUtterance` 发 `voice-prompt` → helper `acceptVoicePrompt` 调 `refreshTccGate({forceShow:true})`；TCC 未就绪时 `await setExpanded(true)`（或其它路径展开面板）→ main 报 `view-state collapsed=false` → host `setViewExpanded` 执行 `setChatActive(false,"expand")` → 队列 `enabled=false`、note 输出 `muted=true enabled=false`。因此新回合只上屏不播报，且折叠球被展开。
- 折叠态用户反馈“按 Alt 没有球的响应”：当时 helper 主进程轮询只识别 `VK_RMENU`（右 Alt）；且此前没有任何视觉状态提示可确认；`view-state` 到达 host 已证明 helper 失焦时折叠态判定与轮询路径存在，但用户按的可能是左 Alt 或没有成功触发。已改为左右 Alt 都识别（仅折叠态）。

### 修复
- **语音指令直连 host**：`VoiceController.onUtterance` 的 command 分支优先调用新 option `command(spoken)`；OrbRuntime 提供 `command` → `this.onPrompt(text)`（与 helper `send` 最终进入的同一 `onPrompt → preempt/submitPrompt`）；仍保留旧 `voice-prompt` fallback 仅当 option 缺失。绕开 helper 的 TCC 门禁/展开流程，不改变 `chatActive`，球保持折叠；`beginTurn` 继续重置 `muted/stopping`，队列保持 enabled，回答由豆包 TTS 播报。`onPrompt` 异步异常 `.catch` → `resumeAfterInterjectFailure`。
- **左右 Alt 折叠态全局开关**：`main.js` 轮询增加 `VK_LMENU (164)`；`alt = rightAlt || (collapsedAlt && leftAlt)`。`collapsedAlt = lastViewExpanded === false`，即使 helper 失焦也继续读取键边沿并发 `orb:voice-hotkey`；展开后仍只有原右 Alt/右 Ctrl（且 helper 聚焦）进入原语音录入。
- **对话状态圆环**：`shell.js` 的 `syncVoiceChatButton()` 同步 `body.voice-chat-active`；`floating.css` 新增 `body.voice-chat-active #ball::after`：圆球外沿 4px 粗 conic-gradient 彩灯环（青/蓝/紫/粉/橙/黄绿循环），2.8s 旋转+呼吸放大/发光；外扩 7px 位于 12px 透明窗边内，`pointer-events:none`，`prefers-reduced-motion` 时静态；折叠成球时也显示，直接标识“正在对话/正在听/播报”。
- **测试**：新增状态环样式/类与直连命令、左 Alt 静态回归；`selfcheck` 全部通过，`verify-parity` `diff: []`。
- **UNVERIFIED live**：仍需再次重启加载本次 host/main/shell/CSS/worker 后，实测：折叠球按 Alt（左右）立即亮环、再次按熄灭；热键对话有声且球不展开；打断后仍亮环聆听。

## 13. 2026-12-26 22:46 本地关键词唤醒核查

- **已有实现**：`dist/voice/child.js` 的 `ensureKws/feedKeywords` 用本地 sherpa-onnx `KeywordSpotter`（`%USERPROFILE%/.dsh/dsh-orb/voice/kws/` 的 chunk-8 中英模型），不调用云端唤醒服务；host 合并配置 `wakeWords: ["参谋长","大肥鱼","狗头参谋"]`、`wakeEnabled: collapsed`、`wakeReply: "我在"`；`feedKeywords` 在 `mode==="wake"` 收到命中后 `emit({type:"wake"})`，host `onWake` 置 `chatActive=true`、不 pin、不展开。
- **离线真模型验证**（临时脚本，仅用于诊断）：用 pinyin-pro 按 child 的同一算法生成三行关键词 tokens，sherpa-onnx-node KeywordSpotter 加载实际 chunk-8 模型，输入当前新版豆包 TTS 合成的三个唤醒词音频并持续送入尾部静音：`参谋长`、`大肥鱼`、`狗头参谋` **全部命中**（返回关键词分别为原词；注意直接结束音频流可能来不及输出尾音，因此实际常驻采集持续送帧是必要且符合现状）。三词 token 化均成功：`参谋长=c ān m óu zh ǎng`、`大肥鱼=d à f éi y ú`、`狗头参谋=g ǒu t óu c ān m óu`。
- **实测发现并修复一个真机 bug**：22:33–22:47 日志显示折叠球每 30 秒出现 `child listen off->wake` 后 3ms 就 `wake->off`：旧 pin 状态/重放抖动使 `listenMode` 里 `pinned` 把折叠态唤醒压回 off，KWS 实际几乎不在线。现改为 `if (input.chatActive && commandEnabled) return command; if (input.wakeEnabled) return "wake"`（`wakeEnabled` 由 helper 的 `view-state.collapsed` 决定，不再受 pin 残留影响）；`holdsDevice` 也已只用 `chatActive`/`wakeEnabled`。修复后需重启，预期折叠态稳定保持 `listen wake`，直到唤醒或按 Alt。
- 另补充脱敏调试：`kws ready wake=... lines=3 chunk=8 threshold=0.25 score=1` 与 `kws wake label=...`，便于重启后确认本地模型加载和命中。
- 回归：`npm.cmd run check` exit 0；定向 9/9；parity `diff: []`。真机唤醒仍待重启后实测（说任意唤醒词后应应答「我在」并亮彩环，不展开浮球）。

## 14. 2026-12-26 22:59 唤醒词灵敏度分级 / 唤醒后语音输入自动展开且无声

### 现场证据（重启后 22:55 host，本地 KWS 已工作）
- 日志确认 `kws wake label=狗头参谋` / `参谋长` 多次命中并进入 `voice-chat wake active=true pinned=false`；但没有任何大肥鱼命中。实际 KWS 配置是基础 `orb-voice.json` 的全局 `threshold=0.37 score=1.4`（host 合并未覆盖），与用户反馈的敏感度排序一致：短词/发音差异导致大肥鱼不稳、狗头参谋偏敏感、参谋长时好时坏。
- 22:57:33 唤醒成功，22:57:39 `child asr text=你能干什么活？` → `host voice-chat command submit chars=7 active=true` → `beginTurn`；96ms 后 `voice-chat view collapsed=false` → `setChatActive(false,"expand")` → `muted=true enabled=false`，文字回复全程无 TTS。确认不是 ASR/KWS/command 问题。
- 定位到 renderer `setRunning(true)`（turn 开始）无条件 `void showWorkPanel()` → `setExpanded(true)`；同时 `shell.setExpanded(true)` 清掉 `voiceChatWanted`、host `setViewExpanded` 又自动 `setChatActive(false,"expand")`，二者合起来让语音回合一开始就展开并退出语音对话。

### 修复
- **KWS 分关键词阈值**：`child.js` `tokenizeKeyword(..., threshold)` 输出 sherpa 关键词行 `tokens #threshold @label`；`WAKE_WORD_THRESHOLDS = { 参谋长:.18, 大肥鱼:.15, 狗头参谋:.52 }`（全局 score 1.4 保持）。依据：sherpa 官方每关键词 `#threshold` 语义（越低越敏感）；本地真实 chunk-8 模型 + 豆包 TTS 加噪 5 seeds 校准：大肥鱼 `.15` 在 15/10/5 dB 均 5/5（基准仅 2/5、2/5、3/5）；狗头 `.52` 降低低 SNR 过度敏感仍保持安静/中等噪声命中；参谋长 `.18` 给弱声更多余量（模型对该三音节 TTS 信噪比上限有限，实测低噪仍偏弱）。负例（无唤醒词三段 TTS+噪声）0 误触；行格式已用真实 KeywordSpotter 验证。
- **折叠球语音回合绝不自动展开**：`setRunning(true)` 改为 `if (!voiceChatWanted) void showWorkPanel()`；语音对话中 turn 开始不再调用 showWorkPanel/pin。普通文字 turn 保持原展开逻辑。
- **手动展开也不中断语音**：`shell.setExpanded(true)` 不再清 `voiceChatWanted`；host `setViewExpanded` 只切换 collapsed/wakeEnabled 并 `applySettings()`，不再 `setChatActive(false,"expand")`。因此手动打开浮窗时已有语音对话继续、彩环保留、回答继续 TTS；右 Alt 在展开态先在 shell 发送 toggle 退出对话，再按原逻辑启动语音录入。
- 测试：新增 2 条回归（不自动展开/不取消 chatActive、唤醒阈值与 tokenize 行）；`npm.cmd run check` exit 0、`selfcheck` **295/295**、parity `diff: []`。
- **需重启后真机验证**：唤醒后说指令应保持折叠浮球亮环并正常语音播报；三唤醒词灵敏度按上述阈值再听用户反馈微调。

## 15. 2026-12-26 23:13 浮球点击收起失败（2–3 次才成功一次）

- **现场日志（23:12）**：`voice-chat view collapsed` 在 8 秒内多次 `true → false` 往返，其中多次 `collapsed=true` 后仅 **35–38 ms 又变回 false**（如 26.486→26.523、27.566→27.601、29.651→29.689）；即点击收起后立刻被重新展开，不是点击没触发。
- **根因**：
  1. 悬浮在球上进入窗口时 `syncExpand` 会 hover 自动展开（不 pin）；此时点击球，旧 `pointerup` 先判断 `if (!pinned) { assignPinned(true,true); await setExpanded(true); return }`，对已由 hover 展开的面板只是把它 pin 住，**不收起**。
  2. 即使面板已 pin，点击球执行 `setExpanded(false,true)` 时强制收起但**不移除 pin**；窗口缩小后指针仍在球上，`pointerenter` 的 hover 自动展开会在约 35 ms 后立即把面板重新展开。因此表现为“展开很灵敏、收起 2–3 次才成功一次”。
- **修复（`shell.js`）**：
  - 浮球 `pointerup` 改为纯粹开关：`expanded === true` 就 `cancelExpandIntent()`、`suppressExpand=true`、`hoverExpandBlockedUntil=Date.now()+650`、若 `pinned||userPinned` 则 `assignPinned(false,true)`，再 `setExpanded(false,true)`；未展开时才 pin 并展开。收起不再残留 pinned。
  - `syncExpand` 与 `ball.mouseenter`（quota peek）在 `Date.now() < hoverExpandBlockedUntil` 时直接返回；650 ms 内即使窗口缩小触发 pointerenter 也不会自动重开，指针离开或超过冷却后恢复原 hover 行为；再次点击仍立即走 click 展开（并清零冷却/恢复 suppress）。
  - 不改变鼠标拖动阈值/拖拽逻辑；`setExpanded(true)` 仍保持语音对话不断、右 Alt 语义不变。
- 回归：新增 `ball click toggles even after hover-expand...` 测试；`npm.cmd run check` exit 0、`selfcheck` **296/296**、parity `diff: []`。**运行中的 23:10 进程尚未加载本次修改，需重启后验证：点击球每次收起，且收起后不会自己弹开。**

## 16. 2026-12-26 23:23 唤醒灵敏度可调拉条 + 控制面板实时测试灯

### 配置与运行时
- `lib/config-schema.js` voice_chat 新增 `wake_thresholds: { canmou, dafeiyu, goutou }`（z.number step .01 min .05 max .90，默认 .18/.15/.52），`.volatile()` 根对象内的普通字段，已用 `Config({voice_chat:{...}})` 实测旧配置可补默认、单项覆盖可回读。
- `lib/voice-chat-config.js`：DEFAULT/normalize 同步 `wake_thresholds`（两位小数、clamp .05–.90，非法/越界回落），runtime 非秘密镜像包含之；host `voiceSettingsForChat` 将 `rt.wake_thresholds` 作为 `wakeThresholds` 传 child；`child.js` `wakeThresholdFor(word, settings)` 优先用保存值，未配置时回落 `WAKE_WORD_THRESHOLDS`，`ensureKws` 重建 key 带每词阈值行，保存后热更新。
- **大肥鱼唤醒重复 tokens 修复**：旧 `ensureKws` 同时生成 `大肥鱼` 唤醒行和内插 `interject` 行（相同 tokens 不同 @label），KWS 返回 `interject` 时 `mode==="wake"` 分支直接 continue，导致大肥鱼漏唤醒。现若 wake 行已覆盖 `interjectKeyword` 就不再追加重复 `interject` 行；`feedKeywords` 对 label 做 wake/interject 同词归并；`kws-test` 事件在 mode wake 下也不重复触发真实对话。

### 测试路由与 child 试听
- host `handle()` 新增 browser-session 可用的 `GET/POST /.dsh-orb/voice-chat/kws-test`；`OrbRuntime.setKwsTest(active)`（async 先 refreshVoiceChat 并检查 `voiceChatReady`）→ `VoiceController.setKwsTest(true)`：设置 `kwsTestActive`、`pushConfigure({kwsTest})`、`pushListen(true)`，`deviceWanted` 在 `kwsTestActive && presence.wake` 时临时占用麦克风（不改 `mode`/`chatActive`/pinned）；停止时恢复常规 device 判定。15s 无轮询心跳自动关闭（GET/activate 续期），客户端卸载/停止也 POST active:false，防止设置页关闭后仍占麦。
- child `configure` 存 `kwsTest`；`ensureKws` 的 `wantsTest` 也会加载三唤醒词 KWS；`onAudio` 在非 wake/非转写 but `kwsTest` 时喂 KWS；命中后 `emit({type:"kws-test", label})` 并立即 `continue`——只回报测试灯，不触发 wake/interject/ASR。host `onChild` 转发给 `onKwsTestHit(label)`，记录各词 `last/counts`，state 附当前 words/key/threshold；GET 返回 state（定时续期），POST `{active:boolean}` 开关。

### 设置页 UI（client.js「参谋长」→ 语音对话）
- `WakeThresholdPanel`：三个独立拉条（大肥鱼/参谋长/狗头参谋，range .05–.90 step .01，显示两位小数；越低越灵敏），改变写入表单 `voice_chat.wake_thresholds`，整对象保存后热更新；提供「恢复推荐值」。提示必须点底部「保存」后生效。
- `WakeKeywordTestPanel`：按钮「开始试听测试」POST active:true → 每 260ms GET 轮询路由；三枚灯 `data-pc-kws-word`，命中 `last` 后保持 1.5s `.is-lit`（青蓝紫粉渐亮 + 脉冲发光），显示命中/累计次数；`data-pc-action=toggle-kws-test`；停止/卸载自动关闭。错误/未就绪显示 `pc-error`（如未启用或未保存密钥），说明试听不触发对话、不发提示词、不写会话。初始化 GET 可选探测；无 active 不占麦。
- 新增 CSS `.pc-kws-*`（sliders/lamp/脉冲/停止按钮），全部沿用主题 currentColor/alias 变量。`exports.__pc` 暴露 `WAKE_THRESHOLD_RANGE/WAKE_WORD_CONTROLS/clampWakeThreshold/KWS_TEST_URL` 供纯逻辑测试。
- 回归：`selfcheck` **298/298**（新增配置 clamp/save、路由/child 试听 wiring、client 拉条/灯/轮询测试）；`check` exit 0、parity `diff: []`。**真机 UI/路由需再次完全重启 DSH（host+client+helper+child）后在设置页验证：保存阈值变化能改变本地灵敏度、说话命中哪个灯即亮；按当前沙箱/命令限制尚未由 agent 真机点击验证。**

## 17. 2026-12-26 23:59 试听按钮点击无反应修复（桌面自定义协议 GET 通道）

- **现场证据**：23:42 启动的进程已加载 §16（新 `perWord`/`test=false`/`lines=3` 日志可见；client 渲染出的新面板含三根拉条、三盏灯、按钮"开始试听测试"）；但 23:47 点击按钮后 `%TEMP%\dsh-orb-voice-debug.log` 没有任何 `kws test started` / `kws test set requested`，说明 host 的 `setKwsTest(true)` 未进入，不是浮球占麦（试听设计复用 voice child 同一录音/KWS，不会再开第二路；未激活时按钮只有前端轮询，不碰麦克风）。
- **桌面差异**：DSH Desktop 主窗口加载 `dsh-app://app/` 自定义协议，经 Electron 主进程 `forwardWebRequest` 转发到宿主；原实现控制开关用 `fetch(POST, JSON body)`，在设置页点击后未形成有效 host 调用；而 client 模块/页面资源的同源 GET 经该转发可用。
- **修复**：
  - host `GET /.dsh-orb/voice-chat/kws-test?active=1|0` 新增控制分支（`active=1/true` 启动、`0` 停止），保留 GET 状态查询与 POST 兼容；入口与 `setKwsTest` 加脱敏 debug（`kws test route GET active=...`、`kws test set requested ...`、拒绝时打印 ready/enabled/api 布尔），下次复现可直接看日志定位。`stopKwsTest` 仅在确实 active 时下发关闭，避免未启动反复重载 KWS。
  - client `WakeKeywordTestPanel` 改为 GET + 查询参数（带 `_=Date.now()` 防缓存）：`request({active:'1'|'0'})` 开关、无参轮询状态；相对 URL 失败时自动用 `new URL(KWS_TEST_URL, window.location.href)` 绝对形式重试，并把 HTTP 状态/网络错误显示在面板红字（初次探测失败也会显示）。清理/停止/卸载用 GET `active=0`，仍保留 host 15s 心跳超时自动关麦。
  - 反馈更明显：容器 `data-kws-test-active` + `.pc-kws-test.is-active` 青色边框/底色，按钮 active 时显示红底加粗「停止试听（监听中）」、`aria-pressed=true`；未开始时显示「开始试听测试」，启动中显示「处理中…」；`pc-kws-state.is-on` 提高对比度。
- 回归：`selfcheck` **298/298**、`check` exit 0、parity `diff: []`；静态断言更新为 GET active 路由/客户端调用。**真机验证仍需完全重启 DSH 后在设置页点按钮：应看到面板青边、按钮变红字「停止试听（监听中）」、日志出现 `kws test route GET active=true` → `kws test started`；若红字报错，报错文本会明确 HTTP/网络原因。**

## 18. 2026-12-27 00:10 唤醒后首轮语音被 helper 立即关掉 + 测试路由 500 防护

- **语音回退日志证据**（两次连续复现，均在用户说话提交瞬间）：
  - 16:07:54.494 `host beginTurn` → 54.636 `host voice-chat set active=false source=helper pinned=false`（142 ms）
  - 16:08:32.061 `host beginTurn` → 32.145 `host voice-chat set active=false source=helper pinned=false`（84 ms）
  - 从此 `chatActive=false`，`child listen interject->off`，后续即使助手文字正常写入面板，`ttsOn()` 为 false，环灯熄灭、无语音；不是 ASR/TTS 线路坏。
- **根因**：唯一能产生 `source=helper` 的入口是 helper 的 `voice-chat-toggle` 消息；回合开始（`beginTurn` 广播 `{type:"turn",running:true}`）后 ~80–140 ms 内必有一个 helper toggle 到达，把刚进入的语音会话关掉。原先 `voice-chat-toggle` 无 reason，无法区分按钮/快捷键/右 Alt。
- **修复**：
  - host OrbRuntime 增加 `turnStartedAt`（`beginTurn()` 记录）；处理 helper `voice-chat-toggle` 时若 `turnRunning && voice.chatActive && 0<=now-turnStartedAt<450ms` 则**忽略**并写 `voice-chat helper toggle ignored reason=... turnAgeMs=...`；超过窗口或未激活时仍正常切换（保留用户手动 Alt/快捷键关闭能力，不阻断启动）。
  - 全链路 reason 溯源：`shell.toggleVoiceChat(reason='button')` 透传 `api.voiceChatToggle(reason)`；preload `voiceChatToggle(reason)` → IPC `orb:voice-chat-toggle` → main `write({type:"voice-chat-toggle",reason})`；globalShortcut 发送 `"global-shortcut"`；按钮 `button`、折叠 Alt `alt`、展开 Alt 直接带 `alt`。host 记录 `voice-chat helper toggle reason=... turnAgeMs=...`，若再出现可立即判定是 Alt 误触、快捷键还是按钮事件。
  - `startTurn` 后不再被 helper 关掉，`chatActive` 保持 true → `ttsOn()` 持续为真，回答到达后 `dispatch play` 正常播报，环灯维持；播完继续 command 监听直到用户“退下”/Alt/停止。
- **测试路由 500**：上一版 GET 路由无 active 参数走 `kwsTestState()` 时被 DSH 返回 HTTP 500，且无 debug 行；为下一次立即定位：`kwsTestState()` 对缺失/损坏的 `kwsTest`/`last`/`counts` 惰性自愈；GET（含纯轮询）与 POST 分支 try/catch，异常写 `kws test route GET/POST error: <stack>` 到 `%TEMP%\dsh-orb-voice-debug.log` 并返回结构化 `{ok:false,error:"本地唤醒测试路由错误：…"}`（200，客户端会显示原文）；全局路由 catch 的 500 也追加 `route failed METHOD URL: stack`；client 初次探测若 `ok:false` 也显示错误。**根因尚未在本次拿到（当前运行进程的无 active 请求 500 未留堆栈），重启后若仍出现，红字/日志会直接给出具体异常位置。**
- 回归：新增 helper toggle reason/450ms 守卫与路由错误防护测试；`check` exit 0、parity `diff: []`、`selfcheck` **300/300**（此前一次并发跑时既有 `injector.ps1` 的 Win32 `SendInput 扫描码 0x5B` 偶发失败，单独重跑 20/20 后全量复跑 300/300 通过）。**本次改动涉及 host/helper main/shell/preload/client，必须完全重启 DSH 后验证：唤醒→说一句指令→应听到正常语音回复且环灯保持；再点试听按钮，若仍失败把红字原文和 `%TEMP%\dsh-orb-voice-debug.log` 最后几行发回。**

## 19. 2026-12-27 09:20 试听 500 根因 / 长回复自动展开策略 / 折叠球 Alt 退出

### 19.1 试听 500 根因（已有堆栈）
- `%TEMP%\dsh-orb-voice-debug.log` 09:00 前后（00:55 UTC）记录到：
  `host route failed GET /.dsh-orb/voice-chat/kws-test?...: Error: cannot get property "connection.authentication" without inject`。
  异常发生在路由最前端的 `rejectionStatus(deps.ctx, req)` 直接读 `ctx.connection.admit` / `ctx.connection.isAuthenticated`；Cordis 的插件 Context 代理对未在此调用面注入的嵌套属性抛错，所以请求还没进 KWS 测试分支就变成 500（没有 `kws test route` 日志）。不是麦克风占用，也不是客户端 GET 通道。
- 修复：`rejectionStatus` 改用 `ctx.get("connection")` 取可选宿主连接服务（缺失/异常时安全回退 401），不再直接访问 `ctx.connection.*`；保留 helper token 匿名策略与 `websocket/server` 原有鉴权，不放宽任何权限。路由入口/异常日志与 `kwsTestState` 惰性初始化保留，便于后续排查。

### 19.2 语音回复自动展示（`lib/voice-display.js` 纯逻辑 + host/helper 接线）
- 策略：折叠球语音对话中，回复预计 10 秒内读完（按当前 TTS 语速约 4.5 字/秒，`VOICE_AUTO_LONG_REPLY_CHARS = 45` 个非空白字符，可调）**保持浮球折叠**，不弹窗；超过阈值的长回复自动展开浮窗（不 pin）同步文字与语音。`noteAssistant` 收到新文本时用 `shouldAutoShowVoiceReply({text,chatActive,ttsOn,autoPanel,autoSuppress,collapsed})` 判定；只处理当前折叠、语音对话激活、TTS ready 的窗口。
- 展开后等待 3 秒（`VOICE_AUTO_COLLAPSE_MS = 3000`）：`syncVoiceAutoPanel` 在 `poll()` 每 250ms 及各类事件里调用 `stepVoiceAutoIdle({autoPanel,busy,idleSince,now})`。`busy = agentBusy || speechOpen(VAD 用户说话/抢话) || questionOpen || stopping || playbackBusy(queue)`。busy 期间清零空闲；播报结束/用户说完后从当前时刻重新计 3s；满 3s 才发 `voice-chat-display {panel:false, reason:"silence3s"}` 自动收回。
- 连续密集会话：长回复展开后，用户 3s 内开口（`speechOpen` 为 true）立即取消计时；随后的 AI 等待/短回复期间继续 `autoPanel=true` 保持展开（不再因下一条回复短而收起），直到最后一次播报结束且连续 3s 无说话/AI 工作才收起。零散短回复场景从未展开，因此一直保持折叠球。
- helper：`applyVoiceHold` 不再对短回复调用 `setExpanded(true)`，仅在 `voiceChatAutoPanel` 为 true（或面板已由 host 显式展开）时保持；`scheduleCollapse`/`queueFocusRecheck`/`collapseOnBlur` 在 `voiceChatWanted && voiceChatAutoPanel` 时跳过普通 hover/blur 收起，由 host 3s 计时或用户手势决定。`voice-chat-display true` → `applyVoiceChatDisplay` 展开不 pin；`false` → `collapseVoiceChatAutoPanel` 立即收起（若用户已 pin/正在拖拽/仍有 hold/running 则保留，由后续手势或 host 计时处理）。`applyHostVoiceChatState(false)` 重置自动态并尝试收回。
- 手动优先：用户点球收回自动展开的浮窗时，host `setViewExpanded` 发现 `autoPanelShown` 且转为 collapsed → `resetVoiceAutoPanel("manual-collapse", true, false)` 发送取消，并置 `autoSuppress` 阻止本轮后续流式文本重新弹开；下一轮 `beginTurn`/唤醒/重新开启语音时清除。用户在已展开（手动/自动）窗口里不会因长回复再被强行管理等；`isCollapsed()` 由 OrbRuntime `voiceChatState.collapsed !== false` 提供。
- 同步/重连：host helper `accept()` 追加发送当前 `voice-chat-state` 与 `voice-chat-display`（reason sync），helper main 新增 `voice-chat-display` 转发与 preload `onVoiceChatDisplay`；避免 helper 页面重连时丢失会话/自动展示状态。移除原 `voiceHold` 即弹窗行为后，长回复 `noteAssistant` 先 `showVoiceAutoPanel("long-reply chars=N")` 再入播报队列。

### 19.3 折叠球模式 Alt 退出不灵敏
- 旧实现由 helper main 用 `GetAsyncKeyState` 35ms 轮询，且 Alt 必须按下并在 **500ms 内松开** 才在 release 触发 `edge.start`；快速轻点会被 35ms 采样漏掉，较长按住又因 `maxTapMs` 不触发，语音活跃时更明显。
- 修复：折叠态（`lastViewExpanded === false`，左右 Alt 均算）在**按下沿立即**发 `orb:voice-hotkey {key:"alt",down:true}` → shell `toggleVoiceChat('alt')` 直接切换 host 语音会话；不再等松开/500ms 轻点。展开态维持原右 Alt/右 Ctrl 的语音录入语义（仍用 `altTap` release 判定）。轮询降到 15ms，并同时读 `GetAsyncKeyState` 的当前按下位（0x8000）与“自上次轮询以来按下过”位（0x0001），连两帧之间完成的极短点击也能捕获；未监听的 early-return 分支主动消费清除这些位，避免切回时误触。上节 450ms 回合开始守卫仍生效，但正常长回复/思考期间按 Alt 立即退出。

### 19.4 验证
- 新 `selfcheck/voice-display.test.mjs` 6 项 + 更新 `voice-send.test.mjs`/`chief-chat-behavior.test.mjs`：45/46 字符阈值、3s 状态机 busy/恢复、host/helper/preload 接线、手动收起抑制、折叠 Alt 按下沿/低 bit/15ms、`rejectionStatus` 使用 `ctx.get("connection")`。
- `npm.cmd run check` exit 0；`selfcheck` **306/306** 通过；双树 parity `diff: []`、版本 `0.9.33-p7.14`、hooks/baks 空。**真机尚待完全重启 DSH 验证：设置页试听按钮应不再 500；短回复（≤45 非空白字符）保持浮球；长回复（>45）自动弹窗，播完 3s 无说话收回，连续对话保持展开；折叠球按 Alt 应即时退出语音对话。**

## 20. 2026-12-27 09:40 本地音频播放工具 + 可复现语音自测闭环

### 20.1 音频播放/合成工具（真机扬声器）
- `devtools/audio-play.ps1 <wav|pcm> [-Raw -Rate 24000 -Channels 1 -Bits 16]`：通过 Win32 `winmm waveOutOpen/PrepareHeader/Write` 把音频送到默认扬声器（`WAVE_MAPPER`，可 `-Device`/`-TimeoutMs`）；支持 RIFF PCM 16/8-bit 单/双声道与 orb 的 24k mono s16le raw PCM，等待 `WHDR_DONE` 后输出 JSON（格式/延迟/时长）。每个进程独立 `waveOut` 句柄，实测两路 900ms 音频并发播放均 `{ok:true}`，也可与 orb TTS 同时出声。
- `devtools/audio-say.ps1 -TextFile <utf8.txt> -Out <wav> [-Voice 'Microsoft Huihui Desktop' -Rate 0]`：离线 Windows SAPI 合成中文 WAV，供生成任意口述指令；本机已安装 Huihui/Zira/David。
- 诊断发现本机默认输出为“扬声器 (Audio Device)”（音量 0.44、未静音），默认输入为“麦克风阵列 (Intel 智音)”；用 600/1000Hz 音调经扬声器播放同时用默认麦克风录音，未检测到对应频率能量（环境底噪 rms≈111），且 `node-cpal` wake 模式麦克风也没能被现有大肥鱼/指令音频直接唤醒/识别，故**声学扬声器→麦克风回路在本机不可作为稳定自动测试通道**（不依赖它）。改用宿主允许的本地调试 PCM 注入，打通完全自动、可重复的闭环；扬声器播放工具仍用于用户可听音频/合成与并发输出验证。

### 20.2 调试注入入口（仅在临时标记存在时启用）
- `dist/voice/child.js` 新增 `startTestAudioInput(engine)`：仅当 `%TEMP%\dsh-orb-voice-test-input.on` 存在时在 `127.0.0.1` 临时端口监听（端口/pid 写入 `dsh-orb-voice-test-input.json`）；接收 16kHz/mono/s16le PCM，转换为 Float32 后 **直接调用真实 `engine.onAudio(samples)`**，走同一条 KWS / VAD / ASR / barge-in 路径，不绕过唤醒词、不触碰凭据、不改任何鉴权路由。无标记时完全不监听、不创建端口。
- 注入 socket 连接期间设 `Engine.testAudioSuppressMic=true`，暂停 native/cpal 两路物理麦克风回调把样本塞入同一流（否则两个时钟交替会把注入波形切碎）；最后一个注入 socket 关闭即恢复物理麦克风。已有 `mute` 是原生 `mic open` 回调状态照常上报，注入时可正常唤醒/转写。
- `devtools/voice-test-inject.mjs <wav|pcm> [--raw --rate 24000 --channels 1 --bits 16] [--pad-ms 900] [--repeat 1]`：读取 WAV/PCM，重采样并混为 16k mono s16le，按真实时间 15ms 泵入本地端口，尾部补静音让 VAD 收口/ASR final。WAV 22050/24000 与 raw 24000 均已实测。
- `devtools/voice-test-arm.ps1 -Action arm|disarm|status`：`arm` 写标记并只重启 voice child（host 自动重生，不重启 DSH；端口文件确认）；`disarm` 删标记/端口文件并重载 child，关闭调试端口、恢复纯物理麦克风；`status` 只读列出标记/端口/pid。**调试完成已执行 disarm，当前运行 child 不应保留调试监听。**

### 20.3 实机闭环证据（2026-12-27 01:32–01:37 UTC，重启后的 DSH）
- **唤醒→问候→指令识别**：`01:32:51.352` 注入 `kws-audio-dafeiyu.pcm`（24k→16k）→ `01:32:52.282 child kws wake label=大肥鱼 mode=wake` → `host dispatch play id=v1 text=2`（“我在”），`01:32:54.105 playback-end v1`；随后 `01:33:07` 注入 SAPI 合成指令 WAV → `01:33:12.188 child asr text ... text=请用一句话介绍你自己。` → `host voice-chat command submit chars=11` → 真实 LLM 回复。
- **长回复自动展开 + 3s 静默收回**：`01:33:15.897 host voice-ui panel=true reason=long-reply chars=53` → `view collapsed=false` → 播报 `v2` 于 `01:33:27.859 playback-end` → `idle start waitMs=3000` → `01:33:31.101 voice-ui panel=false reason=silence3s was=true` → `view collapsed=true`（播完后约 3.24s）。中间 `01:33:23` 的 interject VAD 是物理环境声/其他声源，未影响最终静默收回。
- **短回复保持折叠**：`01:33:56` 注入“只回答一个字：好。”→ `01:34:02.311 dispatch play id=v3 text=1`（只回“好。”）→ `01:34:03.478 playback-end v3`；全程没有 `voice-ui panel=true` / `view collapsed=false`，浮球保持折叠。
- **连续对话保持展开**：`01:36:14` 注入长回答指令 → `01:36:22.674 panel=true long-reply chars=47` → `01:36:33.419 playback-end v7` + `idle start`；**0.18s 后**（33.601）注入下一句“只回答一个字：好。”→ `01:36:34.065 vad open=true` → `01:36:34.066 voice-ui idle cleared reason=busy`；ASR/下一轮期间 `idle cleared` 多次保持，短回复 `v8 text=1` 未触发收起，最终 `01:36:42.319 playback-end v8` → `01:36:42.321 idle start` → `01:36:45.396 panel=false silence3s` → `view collapsed=true`（约 3.08s）。验证“3s 内续话即取消收回，并持续展开到最终静默 3s”。
- 回归：新增 `selfcheck/voice-audio-loop.test.mjs`（2 项：opt-in 本地调试入口/双路 mic 抑制/正常 onAudio 接线、四个工具脚本存在与关键接线）；`npm.cmd run check` exit 0、`selfcheck` **308/308**、双树 parity `diff: []`、版本 `0.9.33-p7.14`、hooks/baks 空。更新了 `dist/voice/child.js` → `bundle-v2/dist/voice/child.js`。

## 21. 2026-12-27 10:30 灵敏度面板报错根因补全 / 三唤醒词阈值调优实测

### 21.1 为什么 §19 的 `ctx.get("connection")` 仍报 inject 错
- 10:00 用户点试听，日志仍是 `host route failed GET .../kws-test?...: Error: cannot get property "connection.authentication" without inject`。§19 只定位到第一层：`ctx.get("connection")` 返回的是 Cordis **traceable proxy**（useSite 仍是 orb-host 自己的 Context），不是裸 Service。调用 proxy 的 `.admit(req)` 时，方法内的 `this.authentication` 命中 tracker `associate="connection"`，Cordis 按 `useSite.reflect.props["connection.authentication"]` 去解析嵌套服务，要求调用方 fiber 的 `inject` 同时声明 `"connection.authentication"`。
- 独立 Cordis 最小复现：`inject:["connection"]` → `cannot get property "connection.authentication" without inject`；`inject:["connection","connection.authentication"]` → `{ok:true}`。
- 修复：`dist/host/index.js`（及 `bundle-v2/dist/host/index.js`）的 orb-host 插件 `inject` 数组加入 `"connection.authentication"`，保留 `ctx.get("connection")` 的可选安全取值与原有 `admit`/`isAuthenticated` 鉴权逻辑，不放宽权限。DSH 完全重启加载后日志不再出现 `route failed`。

### 21.2 面板与试听灯真实 UI 验证（重启后）
- 通过 DSH 设置 → 参谋长，实际设置三根拉条并点「保存」；无重启热更新到 child：`host apply-settings live=true` → `child kws ready ... perWord={"canmou":0.12,"dafeiyu":0.1,"goutou":0.26}`（runtime 文件 updatedAt `02:28:32Z`）。
- 实际点击「开始试听测试」：`02:28:49.622 host kws test route GET state activeParam=1` → `kws test route GET active=true` → `kws test set requested active=true` → `kws test set active=true mode=wake live=true` → `kws test started`；UI 按钮变为「停止试听（监听中）」；停止后 `active=false`，无红字/HTTP 500/`route failed`。试听轮询 GET 状态（260ms）正常。
- 用本机音频注入逐个试听（`voice-test-inject.mjs`，长词尾部静音 1500ms）：`02:29:52.618 host kws test hit label=大肥鱼 count=1`、`02:30:25.791 kws test hit label=参谋长 count=1`、`02:30:30.233 kws test hit label=狗头参谋 count=1`；UI 三灯累计均变为「累计 1 次」。**经验：参谋长/狗头参谋等较长词尾部静音需给足 ~1500ms，700ms 时可能来不及输出末音；不是阈值/路由失效。**

### 21.3 三唤醒词离线校准（原模型 chunk-8，不读凭据）
- 语料（2026-12-27 10:04–10:11）：每词 4 个正例 = 豆包正式 TTS 原始 raw 24k 样本 + Windows SAPI 慧慧 zh-CN 语速 -2/0/+2；每正例做 clean + SNR 15/10/5 dB × 5 seeds（共 64 流/词）。负例：6 句 SAPI 常见指令（自我介绍/天气/项目统计/近似词/设置/问句）+ 3 段 VV 长/短/口语音频 + 另外两个唤醒词的所有 4 变体，每项 clean/SNR10（共 26 负例流/词）。
- 扫描阈值 .05–.70 结果（每词正例命中 / 26 负例误触）：
  - **大肥鱼**：`.05–.18` 平台期 clean 4/4、15dB 20/20、10dB 20/20、5dB 16/20；`.22` 时 5dB 15/20，`.35` 降到 13/20；负例 0/26。
  - **参谋长**：`.05–.40` 平台期 clean 4/4、15dB 16/20、10dB 14/20、5dB 10/20（模型对三音节的低噪上限，继续降阈值不会改善）；`.50` 开始下降，负例 0/26。
  - **狗头参谋**：`.05–.30` 平台期 clean 4/4、15dB 20/20、10dB 18/20、5dB 9/20；`.35` 时 5dB 7/20，`.50` 仅 2/20；负例 0/26。
- 在平台期内下移给真实弱声/远场留余量，同时不贴边：**大肥鱼 `.10`、参谋长 `.12`、狗头参谋 `.26`**（原 `.15/.18/.52`；用户临时 `.32`）。同步更新 `lib/voice-chat-config.js` 默认、`lib/config-schema.js`、`client.js` UI 默认、`dist/voice/child.js`/host `VOICE_WAKE_WORDS` fallback 与相应测试；当前用户画布保存值也通过设置面板实际改成 `.10/.12/.26`。

### 21.4 新阈值端到端实测（注入 → 真 KWS → 真唤醒 → 真回复）
- `02:31:32.932 inject 大肥鱼` → `02:31:33.846 child kws wake label=大肥鱼 mode=wake` → `host voice-chat wake active=true pinned=false` → `dispatch play id=v1 text=2`（“我在”）；之后注入“退下吧。”→ ASR 识别 → `host dismiss` → `listen command->wake`。
- `02:32:02.119 inject 参谋长` → `02:32:02.952 child kws wake label=参谋长 mode=wake` → `voice-chat wake active=true` → `dispatch play id=v2 text=2`；`退下吧。` 后 `host dismiss` 回到 wake。
- `02:32:23.606 inject 狗头参谋` → `02:32:24.494 child kws wake label=狗头参谋 mode=wake` → `voice-chat wake active=true` → `dispatch play id=v3 text=2`；`退下吧。` 后 `host dismiss` 回到 wake。
- 清理：`voice-test-arm.ps1 -Action disarm` → `{markerPresent:false, endpointPresent:false, new pid:8100}`，新 child 无 `test-audio server ready`；关闭设置窗口；无后台测试端口。
- 回归：`npm.cmd run check` exit 0、`selfcheck` **308/308**、双树 parity `diff: []`、版本 `0.9.33-p7.14`、hooks/baks 空、`git diff --check` 通过。

## 22. 2026-12-27 12:00–12:30 语音连续说话切段合并（docs/43 R1–R8）实施与实机闭环

### 22.1 实现与默认值
- **纯逻辑聚合器** `lib/voice-turn-merge.js`（无 IO/无真实计时器/无宿主依赖）：`VoiceTurnMerger.push(text, now)` 按到达顺序 FIFO 缓存在 `command` 最终 utterance；`tick(now,{quiet})` 到期判定；`flush(reason)` / `cancel(reason)`；`VoiceTurnMerger` 同时供 selfcheck 直测。
- **默认配置**（`voice_chat`，非秘密；schema `lib/config-schema.js`、runtime `lib/voice-chat-config.js`、设置页 `client.js` 三处一致；旧 runtime JSON 缺字段读侧补默认，不要求迁移）：
  - `merge_enabled`: **默认开**（关闭=旧逐段即时 `options.command` 提交，可回退）
  - `merge_quiet_ms`: **1000ms**（每段追加后重置；可调 300–5000，设置页整数校验）
  - `merge_max_ms`: **9000ms**（从本批第一段起算硬上限；2000–30000；`normalizeVoiceChat` 自动保证 `max >= quiet`）
  - `merge_max_chars`: **600 字**（50–5000；拼接将超过上限时立即把当前累计批整体提交 `reason=too_long`，不截断；单段本身超限也立即单独 `too_long` 提交，下一段开新批）
- **拼接规则**：段间固定单个 ASCII 空格；首尾去空白；忽略空白/纯标点/纯符号段；不改写原文、不新增/去重原文标点、不截断；按 `Array.from(text).length` 计字数。
- **host 薄接入** `dist/host/index.js` `VoiceController`：command 分支经 `stripWakePrefix`/`isDismiss` 后：`merge_enabled=true` → `pushMergeUtterance`；关闭/旧 helper 无 `options.command` → 原路径（`options.command(spoken)` / `voice-prompt`）不变。`deliverMergedBatch` 仍调用现有 `options.command(batch.text)` → `onPrompt`，下游不改。
- **合并窗内不抢答/不提前 idle**：合并缓冲期间 `speechOpen=true`（`setSpeech(true)`，面板 busy/idle 3s 逻辑视作用户仍在说）；`poll()` 末尾 `pollMerge()` 推进到期。host 跟踪 child 新增的 `source:"vad"` / `source:"asr"` 事件：VAD 正在说话或 ASR 在途时给 `tick(now,{quiet:false})` **暂停 quiet 计时**，避免下一条分句还在说/识别时把上一段提前提交（首轮实机发现并修复：Doubao ASR 尾延迟约 1.0–1.3s）；`maxWait` 不受暂停影响仍是硬上限。`dist/voice/child.js` 同步加事件来源标记与 `reset` 标记，VAD reset 不误标 ASR 在途。
- **停止/退下/打断**：`haltSpeech()`（停止按钮）或 `setChatActive(false)`（再点语音按钮/Hotkey/Esc）先把缓冲正文 `flush("stop")` 提交并保留新回合（停止按钮回调据 `haltSpeech()===true` 不同时掐掉新回合）；`dismiss`/退下词在进入合并前分流，`cancelMerge("dismiss")` 丢弃缓冲、不提交；interject 分支不进入合并，立即 `cancelMerge("interject")` + 原 `interject()`；`beginTurn`/`prepareNewTurn`/`questionOpened`/切换会话/子进程退出/关闭均取消缓冲；非 command 模式、提问卡/停止/canFinish=false 规则不变；TTS 队列/长回复 3s 收回/唤醒阈值/旧 helper 路径不改。
- **观测日志**（已有 debug 标记时）：`merge open segments=... chars=... quietMs=... maxWaitMs=...`、`merge append segments=... chars=...`、`merge flush reason=quiet|maxWait|stop|too_long segments=... chars=...`、`merge cancel reason=...`。

### 22.2 单测与静态契约
- 新增 `selfcheck/voice-turn-merge.test.mjs`：聚合器默认/归一化与空/纯标点忽略、A1/A2 两段/三段 FIFO+静默窗一次 flush+新批、A3 maxWait 优先与硬上限、R2 字数超限 too_long 不截断、A4 关闭不缓冲、R5/A5 stop flush/cancel、VAD/ASR 在途暂停 quiet 但 maxWait 仍强制；另断言 host/child 接线、退下先于合并、interject 独立分支、同 `onPrompt` 路径与日志字段。
- `selfcheck/voice-chat.test.mjs` 扩展：配置默认/范围/坏值收敛/`max>=quiet`、旧 runtime 缺字段读默认、无凭据回归；设置页默认/合法保存/脏值校验/关闭魔数不阻塞。
- `npm.cmd run check` exit 0；`npm.cmd run selfcheck` **319/319** 全绿；`node devtools/verify-parity.mjs` `filesA/filesB=122`、`diff: []`、pkg version `0.9.33-p7.14` 一致、hooks/baks 空；`git diff --check` exit 0。

### 22.3 本地 PCM 注入实机闭环（重载 DSH 后；SAPI 离线合成 → 真 child VAD/ASR → host）
- 音频：Windows SAPI Huihui 合成 3 个分句「这是第一段语音输入。/这是第二段语音输入。/这是第三段语音输入。」，按阈值裁掉 SAPI 自身首尾静音后，句间精确插入 **800ms 静音**（单文件 7.189s），与唤醒词“大肥鱼”合成单条 PCM 流经 `devtools/voice-test-inject.mjs` 实时注入（走 `Engine.onAudio`，真 KWS+VAD+ASR+host；连接期间物理麦克风由测试入口抑制）。
- **主验收（通过）**：`2026-12-27T04:24:31.004Z inject start` → `32.046 kws wake label=大肥鱼` → `33.321 playback-end v7` → `39.754 host utterance text=这是第一段语音输入。` → **`39.756 merge open segments=1 chars=10`** → `42.589 utterance text=这是第二段语音输入。` → **`42.590 merge append segments=2 chars=21`** → `45.340 utterance text=这是第三段语音输入。` → **`45.341 merge append segments=3 chars=32`** → **`46.475 merge flush reason=quiet segments=3 chars=32`** → `46.477 host voice-chat command submit chars=32 active=true` → `46.478 host beginTurn`（整个合并窗仅此一次提交/一次 beginTurn，无中间回复；上次 04:15 未修复版本在同场景 35.763 提前 flush 仅第一段，已作为回归对照）。回复于 `51.537 panel=true reason=long-reply chars=53`（既有规则）；合并窗期间 `speechOpen` 保持，无提前 3s 收起/panel=false；`chatActive=true` 保留。flush 距最后一段 `merge append` 约 **1.134s**（quiet=1000ms + 250ms poll 粒度）。
- **退下不并入/不 flush 正文（通过）**：注入口述「第一段 + 900ms 静音 + 退下吧。」→ `04:26:38.655 merge open segments=1 chars=10` → `40.108 asr text=退下吧。` → `40.110 host merge cancel reason=dismiss segments=1 chars=10` → `40.110 host dismiss busy=false` → `child listen command->wake`；期间无 `merge flush`、无 `voice-chat command submit`。
- **播报中插话/打断（通过，未回退）**：唤醒后请求「请用一句话介绍你自己。」→ `04:27:54.744 merge flush reason=quiet` → `54.745 command submit chars=11` → 答复 `57.595 dispatch play v13 text=51`；播报期间（`59.060 vad open mode=interject`、`59.651` 首音频）注入「只回答一个字：好。」→ `04:28:01.618 asr text=只回答一个字。` → `01.621 host utterance mode=interject` → `01.624 host dispatch stop v13`（播报被立即打断）→ `01.628 beginTurn`；该段没有 `merge open`/merge 缓冲。
- **附带观测**：测试时冬冬在旁边外放游戏语音，物理麦克风在注入连接间隙被真实识别并触发过若干次唤醒/命令/插话（证明注入未接管时物理通道照常；也说明真机实测应避开外放人声/游戏声，或在语音对话未启用时测试）。`04:28:08–17` 游戏连续话语在合并缓冲中触发一次 **`merge flush reason=maxWait segments=3 chars=22`**（约 9.05s 硬上限），与单测一致；随后注入退下退出。
- **清理**：`devtools/voice-test-arm.ps1 -Action disarm` → `markerPresent:false, endpointPresent:false, pid:19872`；`status` 同值且 `endpoint:null`；新 voice child 无 `test-audio server ready`，物理麦克风恢复。测试临时音频/脚本在 `%TEMP%\dsh-audio-fixtures`（测试结束后清理新增的 merge 夹具）；`%TEMP%\dsh-orb-voice-debug.log` 保留时间戳证据。

### 22.4 限制与实测建议
- 已做真机链路注入验收（非仅单测）；**尚未由冬冬用真人连续长段口述实测**（PRD §5 D 项），也未在真麦克风+外放噪声下做声学测试。SAPI 分句真实停顿 700–1000ms 场景下，**默认 `merge_quiet_ms=1000ms` 可通过**（实测 flush 在最后 ASR 后 1.13s）；`merge_max_ms=9000ms`、`merge_max_chars=600` 保持建议。若真人语速较慢、ASR 更慢或句间换气 >1s，可先在设置页把静默窗调到 1100–1300ms（保存会热更新当前 host 的合并配置，无需重启 host，child 配置自动应用）；关闭 `merge_enabled` 即一键回退逐段提交。
- 已知范围：实时逐字上屏、ASR 云端分段算法、语义拆任务、键盘输入不在本次范围；`voice-prompt`/helper 旧路径保持原行为；P1 尚无根会话产出回执等不涉及。

## 23. 2026-12-28 合并失效与右 Ctrl 热键修复（P7.16）

- 用户在语音会话中反馈：自然连续说话的合并「好像不管用」；按住右 Ctrl 调微信语音输入没了。
- 根因与实际修复见 [docs/51-voice-merge-hotkey-fix.md](51-voice-merge-hotkey-fix.md)：①助手思考阶段 `agentBusy` 使 child 标 `mode=interject`，旧 host 对任何 interject 都立即取消合并，用户接着说的话全部逐段插话；现改为思考中普通话音继续 `pushMergeUtterance`，播报中无缓冲仍即时插话、已有缓冲则并入整批立即提交。②旧 `VoiceTurnMerger.tick` 在 VAD/ASR 在途时仍触发 `maxWait`，长句第 9 秒被切半；现 `quiet:false` 暂停 quiet+maxWait，说完后再启发。③右 Ctrl 轮询原先要求 helper 聚焦，现改为独立全局按住手势，与语音对话的独立 `Ctrl+Alt+V` 热键互不抢占；`orb:voice-http-start` 在注入前将 helper 带到前台。
- 验证：`npm.cmd run check` exit 0、`selfcheck` **344/344**、parity `diff: []`；本地 PCM 注入复测 03:00–03:02 UTC 日志见 docs/51（含思考中 interject 合并成 `chars=21`、长句 VAD 在途不切半句、最终一次 `chars=71` 提交）。右 Ctrl 未有真人按键实测。host 重载可生效；helper main.js 改动需重启 DSH / 重载 orb-host 时 helper 一并重启。
