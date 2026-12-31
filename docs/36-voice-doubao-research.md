# 36 · 语音对话识别回归与豆包连续语音接入调研

> 日期：2026-12-26 · 范围：只读调研，不改源码、不写 profile、不读/不复述密钥
> 当前仓：`D:\Codes\dsh-personal-core`，`HEAD 6d35f04` + 既有未提交工作树
> 上游基线：`dsh-orb@0.3.4`（npm tarball，与 GitHub `main` `aaaa52feb5ca71606e9a127497ec3be2102e92ab` 的 README 哈希一致；该 commit 为 2026-12-14）
> 外部依据：火山引擎「豆包语音」官方文档（抓取于 2026-12-26；价格页标注更新于 2026-12-23）。**本地没有发过任何真实 API 请求，未做真机语音验证。**

## 0. 结论（先看这六条）

1. **原版 dsh-orb 的“语音对话”不是只有一个语音按钮**：它是一套「本地采集 → 本地 KWS 唤醒 → 本地 Silero VAD 判久停顿 → 本地 SenseVoice 转写整句 → `voice-prompt` 当作用户消息发送 → TTS 播报 Agent 正文/提问提示」的闭环；默认**语音总开关关闭**，在「设置 → 悬浮球 → 语音」打开，唤醒词默认「你好大肥鱼」，出厂还有「大肥鱼」插话、「退下吧」退下与空闲 30 秒取消固定。
2. **当前移植并不是把代码全删了**：`dist/voice/child.js` 与上游 `0.3.4` 的 SHA-256 **完全相同**；`dist/host/index.js` 仍带 `VoiceController`、`VoiceDownloads`、`/voice` 设置路由与 `voice.start()` 调用；helper 的 `shell.js` 仍保留 `acceptVoicePrompt(text)` 与 `onVoicePrompt`。当前真正缺的是**用户可达的设置入口与开关状态、语音指示/交互、以及配套接通与验证**：根 `client.js` 没有任何 voice/语音字段，当前 `cordis.patch.yml` 也不再挂载上游的 `ui-settings-orb` 设置页；`dist/helper` 还删掉了原来的 `voice-mode/voice-level/voice-speech` 指示条。默认总开关仍是 `false`，所以从用户侧看就是“功能没了”。
3. **本机旧资产还在但状态未验**：`$DSH_HOME/dsh-orb/voice/kws`（唤醒）与 `$DSH_HOME/speech-to-text/sensevoice/models/sensevoice-onnx/model.int8.onnx`（SenseVoice）存在；`$DSH_HOME/dsh-orb/voice/tts`（本地 Matcha 播报，约 197 MB）不存在；`$DSH_HOME/profiles/desktop/orb-voice.json` 存在（676 B，可能含敏感字段，**本轮未读内容**）。因此即使只恢复入口，也要先确认本地播报需否重下模型、旧语音配置是否仍有效；**不能据静态代码断言当前宿主能直接跑通**。
4. **你要的“接豆包”应优先用「豆包流式语音识别模型 2.0」的 WebSocket 流式 ASR，而不是豆包端到端实时语音大模型（Realtime/S2S）**：
   - ASR 只把麦克风音频转成文字，继续让 DSH 的参谋长/Agent 当大脑，保留项目、工具、权限、记忆；后付费约 **1 元/音频小时**，有资源包更低，且新用户控制台有 **20 小时免费试用**（以控制台为准）。
   - Realtime 是“豆包自己听、想、说”的语音到语音大模型，会绕过 DSH 的模型与会话逻辑；用它来替代“只听写”既改变产品形态，输入/输出音频 token 也明显更贵。
5. **最小改法已找到明确接缝**：当前 `dist/voice/child.js:2020-2148` 先在本机做 Silero VAD 切句，再把切好的 PCM 交给 `decode-worker.mjs`（SenseVoice）返回 `{id,text}`。可以保留采集、唤醒、VAD、退下/插话/TTS 状态机，**只把 VAD 切出的整句 PCM 转成 16 kHz/mono/s16le 后送豆包流式 ASR，拿最终文本回填同一个 `{id,text}` 接口**。这样交互仍是原版“停顿后整段上屏并发送”，不必一开始就改造全链路为真流式逐字上屏。
6. **关键前提还没拍板**：要恢复的是“只听写/语音输入”还是“完整语音对话（含唤醒、播报、执行中插话）”；豆包 API Key 不要贴到对话里，后续应存入 DSH 凭据（host 侧读取），不进配置明文、不进 helper 页面/日志。建议先确认范围，再做 0.5 天协议 spike，然后按第 6 节分阶段实现。

## 1. 原版 dsh-orb（0.3.4）的语音到底做了什么

上游证据（固定 commit `aaaa52fe`）：`README.md:26-34`、`docs/05-voice.md`、`docs/07-voice-listen.md`、`packages/voice/src/listen.ts`、`packages/host/src/voice.ts`。

- **默认关闭**：`packages/voice/src/settings.ts:63-86`，`voiceEnabled:false`；但 `wakeEnabled/commandEnabled/ttsEnabled` 默认 true。主开关关闭时 `VoiceController.settings()` 把三列都当 false（`packages/host/src/voice.ts:168`）。
- **四种听法**（`packages/voice/src/listen.ts:88-106`）：`off | wake | command | interject`。
  - 球收起、空闲、开唤醒 → `wake`：只听唤醒词；命中后固定并展开面板，本地说「我在」。
  - 球固定、Agent 空闲 → `command`：音频经 VAD 判停顿，整句送 ASR，得到文字后作为用户消息发出（不回显逐字稿）。空闲 30 秒自动取消固定。
  - Agent 正在干活或正文播报 → 若命令/插话开启且有关键词，则 `interject`：整句含「大肥鱼」才可打断，旧轮硬停，新整句另起一轮；含退下口令则直接取消固定并说「好的，再见」。
  - 提问卡等待、停止尚未落定、本地播报/回复正在说 → 不收音。
- **本地模型与隐私**（`packages/voice/src/manifest.ts:32-50, 103-109`、`docs/05-voice.md:49-69`）：
  - 唤醒：`dsh-orb-kws` npm 包（约 8.6–9 MB，sherpa KWS）。
  - VAD：Silero，随官方 SenseVoice 模型三件套之一（约 1.8 MB）。
  - ASR：DSH 官方 `speech-to-text` 管理的 SenseVoice int8（模型约 239 MB + tokens + VAD，总约 241 MB）；插件**不自己再下一份**，只检测文件是否齐全；原版全部在本机解码，麦克风音频不出机器。
  - TTS：本地 Matcha 中英（约 197 MB，走 hf-mirror/Hugging Face）或可选阿里云百炼 Qwen（界面填 API key，`packages/host/src/voice.ts` / `settings.ts`；该 key 原先存在 voice 设置文件里，新接入不应照抄为明文）。
- **进程与数据流**（`docs/06-voice-plan.md:42-90, 262-310`；`packages/host/src/voice.ts:598-637`）：

```text
helper 页面(shell.js)：固定/空闲手势、停止按钮、显示 transcript
      │ 现有 NDJSON（helper socket）
Host VoiceController：listen mode、播报队列、退下/插话判断、设置
      │ voice child stdin/stdout NDJSON
voice 子进程：一路麦克风（原生 AEC 或 node-cpal）
      ├─ KWS 唤醒词（sherpa KeywordSpotter）
      ├─ Silero VAD 切句（说太短不出句）
      ├─ decode-worker.mjs：SenseVoice（本地 worker 线程）→ {text}
      ├─ TTS 本地/千问 → 喇叭播放
      └─ 子→Host：wake / speech / utterance / level / mic / playback
Host onUtterance(command) → helper 的 voice-prompt → helper acceptVoicePrompt(text)
      → composeSend → api.send（与打字完全同一条入会话路径）
```

- **语音输入与“微信注入语音”是两条不同路径**，当前仓文档已分清：
  - 微信注入：`lib/voice/injector.ps1` 向系统发左 Ctrl+左 Win，由微信桌面版自己做 ASR，文字落进浮窗输入框（`docs/briefs/p6-voice.md:5-10`，`lib/voice/voice-gesture.js`）。
  - 宿主语音：上游 `VoiceController` 自己收麦克风、做唤醒/VAD/ASR/TTS，`voice-prompt` 自动发送（`docs/briefs/p3-c-voice.md:32`）。
  - 当前 `dist/helper/assets/shell.js:1474-1488` 的 `acceptVoicePrompt` 接的是后者；`shell.js:3705-3795` 的 `startVoice/stopVoice` 和 `#voice-button` 接的是前者。不要因为看到麦克风按钮就以为原版语音对话还在工作。

## 2. 本仓移植现状（代码级对照）

| 项 | 上游 dsh-orb 0.3.4 | 当前 `dsh-personal-core` | 结论 |
|---|---|---|---|
| `dist/voice/child.js` | 67,427 B | 67,427 B，SHA-256 与上游**完全相同** | 语音子进程仍被完整保留 |
| `dist/voice/decode-worker.mjs` | 内置官方 ASR 工作线程 | 在包内 | 本地 SenseVoice 解码路径仍在 |
| `dist/host/index.js` | 848,241 B | 846,610 B，仍有 `DEFAULT_VOICE_SETTINGS`、`VoiceController`、`/voice`、`/voice/mic`、`/voice/download`、`voice.start()` | 引擎与路由还在；宿主经过移植改动，不能假定原样可运行 |
| 设置页 `client.js` | 219,078 B，约 32 处 voice 字段（总开关/唤醒词/插话/退下/TTS/模型下载） | 根 `client.js` 48.9 KB，**0 处** voice/语音/wake/tts/asr；仅「参谋长」设置 | 原版语音设置入口缺失 |
| bundle 挂载 `cordis.patch.yml` | 还挂 `ui-settings-orb`（`dsh-orb` 设置） | 只挂 `personal-core`、`preset-chief`、`orb-host` 及 chief 插件清单 | 原「设置→悬浮球→语音」没搬进来 |
| helper 页面 `shell.js` | 有 `onVoiceMode/onVoiceLevel/onVoiceSpeech` 指示条（上游 `dist/helper/assets/shell.js:3021-3038`） | 保留 `onVoiceHold` 与 `onVoicePrompt`；`voice-mode/level/speech` 只留注释并忽略（当前 `:5064-5067`）；指标条已删除 | 下发语音结果还能被 helper 自动发送；但无麦克风电平/VAD/识别状态反馈 |
| 语音设置存储 | `orb-voice.json`（`dist/host/index.js:769-795, 990`，`ProfileStore`） | 本机 desktop profile 存在 `orb-voice.json`（676 B，未读内容） | 配置可能还是旧的；是否启用未知 |
| 模型 | KWS + SenseVoice + TTS | 本机 `kws` 与 SenseVoice 存在；`$DSH_HOME/dsh-orb/voice/tts` 不存在 | 播报端还需补模型或选 Qwen/Doubao TTS |

**所以当前症状的准确描述**：原版语音的“发动机”和部分“线束”还在编译包里，但**仪表盘和开关被移植时去掉了，主开关默认关**，并且接收语音结果的页面只剩被动的 `acceptVoicePrompt`；不能从用户界面开启、配置、下载模型或看到聆听状态。本机是否曾经设置过 `voiceEnabled:true`、以及当前 host/child 在 DSH 0.3 下能否跑通，均属**待真机确认**，本轮未改动任何文件/进程。

## 3. 豆包语音：先选对 API

### 3.1 三种容易混淆的产品

| 产品 | 入口/资源 ID | 它是什么 | 与本案关系 |
|---|---|---|---|
| **豆包流式语音识别模型 2.0**（推荐） | `wss://openspeech.bytedance.com/api/v3/sauc/bigmodel_async`（双向流式优化版；另有 `bigmodel`、`bigmodel_nostream`）；`X-Api-Resource-Id` 小时版 `volc.seedasr.sauc.duration` 或并发版 `volc.seedasr.sauc.concurrent` | 只做 ASR：16 kHz、单声道、16 bit PCM 音频流进，中间/最终文本出来；支持 `definite` 分句、两遍识别、热词、上下文 | **最适合**：替换 SenseVoice，DSH Agent 仍当大脑 |
| 豆包端到端实时语音大模型（Realtime API） | `wss://openspeech.bytedance.com/api/v3/realtime/dialogue`；`X-Api-Resource-Id: volc.speech.dialog`；模型 `1.2.1.1`（O2.0）/`2.2.0.0`（SC2.0） | 语音到语音对话：自带 ASR、LLM、TTS、语义 VAD、打断、上下文、联网/RAG；客户端事件 StartSession/TaskRequest/FinishSession，服务端事件 ASRResponse/TTSEnded 等 | **不只 ASR**：它自己会回答；接入会把“参谋长 + DSH 工具/记忆”晒在一边，除非你明确想换大脑 |
| 豆包录音文件/一句话识别 | 各自接口 | 整段文件或一句话后识别，非连续低延迟交互 | 不适合实时语音对话 |

### 3.2 流式 ASR 2.0 关键契约（官方文档，2026-12-26 抓取）

- 文档：<https://docs.volcengine.com/docs/doubao-voice/large-model-streaming-automatic-speech-recognition-api-1>（推荐抓取 `.md`：同路径加 `.md`）。
- 三个端点：双向流式 `.../api/v3/sauc/bigmodel`；流式输入 `.../api/v3/sauc/bigmodel_nostream`；**双向流式优化版 `.../api/v3/sauc/bigmodel_async`**（官方最推荐，按有变化才回包优化；双向流式单包 200 ms 性能最优；通用建议 100–200 ms 一包/100–200 ms 间隔）。
- **新版控制台鉴权**：WebSocket 握手 HTTP Header 放 `X-Api-Key` + `X-Api-Resource-Id`（上面二选一）+ `X-Api-Request-Id`（随机 UUID 推荐）+ `X-Api-Sequence: -1`；旧版控制台才用 `X-Api-App-Key` + `X-Api-Access-Key`。响应含 `X-Api-Connect-Id`、**`X-Tt-Logid`（排障时建议记录）**。
- **协议**：WebSocket 二进制帧；Header（4 B，version/header size/message type/flags/serialization/compression）+ 可选 sequence + payload size + payload。客户端先发 JSON full client request，再发纯音频 audio-only 帧；末包带负数 sequence 结束；返回 JSON（`result.text`、可带 `utterances[]` 的 `definite/start_time/end_time`）。
- **音频**：`audio.format=pcm`（也支持 wav/ogg/mp3，pcm/wav 内部须 pcm_s16le）、`rate=16000`（目前只 16k）、`bits=16`、`channel=1`。当前语音子进程的输出是 **16 kHz、Float32 单声道**（上游 `child.ts:673` 注释、`capture.ts`），所以只需在云端适配器里做 `Float32 → Int16LE` 转换，240 ms 的素材就转 3,840 个采样点/7,680 字节；按 200 ms 一包即 6,400 字节。
- **请求选项**（按需）：`model_name:"bigmodel"`；`enable_itn`、`enable_punc`、`enable_ddc`；`show_utterances:true`；`end_window_size`（默认 800 ms 判停）、`force_to_speech_time`；`enable_nonstream:true` 开两遍识别（**仅双向流式优化版支持**：双向流式逐字 + 二遍重识别，后者才输出 `definite:true` 分句）；热词 `corpus.context`/`context_data`（最多 800 tokens/20 轮上下文，直传热词最多 100 tokens；ASR 2.0 还支持单图多模态辅助，本案可不涉及）。
- **错误处理**：文档列了 45000001 参数无效、45000002 空音频、45000151 音频格式错误、55000031 服务繁忙等；错误帧类型 `0b1111` + code + message。真实接入时记录 logid，按错误码分类重试/降级，不在日志里回显 key 或未脱敏音频内容。
- **性能口径**：文档称流式输入 5 s 平均音频可约 300–400 ms 返回；双向逐字更快但需端到端实测（我们还叠加 VAD 判停与最终包）。

### 3.3 价格、免费额度与并发（官方，仅供参考，以控制台账单为准）

来源：<https://docs.volcengine.com/docs/doubao-voice/billing-instructions>（更新 2026-12-23）、<https://docs.volcengine.com/docs/doubao-voice/billing-overview>（更新 2026-12-22）。

- **豆包流式语音识别模型 2.0**：后付费 **1 元/小时**；预付费 30 小时 28 元（折 ~0.93/h）、1000 小时 900 元（0.9/h）、10000 小时 8800 元（0.88/h）、100000 小时 85000 元（0.85/h）。新用户可领 **20 小时免费试用（半年内有效）**，须在控制台对应页手动点「试用」，不为自动到账；正式版默认并发标注约 50（超出可增购 100 元/并发/月；另有纯并发版 500 元/并发/月，具体以控制台为准）。按语音时长计费；仅上传 VAD 切出的语音段约等于实际说话时长，比一直开着推流便宜。
- **豆包实时语音大模型**（Realtime/S2S）：后付费输入文本 10 元/百万 tokens、输入音频 80 元/百万、输入文本/音频缓存 5 元/百万、输出文本 80 元/百万、输出音频 300 元/百万；无预付费；文档折算输入音频 1 秒≈6.25 tokens、输出音频 1 秒≈25 tokens；QPM 60/TPM 100000，试用 100 万 token（不区分输入输出，半年，需手动领取）。**输出语音成本远高于纯 ASR**，而且会消耗自己的模型推理。
- 新用户免费试用及具体规格会变；本调研**没有开通任何服务、没有调用、没有充值**。不要把该报价当作预算承诺。

## 4. 建议的融合架构：保留参谋长大脑，只把 ASR 换成豆包

### 4.1 推荐：复用上游语音子系统，只替换“识别内核”（兼容模式）

```text
helper 页面：固定/展开、停止、语音状态反馈（可复用原版 voice-hold/mode/level/speech）
    │ NDJSON
Host：原版 VoiceController（听法状态机、退下/插话、TTS 队列、空闲计时、模式切换）
    │ stdin/stdout NDJSON（不传密钥明文到页面）
voice 子进程（dist/voice/child.js）
    ├─ 麦克风采集（16 kHz 单声道；Windows 原生采集带 AEC3，node-cpal 兜底无 AEC）
    ├─ 本地 KWS 唤醒（保留「你好大肥鱼」；豆包 ASR 不提供唤醒词引擎）
    ├─ 本地 Silero VAD 切句 + 保留静音边界与回补（现有孩子进程已具备）
    └─ 【替换点】VAD 整句样本 → 16k s16le PCM 分帧 → 豆包 SAUC 2.0 /bigmodel_async
           → 等最终识别文本 → 仍回传 {type:"utterance", text, mode} 给 Host
Host：command → 去唤醒前缀/退下匹配 → voice-prompt；interject → 关键词/退下判断
helper：acceptVoicePrompt(text) → composeSend → api.send → 与打字共用发送路径
TTS：如启用，继续沿用原版本地 Matcha / Qwen（或后续再接豆包 TTS）；与 ASR 后端解耦
```

**为何这样切**：
- **改面最小**：`dist/voice/child.js:2020-2148` 的 `ensureAsr()`、`enqueue()`、`pump()` 已把 VAD 切句与 decoder worker 解耦；`decode-worker.mjs` 当前只接收 `{id, samples}`，返回 `{id,text}`。保留 VAD 与 worker 外部协议，把 worker 内部换成豆包客户端，下游 `utterance`、`voice-prompt`、自动发送、退下/插话都零改动。
- **UX 与原版一致**：原版就“不显示逐字稿，停顿后整段上屏”，所以按 VAD 整句调用豆包流式 ASR 仍是原体验；不需要硬改成边说边出字。
- **成本与隐私更可控**：VAD 没检测到人的语音就不上传；静默、音乐、空闲不产生流量和费用。唤醒词仍本地运行，不把常开麦克风音频长期送到云端。
- **需要补的宿主判断**：`commandEnabled`/`interjectEnabled` 和 `micWanted()` 当前检查本地 SenseVoice 模型文件是否存在（`dist/host/index.js` 的 `voicePresence` 与 `child.js:2020-2027`）。云端模式下必须把这些就绪条件改为「`voice.enabled` + 豆包凭据/配置可用」，但 **VAD 模子仍需保留**（Silero 文件在当前 SenseVoice 目录里；新装机需要单独确保它存在/可获取）。不要直接删掉本地文件检测而让 `ensureAsr` 永远不启动。
- **密钥路径**：Host 从 DSH `credentials` 读取 API key（`ctx.credentials`；DSH 文档建议用 `modifyRecord()` 保存，配置只放引用名）；Host 通过 stdin/受控内部通道把凭据下发给 voice 子进程/worker，**不写 `orb-voice.json`/Config、不放入 argv、不进日志、不发给 helper 渲染页**。这比上游原先把 `qwenApiKey` 放 voice 设置文件更严格。若想进一步隔离，可由 Host 直接持有 WSS 连接、子进程仅经内部管道喂 PCM（改动更大，作为后续加强项）。

### 4.2 何时需要“真流式”（第二阶段可选）

- 如果要在用户**还在说话时**显示半句字幕、或希望不等本地 VAD 停顿直接由服务端 `end_window_size`/`definite` 判句，则可另做「持续 WSS + 服务端/本地双 VAD 调优」模式；此时 `bigmodel_async` 的 `enable_nonstream:true` + `show_utterances:true` 才能拿到 `definite:true` 的最终分句。该模式要重做连续推流、丢包/重连、句间节流、与 Agent 忙闲的麦克风门控，并更依赖回声消除；不建议与 P0 同时做。
- **唤醒词不能交给这个 ASR 接口**：豆包流式 ASR 文档没有关键词唤醒能力；要么继续用本地 `dsh-orb-kws`（当前机器已有，约 9 MB），要么先改为点按/快捷开始对话（去唤醒词），不要把 ASR 里出现「你好大肥鱼」误当唤醒触发器（会漏/误触发且浪费流量）。

### 4.3 不推荐的方向

- **把 Realtime/S2S 直接接入浮球**：它自己产出回复与 TTS，不会自动调用 `assistant_*` 工具、读项目册/记忆、守参谋长权限；变成“豆包在浮球里聊天”而非“参谋长能听会说”，与现有定位冲突。若只是想要更自然的语音聊天，可另立项做“纯豆包语音模式”，不要混在本次 ASR 恢复里。
- **另写一套全新语音前后端**：要重做麦克风占用、AEC、唤醒、VAD、TTS 队列、插话/退下、空闲取消固定、提问卡静音、helper NDJSON 状态——上游已把这些复杂规则写成代码与文档（约 1,700 行 child.ts+host voice.ts+helper work）。复用比另写更稳。

## 5. 要恢复的不只是 ASR：必须一并决定的范围

原版“语音对话”是听、说、状态机三部分。当前包的缺口分别如下：

| 能力 | 当前状态 | 如果目标是“只听写/语音输入” | 如果目标是“完整语音对话与原版对齐” |
|---|---|---|---|
| 本地采集/AEC/唤醒/VAD/ASR 状态机 | dist/voice + 部分 host 代码在；入口与开关不可见 | 复用；把 ASR 换豆包 | 同左，并恢复完整交互反馈 |
| 设置页语音分区 | 无（根 client.js 0 处，未挂 ui-settings-orb） | **至少补**：总开关、豆包凭据引用、资源 ID/模式、语言、唤醒开关（或去掉唤醒）、模型状态 | 再加 TTS 开关/后端/音色/语速、插话词、退下口令、空闲时长 |
| helper 听觉反馈/指示条 | 原 `voice-mode/level/speech` 被删，只剩 hold/prompt | 可选：显示聆听/转写中/错误状态即可 | 恢复/重做电平、VAD/识别指示灯与自动发送状态 |
| 语音回复 TTS | 原本地 TTS 目录不存在，无设置入口 | 不需要（只用文字回复） | **需要**：重下本地 Matcha (~197 MB) 或启用 Qwen 播报，或另接豆包 TTS；否则“听到你说话但没人吭声” |
| 微信注入通道 | 现有 `lib/voice` 完整，右 Ctrl/右 Alt/麦克风按钮有效 | **保持独立**，不要覆盖现有行为 | 需要设计“语音对话”和“微信注入”如何共存（建议显式模式切换，不抢同一按钮/热键） |

**产品问题（需你选）**：
1. 你说“语音对话的响应识别”——是只要**把说话变成文字送给浮球/参谋长**，还是也要**助手说话自动播报 + 唤醒 + 打断**的完整原版体验？
2. 是否接受**麦克风语音片段发送到火山引擎云端**（原版全本地；接豆包必然上传音频）？试用/计费账号是否已有？
3. 唤醒来不来？若暂时不做唤醒，可用点按/快捷键开始连续对话；要保留「你好大肥鱼」则保留本地 KWS 模型，不动云端。
4. 当前麦克风按钮和右 Ctrl/Alt 已是微信注入；新的语音对话是放同一按钮切换模式、放菜单里，还是另加速度键/按钮？**不要默默改掉现有手势**。
5. 离线/欠费/网络失败时：回退现有本地 SenseVoice（本机已有但新装不再自带）还是仅提示错误并保留微信注入？建议 P0 先中文提示 + 可重试；本地 fallback 作为后续。

## 6. 凭据、配置与 UI 落地建议

**API Key 处理（现在就定规矩）**：
- 在火山引擎控制台开通「豆包流式语音识别模型 2.0」，用**新版控制台 API Key**（不要再找 AppID+AccessToken；旧版只作兼容）。确认买/试用的是小时版还是并发版，对应 `resource_id` 要用对。
- **不要**把 Key 发在聊天、写进 `docs/` / `.env.example` 真值 / `orb-voice.json` / 仓内配置。等开工时你把它录入 DSH 凭据（或用仅本机存在的临时环境变量做协议 spike，spike 完成删除）。
- personal-core 新增配置只存 `api_key_ref`（凭据记录名/引用）与 `resource_id` 等非秘密字段；在 host 侧 `ctx.credentials` 解析；错误提示不回显 key，日志只留 `X-Tt-Logid` 和非敏感状态。

**配置建议**（新分组应整体 `.volatile()`，数组元素内不加 volatile；新增字段/默认值属契约变更，需你确认后补 selfcheck 与文档）：
```text
voice.provider = "doubao-asr"  # 外部后端名可扩展
voice.enabled = false          # 沿用原版出厂关，用户显式打开
voice.api_key_ref = "<credential record>"  # 只存引用，不存明文
voice.resource_id = "volc.seedasr.sauc.duration" | "volc.seedasr.sauc.concurrent"
voice.language = "zh-CN"       # 可留空适应多语种；按使用场景配置
voice.wake_enabled / wake_words  # 本地 KWS，保留或关闭
voice.command_enabled = true
voice.interjection_keyword / dismiss_phrases  # 沿用原版默认或先简化
voice.tts_*（仅完整对话范围）
```
UI 建议放进现有 `client.js` 的 settings.section（参谋长页）新增「语音对话」面板，而不是恢复完整上游 `ui-settings-orb`：上游设置页是 4,131 行/219 KB 的整套悬浮球设置（含 Computer Use、Mesh、外观等），直接并入会带入已删除范围和冲突 ID。若要“最小恢复原版”，也可以只移植其语音面板组件（页面对应 32 处 voice 字段），但要重新核对 CSS/骨架与 `personal-core` 命名空间。

**交互落点**：现有 helper 已经能从 host 收到 `voice-prompt` 并自动 `composeSend → api.send`；新 UI 只需：
- 设置页写开关/凭据引用进 personal-core 配置；Host 读取并下发给 voice 子系统；
- helper 在收到 `voice-mode/level/speech/pin` 时显示/隐藏反馈；不需要另造会话提交逻辑。
- 但要先处理“当前麦克风按钮接的是微信注入”的冲突（见 §5 问题 4）。

## 7. 验证与验收计划（先定验收再写代码）

**阶段 0 · 协议 spike（有测试 Key 后，约 0.5 天）**
- 离线 Node 脚本向 `bigmodel_async` 握手，带 `X-Api-Key`/`X-Api-Resource-Id`/`X-Api-Request-Id`/`X-Api-Sequence:-1`；用 16 kHz/mono/s16le 短样本（正常句、静音、噪声、短词）按 200 ms 分帧，发末包，收最终文本；记录首包/末包延迟、`X-Tt-Logid`、错误码。
- 用 `show_utterances` + 可选 `enable_nonstream` 验证分句行为；确认你买的 `resource_id` 与端点匹配（不同 resource id 错误时会直接握手/服务失败）。
- 不写仓库密钥；用完清理临时文件。

**阶段 1 · 后端适配（约 1–2 人日）**
- 复用 `dist/voice` 的 VAD 与 worker 接口，增加豆包 WSS 客户端（依赖评估：Node 22+ 原生 WebSocket 或加 `ws`；当前 `package.json` 没有直接 ws 依赖；engines 写 Node ≥20，需兼容）。
- 在 host/voice child 中改变就绪判断（云端凭据/配置代替本地 SenseVoice ASR 文件；仍需 Silero VAD 文件）。凭据只在 host/子进程，绝不进 helper 页面/日志。
- 单测：配置解析/凭据解析不回显 key；s16le 转换、分帧、末包、正常 result 解析、错误/超时、并发句排队；无 key/网络失败时的中文提示。

**阶段 2 · 入口与设置（约 1–2 人日）**
- 在参谋长设置页加最小「语音对话」区（开关、provider 状态、凭据引用名、resource ID 选择、wake/command 开关；TTS 若范围内再加）。
- 恢复/重做 helper 的语音状态反馈；保证原微信注入路径不回归（现有 `voice.test/voice-send/voice-gesture` 为基线）。
- 与现有权限边界一致：语音识别的结果还是通过 `voice-prompt → api.send` 进当前参谋长会话，不让音频/识别绕过 session/tool 权限；不新增对外发送面。

**阶段 3 · 真机 E2E 与回归（约 1–2 人日）**
- 冷启动首次授权麦克风；固定/收起；说普通话/中英混说；唤醒词→自动固定；说完自动发送；Agent 执行中停麦（或插话）；提问卡时静音；退下禁用；空闲 30 秒收回；停止播放/停止任务；断网/欠费/超时恢复；关闭开关后立刻释放麦克风（Windows 麦克风占用指示消失）。
- 回声：有扬声器播报时不得把 TTS 转成用户消息；优先走现有原生 AEC 采集，node-cpal 无 AEC 时沿用“播报期间不收音”降级。
- 回归：`npm.cmd run check`、`npm.cmd run selfcheck`（当前基线 272/272）、`devtools/verify-parity.mjs`（注意当前基线并不干净：`diff=["helper/assets/floating.css"]`，`bundle-v2` 的 `index.js`/`assistant-scope.js` 也落后根树；任何新改动都要同步双树）。

**粗估**：只做“语音输入/对话听写”可运行版本，在已有源码和 Key 的前提下约 **3.5–6.5 人日**（含 spike 与回归）；完整恢复原版唤醒/插话/退下/设置页/TTS 播报约 **5–10 人日**，若发现当前 DSH 0.3 下旧 VoiceController 已失效、或决定改真流式/服务端 VAD，另加。估计是工程数量级，不是承诺。

## 8. 主要风险与未验证项

1. **当前旧引擎是否还能跑**：静态看 `VoiceController`/`child.js` 仍在，但它是吸收编译产物，当前宿主 0.3.x 的 `speechToText` 服务、Windows 原生采集 exe、Audio/权限/依赖是否仍工作 **未实测**；旧配置 `orb-voice.json` 是否启用未知（未读，可能含敏感 key）。
2. **没有上游源码构建链在本仓**：`dist/`/`bundle-v2/` 是编译/吸收产物，直接 patch 会累积维护债；要么把上游 voice 源码纳入独立构建/镜像流程，要么明确只做小补丁并保持 `verify-parity`。这是开发前需定的工程策略。
3. **UI 不是一处开关**：原版语音设置页没有随包挂载、helper 指示条被删；只改 worker 不补 UI，用户仍看不到/无法启用。若只做设置面板最小子集，也要改根 `client.js` 及其配置镜像，遵守 `.volatile()` 与契约变更流程。
4. **TTS 不在 = 不完整对话**：本地 TTS 目录当前缺失；原版 TTS 还需单独 ~197 MB 模型（或 Qwen/Doubao 云 TTS）。如果只要“说话变文字”，可以先不做；不要把“只听写版本”宣传成完整原版语音。
5. **AEC/回声与延迟**：豆包是云端，VAD 停顿（本地 VAD 默认静音阈值 0.5 s）+ TLS/WS + 识别终态可能比本地 SenseVoice 慢，首字和端到端时延要实测；无 AEC 的采集在播报时可能把助手自己的声音转写进去，必须保持原版停听策略。
6. **计费与隐私**：云端 ASR 会把麦克风语音片段上传；若后续做“持续推流等唤醒词”会按开机时长计费，建议先按 VAD 切句上传。价格/免费额度/并发均为官方页面当日口径，以你控制台实际为准。
7. **凭据复用旧模式的风险**：上游 Qwen key 明文存 voice 设置文件；新豆包 key 必须走 DSH 凭据，绝不沿用。
8. **未验证**：未开通火山引擎、未验证该账号可用资源/认证、未发真实 WSS、未测延迟/准确率/并发、未测 DSH 0.3 兼容、未改/重跑语音相关测试。

## 9. 建议的下一步

1. **先确认目标**：建议选 **A「保留参谋长，只把语音输入 ASR 换成豆包流式 ASR 2.0」**；如果你真正想要的是 **B「浮球直接与豆包实时语音大模型对话」**，那是另一条产品路线，另做评估。
2. **确认范围**：建议 P0 = 语音输入/连续听写恢复（含可选唤醒词，沿用原版听法策略），**TTS 播报作为 P1**；或者你直接说“要完整原版听说”，我按 5–10 人日的范围拆任务。
3. 你准备测试用 **新版控制台 API Key**，先不要贴到对话；可按 DSH 凭据方式保存，或仅在临时本机环境变量里供阶段 0 脚本使用。确认购买的 resource 类型（建议小时版试水；按量约 1 元/小时，先用 20h 试用额度验证）。
4. 我随后可先产出「阶段 0 协议 spike 任务书 + 改造清单（文件/接口/验收用例）」，再动代码。

## 10. 来源与证据索引

**上游 dsh-orb（0.3.4，2026-12-14）**
- GitHub：<https://github.com/mini-yifan/dsh-orb-cordis>（commit `aaaa52feb5ca71606e9a127497ec3be2102e92ab`）；npm：<https://www.npmjs.com/package/dsh-orb>（`dsh-orb@0.3.4`，MIT，作者 mini-yifan）。
- 上游文件：`README.md:26-34`；`docs/05-voice.md`、`docs/06-voice-plan.md`、`docs/07-voice-listen.md`、`docs/09-voice-tts.md`；`packages/voice/src/{listen,child,capture,settings,manifest}.ts`；`packages/host/src/{voice,voice-download,voice-models}.ts`；`packages/helper/assets/shell.js`。本地只读镜像位于系统临时目录 `orb-voice-research/`（不属仓库交付）。
- 上游状态核对：`npm view dsh-orb@0.3.4` metadata；README 与 GitHub `main` 原始文件 SHA-256 一致；`dist/voice/child.js` 当前仓与 npm 包 SHA-256 完全相同（仅说明构建文件一致，不等于真机可运行）。

**本仓（当前工作树，未改源码）**
- `docs/09-orb-fusion-plan.md:193-212`（移植 P2.3a 目标选了微信注入路线）；`docs/10-voice-input-research.md:20-62`（旧调研已提到 DSH 本地 SenseVoice/云端 ASR 备选，但后续实现走微信注入）；`docs/briefs/p3-c-voice.md:32`、`docs/briefs/p6-voice.md:5-10`（两套语音路径）。
- `cordis.patch.yml:4-60`、`client.js`（无语音字段）、`dist/host/index.js:769-795, 990, 34500+, 3841-3870, 38501-38533, 38713`、`dist/voice/child.js:2020-2148`、`dist/voice/decode-worker.mjs`、`dist/helper/assets/shell.js:1474-1488, 5064-5067`、`lib/voice/*`（微信注入与手势，不是原版 ASR）。
- 本机只读存在性探测：`C:\Users\sir_c\.dsh\dsh-orb\voice\kws`、`...\speech-to-text\sensevoice\models\sensevoice-onnx\model.int8.onnx`、`C:\Users\sir_c\.dsh\profiles\desktop\orb-voice.json` 存在；`...\dsh-orb\voice\tts` 不存在。未读取 `orb-voice.json` 内容。

**火山引擎官方（2026-12-26 抓取；价格与条款以控制台为准）**
- 大模型流式语音识别 API：<https://docs.volcengine.com/docs/doubao-voice/large-model-streaming-automatic-speech-recognition-api-1>
- 端到端实时语音大模型 API：<https://docs.volcengine.com/docs/doubao-voice/end-to-endreal-time-speech-large-model-api-access-document>
- 模型价格：<https://docs.volcengine.com/docs/doubao-voice/billing-instructions>
- 计费概述/试用额度：<https://docs.volcengine.com/docs/doubao-voice/billing-overview>
- DSH 凭据建议：本机 DSH 安装文档 `configuration.md`（保存密钥用 `ctx.credentials.modifyRecord()`/`ctx.credentials`，不放配置明文）；当前插件已有 `ctx.credentials` 用法见 `lib/tools/lan.js:200-216`。
