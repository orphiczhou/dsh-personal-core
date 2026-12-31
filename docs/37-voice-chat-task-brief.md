# 37 · 参谋长完整语音对话（豆包听/说）任务书与最小改造清单

> 日期：2026-12-26 · 状态：**已确认方向，待执行 0.5 天协议验证与开工**
> 决策来源：用户在第二轮确认选择「参谋长回答 + 豆包听/说」和「面板独立按钮 + 可配置热键」；接受音频上云；有火山引擎账号和 API Key；密钥在设置页由用户填写。
> 前置调研：[36-voice-doubao-research.md](36-voice-doubao-research.md)。本文件不改代码、不建 profile、不读取密钥。

## 1. 已拍板的范围

| 项 | 决定 |
|---|---|
| 对话大脑 | **DSH 参谋长**（`chief` preset / 当前参谋长会话）；保留项目册、目标、记忆、工具与权限 |
| 听（ASR） | **豆包流式语音识别模型 2.0**，WebSocket `wss://openspeech.bytedance.com/api/v3/sauc/bigmodel_async`；16 kHz 单声道 s16le；优先按原有 VAD 整句识别（“说完出整段”），不先做逐字上屏 |
| 说（TTS） | **豆包语音合成模型 2.0**，`POST https://openspeech.bytedance.com/api/v3/tts/unidirectional`，`X-Api-Resource-Id: seed-tts-2.0`，输出 PCM 24 kHz 单声道 s16le 流，接入原版语音队列/喇叭播放；若账号尚未开通 TTS 服务，明确提示到控制台开通 |
| 不采用的路线 | 豆包端到端实时语音大模型 Realtime/S2S 自己回答。已确认保持参谋长当大脑，**不调用 Realtime 对话 API**；豆包只承担听（ASR）和说（TTS） |
| 触发 | **独立语音对话模式**：浮球面板新增独立「语音对话」按钮 + 可配置的触发热键（建议默认 `Ctrl+Alt+V`，可改/可留空）；现有右 Ctrl 按住、右 Alt 点按、麦克风按钮的微信注入路径全部保持原语义 |
| 模式边界 | 独立于微信注入：不注入微信热键、不抢麦克风按钮、不改 `lib/voice/injector*` 与 `voice-gesture.js` |
| 密钥 | 用户只在我方「设置 → 参谋长 → 语音对话」的**密码输入框**填写；前端调用 `ctx.remote.credentials.set(ref, value)` 写入 DSH 凭据（命名建议 `DOUBAO_SPEECH_API_KEY`）；配置只存引用名。后续只显示 `configured/masked` 状态、不回显完整值；不写 Config / orb-voice.json / 日志 / helper 页面 |
| 语音能力范围 | 完整对话体验：点按钮/热键开始 → 连续听 → 最终文字进入当前参谋长会话 → 参谋长回复正文由豆包 TTS 播报 → 可继续下一句；保留执行中 TTS 播报和「大肥鱼」插话 / 退下 / 提问卡静音 / 停止按钮等原有上游规则；不再需要唤醒词才能开始（入口是按钮/热键），不做“云端常开唤醒词检测” |
| 暂不做 | 豆包 Realtime S2S、真实流式逐字稿、TTS 音色选择器/复刻、语音唤醒词、其他语音供应商、移动端或 Linux 球 |

## 2. 目标执行链路（已确认方向的技术展开）

```text
浮球面板 [语音对话] / 可配置全局热键（helper main）
        │ NDJSON helper↔host：voice-chat-start / voice-chat-stop
Host（现 orb-host + 语音控制器）：
  读取 personal-core 的 voice_chat 非秘密配置；ctx.credentials 取 DOUBAO_SPEECH_API_KEY
  独立维护 voiceChatActive；开始=固定面板、进入语音对话；结束=停止收音/播报、正常取消固定
        │ stdin/stdout NDJSON；凭据仅供子进程内存使用
voice 子进程（dist/voice/child.js）：
  ├─ 麦克风采集：沿用上游原生采集（Windows AEC）优先；node-cpal 无 AEC 时沿用播报期间不收音
  ├─ KWS 唤醒：本次独立模式不启用（不影响原代码保留）
  ├─ Silero VAD：保留本地静音判停；语音对话活跃且空闲时持续分段
  ├─ VAD 整句 PCM(Float32 16k 单声道) → 云 ASR 适配器（新增）
  │     → 转换 s16le、按 200 ms 分帧 → wss://openspeech.bytedance.com/api/v3/sauc/bigmodel_async
  │     → 取最终文本 → 回填原 `{ utterance: text, mode }` 事件（不改变 host→helper 下游）
  ├─ TTS：新增 doubao 后端（文本 → HTTP 单向流 → PCM 24k → 原 StreamPlayer/播放队列）
  └─ 仍只由 Host 的 VoiceController 决定听/停、插话、退下、倾听状态
        │
helper：voice-prompt → 现有 composeSend → api.send（只有这一条入会话路径；参谋长工具/权限不变）
        └─ 新的独立按钮只负责开始/停止语音对话、显示聆听/识别/播报/错误等状态
```

### 2.1 为什么用这条链路

- 上游 `dsh-orb@0.3.4` 已有完整的听法状态机、退下/插话、TTS 队列、AEC 采集与 helper 自动发送路径（见调研 §1）；当前包的 `dist/host/index.js`、`dist/voice/child.js` 仍保留它们，最小改法是在原状态机上加独立 `voiceChatActive` 门与豆包 ASR/TTS 后端，而不是从零造另一套。
- 语音最终文字仍经 `acceptVoicePrompt → composeSend → api.send` 进入当前**参谋长会话**；不新建另一条隐式会话通道，不绕过工具权限。
- 开始不需要唤醒词；关闭时只能由按钮/热键/Esc/「退下吧」/空闲计时/错误结束，不再监听「你好大肥鱼」。
- 全双工细节：TTS 播报期间是否收音沿用上游回采门控。有 AEC 时可保持麦克风并按原版「插话/退下」规则；无 AEC 的采集在播报时停听，避免把助手自己的声音识别成用户消息。
- 语音会话活跃时，原版“空闲 x 秒自动退回”与「退下吧」仍生效；空闲时长可由后续设置项暴露，P0 先沿用上游默认 30 秒并允许在配置中改（如范围太大可 P0 固定 30 秒，后续加项）。

## 3. 阶段 0：0.5 天协议验证任务书（正式动业务代码前先做）

目的：用最小脚本确认真实账号、真实 CI/网络下两条豆包接口可用，测量延迟与格式，再决定编解码细节和错误控件。**未验证前不写“已接通”**。

### 3.1 前置与密钥使用

1. 用户确认火山引擎「豆包语音」已开通：
   - 豆包流式语音识别模型 2.0：小时版（推荐先试）`volc.seedasr.sauc.duration` 或并发版 `volc.seedasr.sauc.concurrent`，并领取 20 小时试用（以控制台为准）。
   - 豆包语音合成模型 2.0：`seed-tts-2.0`，确认账号可调用及可用音色（计划默认 `zh_female_vv_uranus_bigtts`；以控制台已开通音色为准）。
2. Key 使用**新版控制台 API Key**。协议验证阶段可使用仅本机临时环境变量/一次性探针脚本，禁止写入仓库、文档、聊天或 `.env` 提交件；正式改代码时由设置页输入写入 `ctx.credentials`。
3. 本轮不需要也不得把完整 Key 回显在响应、日志、错误栈或 `X-Tt-Logid` 以外的任何地方；文档只写 `X-Api-Key` 变量名。

### 3.2 探针用例（`tmp/` 本地脚本，不入发布）

| # | 用例 | 输入/动作 | 通过标准（记录实测值，不虚报） |
|---|---|---|---|
| P0-1 | 流式 ASR 正常 | 16k mono s16le 短句（约 2–5 秒），`bigmodel_async`，`X-Api-Resource-Id` 对应已开通版本，`X-Api-Request-Id` UUID、`X-Api-Sequence:-1`，200 ms 分帧，末包结束 | 握手成功；收到最终文本且与音频内容相符；记录首字/终态延迟、`X-Tt-Logid`；确认请求头不含错误/缺失字段 |
| P0-2 | ASR 分句/静音 | 两句话中间停顿 1 秒；仅静音音频 | 能区分两句或按 `definite` 输出；静音不产生非空用户消息；观察 `enable_nonstream` 是否需开启以及末包/延迟差异 |
| P0-3 | ASR 错误 | 故意用错 Key / 错 resource / 超时各一次 | 返回可识别错误码；本地捕获并映射为中文提示，不泄漏 Key；超时能关闭连接并释放资源 |
| P0-4 | 流式 TTS 正常 | `POST /api/v3/tts/unidirectional`，`X-Api-Key`、`X-Api-Resource-Id: seed-tts-2.0`，文本“你能听到我说话吗”，请求 `pcm`/24000 Hz/单声道 | 收到 `code=0` 音频 chunk 直到结束码；PCM 可被本地播放器按 24k s16le 播放；记录首包与总时长、字数/费用提示 |
| P0-5 | TTS 错误/权限 | 错 Key、未开通 TTS 或未购/用尽额度的错误场景 | 页面/脚本显示明确中文权限/计费提示，不静默卡死，不循环重试 |
| P0-6 | 音频管线 | 将真实麦克风 16k Float32 → s16le → 豆包；再测播报时是否被 ASR 回录 | 确认格式转换/分帧无错；有 AEC 的路径在播报时不被回录；无 AEC 时按门控停听 |

**探测结论必须写入本文件追加记录**：实际可用的 ASR resource、TTS 音色/格式、首包延迟、最终文本延迟、末包发送细节、鉴权错误码与需要的控制台开通项。若 TTS 模型/音色不可用，先决定“仅听”降级还是继续用本地/Qwen TTS，不静默变成哑巴语音。

## 4. 最小改造清单（按文件/模块）

> 原则：运行面只有 `dist/` 与 `dist/helper` 是编译产物，根 `lib/`、`index.js`、`client.js` 是源码。以下为**计划改动**，尚未实施；括号就是改动原因与验收点。实际开工时遵循 AGENTS 红线与双树 parity。

### 4.1 新模块（纯逻辑、可单测）

| 新文件 | 职责 | 主要单测 |
|---|---|---|
| `lib/voice/doubao-wire.js` | 豆包协议纯函数：ASR WebSocket 二进制帧头/JSON/audio-only/末包、解析部分与最终结果；识别错误码；`s16le` 转换与 200 ms 分帧 | 帧头/长度/大小端、分帧边界、分号结果、错误响应；不依赖真实网络 |
| `lib/voice/doubao-asr.js` | 一次整句 ASR 会话客户端（WebSocket → 返回最终 text + 延迟 + logid）；读取 Key/Resource 由上层传入，不落盘、不打印 | 用 mock WebSocket 覆盖握手、成功、超时、服务错误、关闭 |
| `lib/voice/doubao-tts.js` | HTTP 单向流式 TTS 客户端：JSON 请求 → 解析 JSONL / base64 PCM chunk → 结束/错误；输出 AudioBuffer 给现有播放器 | 多 chunk 拼接、分包 JSONL、错误码、首包、取消/中断 |
| `lib/voice/voice-chat-state.js` | 独立语音对话模式状态机（active、当前听法/是否播报、按钮/热键切换、Esc/退下结束），与微信注入状态互不影响 | 开始/停止幂等、busy 时切换、失焦、空闲计时、停止清理 |

### 4.2 语音子进程 / 传输面

| 文件 | 改动 | 验收 |
|---|---|---|
| `dist/voice/child.js`（及 bundle 镜像） | `ensureAsr()` 增加云模式：本地 VAD 切出的整句（已有 `{id,samples}` worker 接口）走豆包 ASR worker；`configure` 接收来自 host 的云端配置与非持久化凭据（仅 stdin 内存）；本地 SenseVoice 解码保留为可切换 fallback，不删。TTS 增加豆包后端分支（参考现有 Qwen 流式播放接入） | 单元/集成模拟：整句 PCM → 云 ASR（mock）→ utterance；TTS mock/真实 PCM 播放无爆音；未启用时行为不变 |
| `lib/voice/cloud-worker.mjs` 或替换逻辑 | 建议保留 `decode-worker.mjs` 本地 SenseVoice 原样，新增云 worker 供 child 按 `voice.asrBackend` 选择；不要把真实密钥塞入 workerData 持久日志/argv | 无密钥日志；backend 切换可回滚 |
| `dist/host/index.js`（及 bundle 镜像，若可行） | VoiceController 增加独立 `voiceChatActive` 输入与 `voice-chat-start/stop` 控制；云配置/凭据解析后经 stdin 下发；就绪判断支持云端配置；播放/倾听规则保留原样。若修改编译文件过多，优先把新逻辑放根 `lib/voice` 并从 host 薄接入，避免第二套状态机 | 开始/停止一次只开一路麦克风；原有微信注入不回归；提问卡静音、退下/插话、TTS 停止正常 |

> 编译产物维护策略（开工前确认）：当前仓没有上游 voice 的 TS 构建链。优先小步、可回滚地修改 `dist/voice`/`dist/host` 并在 `bundle-v2` 同步；长期应把上游 voice 包纳入可复现构建，不把直接 patch 当永久方案。

### 4.3 配置、凭据与设置页

| 文件 | 改动 | 验收 |
|---|---|---|
| `lib/config-schema.js` | 新 `voice_chat` volatile 对象（字段见下）；所有字段符合 Schemastery 规则，不把 Key 放 Config | schema selfcheck；Config JSON 不含 Key |
| `index.js` | `apply` 读取/发布非秘密 `voice_chat` 配置给 orb-host/helper；使用 `ctx.credentials` 或提供设置页保存反馈（如状态查询）；不登录/不发网/不改 profile | 启用后配置热更新，不重启也生效；缺失/加载失败不阻断核心工具 |
| `client.js` | 参谋长设置页新增「语音对话」区域：启用/关闭、独立热键（默认 `Ctrl+Alt+V`，可改/可清空）、ASR Resource 选择、TTS 开关/音色/Resource、**API Key 密码框 + 保存按钮 + 状态（已配置/未配置，不回显）**。保存 Key 走 `ctx.remote.credentials.set('DOUBAO_SPEECH_API_KEY', value)`；清除走 `unset`。若缺 `remote.credentials` 则禁用输入并提示 | client 纯函数单测；`remote.credentials.describe` 只显示 `configured`；表单保存不把 Key 写入 settings Config/控制台日志 |
| `dist/helper/assets/{floating.html,floating.css,shell.js}`、`dist/helper/{preload.cjs,lib/main.js}` | 面板新增独立语音对话按钮（与 `#voice-button` 微信按钮分开）；状态 aria/提示（开始/对话中/播报中/结束/错误）；全局热键注册/注销、配置来自 host；热键冲突/注册失败给出提示；不碰现有右 Ctrl/Alt 识别路径 | 点击/热键可开始/停止；微信注入按钮/热键原测试全绿；设置页改热键后生效；失焦/退出清理 |
| `package.json`（及 bundle 镜像） | 如需在 Node 20 上统一 WebSocket，新增直接依赖 `ws`；若确认宿主 Node ≥22 且用全局 WebSocket，可不加。版本/说明后续统一更新 | 依赖/锁文件与加载检查；文档记录 |

建议 `voice_chat` 配置字段（均为非秘密；最终名在实现时统一）：

```js
voice_chat: {
  enabled: false,                    // 独立语音对话总开关（默认关）
  api_key_ref: 'DOUBAO_SPEECH_API_KEY', // 仅引用名；Key 真值在 ctx.credentials
  asr_resource_id: 'volc.seedasr.sauc.duration', // 或 concurrent
  asr_backend: 'doubao',             // 'doubao' | 'local-sensevoice'(fallback)
  tts_enabled: true,
  tts_backend: 'doubao',             // 后续可加 local/qwen
  tts_resource_id: 'seed-tts-2.0',
  tts_speaker: 'zh_female_vv_uranus_bigtts',
  hotkey: 'Ctrl+Alt+V',              // 可空；单键/组合，Electron accelerator 规范
  asr_language: 'zh-CN',
  wake_enabled: false,               // P0 独立模式不启用唤醒词；保留上游扩展位
}
```

> 设置默认值与字段是契约变更，需用户在开工前确认上述字段；不把 `apiKey` 做成 Config 字段（用户“在设置里填写”由设置页 UI + DSH 凭据保存实现）。

### 4.4 语音对话行为规则（继承并限定原版）

1. **开始**：点击独立按钮或按热键，仅当 `voice_chat.enabled && keyConfigured`；未配置时面板提示去设置页，不调用 API。
2. **活跃状态**：进入独立语音对话，麦克风流打开；参谋长空闲时上行识别；参谋长执行/播报时按原版规则（若保留插话，含关键词才打断；否则仅播报/静音；提问卡期间关麦）。
3. **一句落地**：ASR 最终文本 → host 过滤空的/纯标点/回声/退下词 → `voice-prompt` → helper 现有 `acceptVoicePrompt` → `composeSend`/`api.send`；用户消息只出现一次；若当时不可结束（提问卡/停止中/localBusy）丢弃，不上屏。
4. **回答播报**：沿用原版正文队列（途中句丢弃、收尾与提问提示语排队、停止清空）；TTS 后端豆包流式播放，按 `ttsVolume/ttsSpeed`（若 P0 简化只保留默认值则明确写入设置说明）。
5. **结束**：再点按钮/按热键/说退下/Esc/空闲超时/错误 → 停 ASR、取消 TTS 队列、释放或回听按原版；播放结束才结束麦克风；若正在运行任务且来自退下，按原版停轮。
6. **隔离**：右 Ctrl 按住/右 Alt 点按/微信麦克风按钮的行为、注入器队列与测试完全不受新按钮影响；新热键默认避免与右 Ctrl/Alt 和常见粘贴冲突。

## 5. 验收清单（执行后必须逐项留证）

- A. 配置/安全：设置页可填写 Key 并显示已配置；Config/项目文件/日志/helper DOM 均无完整 Key；删除 Key 后语音按钮给出提示；遥测/外发不新增（仅豆包 ASR/TTS）。
- B. 听：正常句、静音、中英混合、两句话、网络断开/超时；最终文本只发送一次；延迟记录；不能识别时给出明确状态而非卡死。
- C. 说：豆包 TTS 首包/结尾、打断/停止、长回答分段播放、执行中播报不阻塞 Agent、提问卡提示语、TTS 权限/欠费错误；无“哑巴语音”静默失败。
- D. 控制：按钮、热键开始/结束、运行中再次触发、失焦/最小化、空闲、退下、插话、提问卡、Esc；开始/停止后 Windows 麦克风指示消失；不卡麦克风。
- E. 回归：`npm.cmd run check`；`npm.cmd run selfcheck`（当前基线 272/272；新增用例必须全绿）；`node devtools/verify-parity.mjs`（注意当前基线已有 `helper/assets/floating.css` diff，需在本次或前置修复后达到 `diff:[]`）；右 Ctrl/Alt/微信注入手动验证不回归。
- F. 真机：必须在当前桌面 DSH 0.3.x + 当前 helper/运行时环境验证（密钥由用户在设置页输入）；测试脚本与日志去敏；不把“单测通过”写成真机全链路已验证。

## 6. 主要风险 / 待验证项

1. **TTS 账号权限**：同一火山 Key 能否调用 `seed-tts-2.0`、可用音色是什么，需要用户控制台确认；未开通时 P0-4/P0-5 先暴露并告知。
2. **真实延迟**：本地 VAD 判停 ~0.5 s + 云端 ASR final + TTS 首包/播放；需 P0 实测，若体验明显慢则调 VAD 静音阈值或升级真流式（第二阶段）。
3. **AEC/回录**：仅 Windows 原生采集有 AEC；无 AEC 时播报停听。真实扬声器环境必须测，不能只靠耳机。
4. **编译产物接缝多**：VoiceController、child、helper 均为吸收的编译文件，缺上游 TS 构建链；改动面大时优先抽到根 `lib/voice` 新模块并保持老代码回退，避免双状态机漂移。
5. **DSH 3.0 兼容**：旧 `VoiceController` 在当前宿主是否完全可用尚未真机验证；如果协议探针通过但旧引擎启动失败，需要先修复宿主适配，再接入豆包。
6. **计费**：ASR 约 1 元/小时（试用 20h）；TTS 后付费 3 元/万字符（2.0；以最新价格页为准）；语音会话闲置自动结束，避免常开计费；不保证官方价格永久不变。

## 7. 建议的开工顺序

1. 用户确认本文 §4.3 的 `voice_chat` 字段与 TTS 选择（豆包 2.0 + 默认音色；是否需要 P0 同步提供音量/语速/空闲时长设置）。
2. 执行 §3 的 0.5 天协议探针，回填实测并确认账号已开 ASR/TTS。
3. 按 §4.1 → §4.2 → §4.3 → §4.4 编码与单测；每个阶段保留旧路径开关回退。
4. 真机由用户在设置页填 Key，按 §5 逐项验收；完成后再更新 README/版本与镜像。

**外部依据**：豆包流式 ASR 官方文档 <https://docs.volcengine.com/docs/doubao-voice/large-model-streaming-automatic-speech-recognition-api-1>；豆包 TTS 2.0 单向流式 HTTP <https://docs.volcengine.com/docs/doubao-voice/unidirectional-streaming-text-to-speech-http>；Seed TTS 3.0 HTTP <https://docs.volcengine.com/docs/doubao-voice/seed-tts-3-0-http-streaming>；价格与试用 <https://docs.volcengine.com/docs/doubao-voice/billing-instructions>、<https://docs.volcengine.com/docs/doubao-voice/billing-overview>（抓取 2026-12-26）。DSH 凭据读写接口：`@deepseek-ai/dsh-api-settings-controller`（提供 `ctx.remote.credentials`；`set`/`unset`/`describe`），实现前以当前安装版本为准。
