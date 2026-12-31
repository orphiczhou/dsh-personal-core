import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'
import { CHIEF_STYLE_BLOCK, buildChiefStyleBlock } from '../lib/persona.js'
import {
  DOUBAO_ASR_ENDPOINT, DOUBAO_ASR_UPLOAD_INTERVAL_MS, buildAsrRequestConfig, tidyTranscript,
} from '../dist/voice/doubao-decode-worker.mjs'
import { DEFAULT_VOICE_CHAT, WAKE_THRESHOLD_MIN, WAKE_THRESHOLD_MAX, normalizeVoiceChat } from '../lib/voice-chat-config.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8')
const CONFIG = { assistant_workspace: 'D:\\DSH助理', identity_scope: 'assistant' }

function contextWith(cwd, agentPreset) {
  return { agent: { session: { header: { id: 'chief-style-session', cwd, ...(agentPreset ? { agentPreset } : {}) } } } }
}

function extractFunction(source, name) {
  const start = source.indexOf(`function ${name}(`)
  assert.ok(start >= 0, `missing function ${name}`)
  let depth = 0
  let seen = false
  for (let i = start; i < source.length; i += 1) {
    const ch = source[i]
    if (ch === '{') { depth += 1; seen = true } else if (ch === '}') {
      depth -= 1
      if (seen && depth === 0) return source.slice(start, i + 1)
    }
  }
  throw new Error(`unterminated function ${name}`)
}

function loadVoicePure() {
  const source = read('dist/host/index.js')
  const names = ['hasWakeWord', 'transcribing', 'stepIdle', 'listenMode', 'holdsDevice']
  const sandbox = {}
  vm.runInNewContext(`${names.map((n) => extractFunction(source, n)).join('\n')}
    globalThis.pure = { stepIdle, listenMode, holdsDevice }`, sandbox, { filename: 'host-voice-pure.js' })
  return sandbox.pure
}

test('chief style block: inject for chief preset in any workspace, stays concise and scheduling-first', () => {
  const preset = contextWith('D:\\别的目录', 'chief')
  const block = buildChiefStyleBlock(preset, CONFIG, 'C:\\nonexistent-home')
  assert.equal(block, CHIEF_STYLE_BLOCK)
  for (const marker of [
    '参谋长回复规约（最高优先级；硬上限不可突破）', '用户唯一对外界面', '经理、team leader、子会话的回报不得原文转发',
    '硬上限：整条回复 ≤3 句、约 120 字', '最多说 3 件事', '无论用户问多少项目、多少人、多少条回报，都不许加长',
    '结论可兼作第一件事', '先一句结论，再按需列最多 2 条重点', '给人看的附件/简报必须是单文件交互式 HTML',
    '不能用 MD 代替', '沿用 `html-explainer` 技能与既有案例风格并优化', 'HTML 必须派子会话完成',
    '参谋长验收 HTML 真实存在且合格后再发链接', '同主题 MD 只用于记录备案、事实源、明细和 agent 会话交互',
    '主链接必须是 HTML', '回复最多附 1–2 个文件链接', '标准 Markdown', '[简短名称](D:/绝对路径/文件名.html)',
    '不加尖括号', '不放反引号或代码块', '发链接前先确认文件已真实存在或刚刚写入成功', '不编造路径',
    '不用表格或步骤清单撑场面', '项目进展', '工作区根会话', '不寒暄', '参谋长', '大肥鱼', '狗头参谋',
  ]) {
    assert.ok(block.includes(marker), `missing style marker: ${marker}`)
  }
  const ordinary = contextWith('D:\\别的目录', 'default')
  assert.equal(buildChiefStyleBlock(ordinary, CONFIG, 'C:\\nonexistent-home'), '')
})

test('chief style block: also applies to assistant workspace regardless of preset', () => {
  const block = buildChiefStyleBlock(contextWith('d:\\dsh助理', 'default'), CONFIG, 'C:\\nonexistent-home')
  assert.equal(block, CHIEF_STYLE_BLOCK)
})

test('listen mode: collapsed chatActive keeps command awake without pin, busy + AEC enters barge-in', () => {
  const { listenMode, holdsDevice, stepIdle } = loadVoicePure()
  const base = {
    pinned: false, chatActive: false, agentBusy: false, bodyBusy: false, translationBusy: false,
    translationQuiet: false, questionOpen: false, localBusy: false, stopping: false,
    wakeEnabled: true, commandEnabled: true, interjectEnabled: true, echoCancel: true, micOpen: true,
    wakeWords: ['参谋长', '大肥鱼', '狗头参谋'], wakeModel: true, asrModel: true,
  }
  assert.equal(listenMode(base), 'wake')
  assert.equal(listenMode({ ...base, chatActive: true }), 'command')
  assert.equal(listenMode({ ...base, chatActive: true, agentBusy: true }), 'interject')
  assert.equal(listenMode({ ...base, chatActive: true, bodyBusy: true }), 'interject')
  assert.equal(listenMode({ ...base, chatActive: true, bodyBusy: true, echoCancel: false }), 'off')
  assert.equal(listenMode({ ...base, chatActive: true, questionOpen: true }), 'off')
  assert.equal(listenMode({ ...base, pinned: true, chatActive: false, wakeEnabled: false }), 'off')
  // Stale pin replay must not disable the collapsed ball's local wake listener.
  assert.equal(listenMode({ ...base, pinned: true, chatActive: false, wakeEnabled: true }), 'wake')
  assert.equal(holdsDevice({ ...base, pinned: false, chatActive: true }), true)
  assert.equal(holdsDevice({ ...base, pinned: true, chatActive: false, wakeEnabled: false }), false)
  assert.equal(stepIdle({ startedAt: 1 }, { pinned: true, chatActive: true, now: 100000, idleMs: 10 }).unpin, false)
  assert.equal(stepIdle({ startedAt: 1 }, { pinned: true, chatActive: false, now: 100000, idleMs: 10 }).unpin, true)
})

test('voice barge-in and wake wiring: plain speech interrupts, wake never pins, host exposes toggle', () => {
  const host = read('dist/host/index.js')
  assert.ok(host.includes('const explicitInterject = isInterject(spoken, settings.interjectKeyword);'))
  assert.ok(host.includes('if (keyword || settings.bargeInAny === true || explicitInterject) return this.interject(spoken);'))
  assert.ok(host.includes('bargeInAny: true'))
  assert.ok(host.includes('wakeWords: ["参谋长", "大肥鱼", "狗头参谋"]'))
  assert.ok(host.includes('wakeEnabled: collapsed'))
  assert.match(host, /onWake\(\) \{[\s\S]{0,700}this\.chatActive = true[\s\S]{0,500}voice-chat-state[\s\S]{0,500}active: true, source: "wake"/)
  assert.ok(!/onWake\(\) \{[\s\S]{0,700}this\.pinned = true/.test(host), 'wake must not pin/expand the ball')
  assert.ok(host.includes('record.type === "voice-chat-toggle"'))
  assert.ok(host.includes('record.type === "view-state"'))
  assert.ok(host.includes('this.options.command(spoken)'))
  assert.ok(host.includes('voice-chat command submit chars='))
  assert.ok(host.includes('this.onPrompt(text).catch'))
  assert.ok(host.includes('return this.chatActive === true && ttsReady(this.settings(), this.options.presence().tts);'))
  assert.ok(host.includes('this.apply({ type: "enabled", enabled });'))
  const shell = read('dist/helper/assets/shell.js')
  assert.ok(shell.includes('api.onVoiceHotkey'))
  assert.ok(shell.includes("payload.key === 'alt' && payload.down === true && !expanded"))
  assert.ok(shell.includes('api.voiceChatToggle(reason)'))
  assert.ok(shell.includes('api.reportViewState({ expanded })'))
  assert.ok(shell.includes('api.onVoiceChatState?.((state) => { applyHostVoiceChatState(state) })'))
  const main = read('dist/helper/lib/main.js')
  assert.ok(main.includes('ipcMain.on("orb:view-state"'))
  assert.ok(main.includes('ipcMain.on("orb:voice-chat-toggle"'))
  assert.ok(main.includes('win.webContents.send("orb:voice-chat-state"'))
  assert.ok(main.includes('const collapsedAlt = lastViewExpanded === false;'))
  assert.ok(main.includes('const VK_LMENU = 164;'))
  assert.ok(main.includes('const leftAlt = collapsedAlt &&'))
  const preload = read('dist/helper/preload.cjs')
  for (const fn of ['reportViewState', 'voiceChatToggle', 'onVoiceChatState']) assert.ok(preload.includes(`${fn}(`), `missing preload ${fn}`)
})

test('expanded voice-chat button geometry mirrors mic and stop composer tiles', () => {
  const css = read('dist/helper/assets/floating.css')
  const block = css.slice(css.lastIndexOf('/* P8:'))
  assert.ok(block.includes('#composer #voice-chat-button {'))
  assert.ok(block.includes('left: calc(var(--voice-size, var(--ball)) + 6px);'))
  assert.ok(block.includes('width: var(--voice-size, var(--ball));'))
  assert.ok(block.includes('height: var(--voice-size, var(--ball));'))
  assert.ok(block.includes('top: 0;'))
  assert.ok(block.includes('#composer #voice-chat-button svg'))
  assert.ok(block.includes('padding-left: calc(var(--voice-size, var(--ball)) * 2 + 18px);'))
})

test('voice-chat state lights an animated circular ring around the ball', () => {
  const shell = read('dist/helper/assets/shell.js')
  assert.ok(shell.includes("document.body.classList.toggle('voice-chat-active', voiceChatWanted)"))
  const css = read('dist/helper/assets/floating.css')
  const block = css.slice(css.lastIndexOf('/* P9:'))
  assert.ok(block.includes('body.voice-chat-active #ball::after'))
  assert.ok(block.includes('conic-gradient('))
  assert.ok(block.includes('padding: 4px;'))
  assert.ok(block.includes('border-radius: 50%;'))
  assert.ok(block.includes('@keyframes voice-chat-ring'))
  assert.ok(block.includes('prefers-reduced-motion'))
})

test('ASR request uses streaming-input endpoint and sentence-friendly options', () => {
  assert.equal(DOUBAO_ASR_ENDPOINT, 'wss://openspeech.bytedance.com/api/v3/sauc/bigmodel_nostream')
  assert.equal(DOUBAO_ASR_UPLOAD_INTERVAL_MS, 20)
  const cfg = buildAsrRequestConfig()
  assert.equal(cfg.model_name, 'bigmodel')
  assert.equal(cfg.enable_punc, true)
  assert.equal(cfg.enable_itn, true)
  assert.equal(cfg.enable_ddc, true)
  assert.equal(cfg.result_type, 'full')
  assert.equal(cfg.enable_nonstream, false)
  const ctx = JSON.parse(cfg.context)
  for (const word of ['参谋长', '大肥鱼', '狗头参谋', '根会话']) {
    assert.ok(ctx.hotwords.some((item) => item.word === word), `missing hotword ${word}`)
  }
})

test('ASR transcript tidy removes boundary artifacts without rewriting words', () => {
  assert.equal(tidyTranscript('进展 阻塞和下一步，  好的。'), '进展，阻塞和下一步，好的。')
  assert.equal(tidyTranscript('  你好， 世界。\n 下一句！ '), '你好，世界。下一句！')
  assert.equal(tidyTranscript('使用 DSH voice chat， 版本 2.0。'), '使用 DSH voice chat，版本 2.0。')
  assert.equal(tidyTranscript(undefined), '')
})

test('barge-in keeps active conversation and recovers listening after failed preempt', () => {
  const host = read('dist/host/index.js')
  const roleStart = host.indexOf('var VoiceController = class {')
  assert.ok(roleStart >= 0)
  const roleEnd = host.indexOf('function stepOf(', roleStart)
  assert.ok(roleEnd > roleStart)
  const role = host.slice(roleStart, roleEnd)
  const interject = role.slice(role.indexOf('\tinterject(text) {'), role.indexOf('\tresumeAfterInterjectFailure()'))
  assert.ok(interject.length > 0)
  assert.ok(!interject.includes('this.chatActive = false'), 'barge-in must not turn off chat mode')
  assert.ok(interject.includes('this.options.interject?.(text)'))
  assert.ok(role.includes('resumeAfterInterjectFailure()'))
  assert.ok(host.includes('this.onInterject(text).catch((error) =>'))
  assert.ok(host.includes('this.voice?.resumeAfterInterjectFailure();'))
})

test('voice-chat turns never auto-expand or deactivate chat; explicit expand keeps speaking', () => {
  const host = read('dist/host/index.js')
  const setViewStart = host.indexOf('\tsetViewExpanded(expanded) {')
  assert.ok(setViewStart > 0)
  const setView = host.slice(setViewStart, setViewStart + 700)
  assert.ok(setView.includes('this.voiceChatState.collapsed = collapsed'))
  assert.ok(!setView.includes('setChatActive(false'), 'expanding the panel must not end voice chat')
  const shell = read('dist/helper/assets/shell.js')
  assert.ok(shell.includes('if (!voiceChatWanted) void showWorkPanel()'), 'turn start must not force-expand active voice chat')
  const expandStart = shell.indexOf('async function setExpanded(next, force = false) {')
  const expandEnd = shell.indexOf('function scheduleCollapse()', expandStart)
  const expand = shell.slice(expandStart, expandEnd)
  assert.ok(expand.includes('reportViewState()'))
  assert.ok(!expand.includes('voiceChatWanted = false'), 'expanding must not cancel active voice chat')
})

test('local wake words have balanced per-keyword thresholds', () => {
  const child = read('dist/voice/child.js')
  assert.ok(child.includes('const WAKE_WORD_THRESHOLDS = {'))
  assert.match(child, /"参谋长": \.12/)
  assert.match(child, /"大肥鱼": \.10/)
  assert.match(child, /"狗头参谋": \.26/)
  assert.ok(child.includes('` #${threshold}`'))
  assert.ok(child.includes('tokenizeKeyword(text, ctx, text, wakeThresholdFor(text, settings))'))
  assert.ok(child.includes('const WAKE_WORD_KEYS = {'))
  assert.ok(child.includes('kws wake label='))
})

test('ball click toggles even after hover-expand and suppresses hover reopen after collapse', () => {
  const shell = read('dist/helper/assets/shell.js')
  const start = shell.indexOf("ball.addEventListener('pointerup'")
  const end = shell.indexOf("ball.addEventListener('pointercancel'", start)
  const pointerup = shell.slice(start, end)
  // No sticky-pin branch that turns the first click on an already-expanded hover panel into a no-op.
  assert.ok(!pointerup.includes('if (!pinned) {'))
  assert.ok(pointerup.includes('if (expanded) {'))
  assert.ok(pointerup.includes('hoverExpandBlockedUntil = Date.now() + 650'))
  assert.ok(pointerup.includes('suppressExpand = true'))
  assert.ok(pointerup.includes('if (pinned || userPinned) assignPinned(false, true)'))
  assert.ok(pointerup.includes('void setExpanded(false, true)'))
  assert.ok(pointerup.includes('await setExpanded(true)'))
  const syncStart = shell.indexOf('function syncExpand(event)')
  const sync = shell.slice(syncStart, syncStart + 500)
  assert.ok(sync.includes('if (Date.now() < hoverExpandBlockedUntil) return'))
  const mouseStart = shell.indexOf("ball.addEventListener('mouseenter'")
  const mouse = shell.slice(mouseStart, mouseStart + 450)
  assert.ok(mouse.includes('if (Date.now() < hoverExpandBlockedUntil) return'))
})

test('wake thresholds are configurable, clamped, and passed from config through host to child KWS', () => {
  assert.equal(WAKE_THRESHOLD_MIN, 0.05)
  assert.equal(WAKE_THRESHOLD_MAX, 0.9)
  assert.deepEqual(DEFAULT_VOICE_CHAT.wake_thresholds, { canmou: 0.12, dafeiyu: 0.1, goutou: 0.26 })
  assert.deepEqual(normalizeVoiceChat({ wake_thresholds: { dafeiyu: 0.31, canmou: 0.4, goutou: 0.2 } }).wake_thresholds, {
    canmou: 0.4, dafeiyu: 0.31, goutou: 0.2,
  })
  const schema = read('lib/config-schema.js')
  assert.ok(schema.includes('wake_thresholds: z.object({'))
  assert.ok(schema.includes('z.number().step(0.01).min(0.05).max(0.9).default(0.12)'))
  assert.ok(schema.includes('z.number().step(0.01).min(0.05).max(0.9).default(0.10)'))
  assert.ok(schema.includes('z.number().step(0.01).min(0.05).max(0.9).default(0.26)'))
  const host = read('dist/host/index.js')
  assert.ok(host.includes('fallback: .1'))
  assert.ok(host.includes('fallback: .12'))
  assert.ok(host.includes('fallback: .26'))
  assert.ok(host.includes('wakeThresholds: rt.wake_thresholds'))
  assert.ok(host.includes('if (this.kwsTestActive === true && presence.wake) return true;'))
  assert.ok(host.includes('kwsTest: this.kwsTestActive === true'))
  assert.ok(host.includes('if (type === "kws-test" && typeof record?.label === "string")'))
  assert.ok(host.includes('onKwsTestHit(label)'))
  assert.ok(host.includes('path === `${PREFIX}/voice-chat/kws-test`'))
  assert.ok(host.includes('deps.control.setKwsTest?.(body.active)'))
  assert.ok(host.includes('const activeParam = url.searchParams.get("active")'))
  assert.ok(host.includes('kws test route GET active='))
  assert.ok(host.includes('this.armKwsTestTimer()'))
  const child = read('dist/voice/child.js')
  assert.ok(child.includes('function wakeThresholdFor(word, settings)'))
  assert.ok(child.includes('keywordLines(settings.wakeWords, ctx, settings)'))
  assert.ok(child.includes('if (this.kwsTest === true) continue;'))
  assert.ok(child.includes('type: "kws-test"'))
  assert.ok(child.includes('testLabel'))
  assert.ok(child.includes('!(lines.length > 0 && wakeWords.includes(keyword))'), 'duplicate interject line for 大肥鱼 must be skipped')
})

test('settings UI exposes wake sliders and live KWS test lamps through the test route', () => {
  const client = read('client.js')
  assert.ok(client.includes('function WakeThresholdPanel(props)'))
  assert.ok(client.includes('function WakeKeywordTestPanel(props)'))
  assert.ok(client.includes("type: 'range'"))
  assert.ok(client.includes("'data-pc-threshold': item.key"))
  assert.ok(client.includes("data-pc-action': 'toggle-kws-test'"))
  assert.ok(client.includes("data-pc-action': 'reset-wake-thresholds'"))
  assert.ok(client.includes("const KWS_TEST_URL = '/.dsh-orb/voice-chat/kws-test'"))
  assert.ok(client.includes('pc-kws-lamp is-lit'))
  assert.ok(client.includes('data-lit'))
  assert.ok(client.includes('setTimeout(() => { void poll() }, 260)'))
  assert.ok(client.includes("request({ active: '1' })"))
  assert.ok(client.includes("request({ active: '0' })"))
  assert.ok(client.includes("method: 'GET'"))
  assert.ok(client.includes('data-kws-test-active'))
  assert.ok(client.includes('pc-kws-test is-active'))
  assert.ok(client.includes('h(WakeThresholdPanel, {'))
  assert.ok(client.includes('h(WakeKeywordTestPanel, { disabled: busy })'))
  assert.ok(client.includes('pc-kws-lamp.is-lit'))
  assert.ok(client.includes('pc-kws-lamp-pulse'))
})

test('wake conversation ignores a helper voice-chat toggle immediately after turn start and logs its reason', () => {
  const host = read('dist/host/index.js')
  assert.ok(host.includes('turnStartedAt = 0;'))
  assert.ok(host.includes('this.turnStartedAt = Date.now();'))
  assert.ok(host.includes('voice-chat helper toggle ignored reason='))
  assert.ok(host.includes('turnAgeMs < 450'))
  assert.ok(host.includes('this.toggleVoiceChat("helper");'))
  const shell = read('dist/helper/assets/shell.js')
  assert.ok(shell.includes("async function toggleVoiceChat(reason = 'button')"))
  assert.ok(shell.includes("toggleVoiceChat('button')"))
  assert.ok(shell.includes("toggleVoiceChat('alt')"))
  assert.ok(shell.includes("toggleVoiceChat('global-shortcut')"))
  assert.ok(shell.includes("api.voiceChatToggle?.('alt')"))
  const preload = read('dist/helper/preload.cjs')
  assert.ok(preload.includes('voiceChatToggle(reason)'))
  assert.ok(preload.includes("ipcRenderer.send('orb:voice-chat-toggle', typeof reason === 'string' ? reason : 'unknown')"))
  const helperMain = read('dist/helper/lib/main.js')
  assert.ok(helperMain.includes('win.webContents.send("orb:voice-chat-toggle", "global-shortcut")'))
  assert.ok(helperMain.includes('ipcMain.on("orb:voice-chat-toggle", (event, reason) => {'))
  assert.ok(helperMain.includes('reason: typeof reason === "string" ? reason : "unknown"'))
})

test('KWS test route returns structured errors and logs stack for diagnostics', () => {
  const host = read('dist/host/index.js')
  assert.ok(host.includes('kws test route GET error:'))
  assert.ok(host.includes('route failed ${req.method} ${req.url}:'))
  assert.ok(host.includes('本地唤醒测试路由错误：'))
  assert.ok(host.includes('kwsTestState() {'))
  assert.ok(host.includes('if (!this.kwsTest || typeof this.kwsTest !== "object")'))
})
