import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  VOICE_AUTO_LONG_REPLY_CHARS,
  VOICE_AUTO_COLLAPSE_MS,
  voiceReplyCharCount,
  shouldAutoShowVoiceReply,
  stepVoiceAutoIdle,
} from '../lib/voice-display.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const read = (rel) => readFileSync(path.join(root, rel), 'utf8')

test('voice reply length: 45 non-whitespace chars stays collapsed, 46 opens panel', () => {
  assert.equal(VOICE_AUTO_LONG_REPLY_CHARS, 45)
  assert.equal(VOICE_AUTO_COLLAPSE_MS, 3000)
  assert.equal(voiceReplyCharCount('你好 世界\n！'), 5)
  assert.equal(voiceReplyCharCount(''), 0)
  assert.equal(voiceReplyCharCount(null), 0)
  const base = { chatActive: true, ttsOn: true, autoPanel: false, autoSuppress: false, collapsed: true }
  assert.equal(shouldAutoShowVoiceReply({ ...base, text: '字'.repeat(45) }), false)
  assert.equal(shouldAutoShowVoiceReply({ ...base, text: '字'.repeat(45) + ' ' }), false)
  assert.equal(shouldAutoShowVoiceReply({ ...base, text: '字'.repeat(46) }), true)
  assert.equal(shouldAutoShowVoiceReply({ ...base, text: '字'.repeat(80), collapsed: false }), false, 'manual expanded window is not hijacked')
  assert.equal(shouldAutoShowVoiceReply({ ...base, text: '字'.repeat(80), autoPanel: true }), false)
  assert.equal(shouldAutoShowVoiceReply({ ...base, text: '字'.repeat(80), autoSuppress: true }), false)
  assert.equal(shouldAutoShowVoiceReply({ ...base, text: '字'.repeat(80), chatActive: false }), false)
  assert.equal(shouldAutoShowVoiceReply({ ...base, text: '字'.repeat(80), ttsOn: false }), false)
})

test('auto panel idle timer waits 3s; busy/agent wait/VAD speech resets countdown and keeps panel', () => {
  assert.deepEqual(stepVoiceAutoIdle({ autoPanel: false, busy: false, idleSince: undefined, now: 0 }), { idleSince: undefined, hide: false })
  assert.deepEqual(stepVoiceAutoIdle({ autoPanel: true, busy: false, idleSince: undefined, now: 1000 }), { idleSince: 1000, hide: false })
  assert.deepEqual(stepVoiceAutoIdle({ autoPanel: true, busy: false, idleSince: 1000, now: 3999 }), { idleSince: 1000, hide: false })
  assert.deepEqual(stepVoiceAutoIdle({ autoPanel: true, busy: false, idleSince: 1000, now: 4000 }), { idleSince: 1000, hide: true })
  // AI thinking / playback / stopping / user speech starts inside the 3s window: reset countdown.
  for (const busy of [true]) {
    assert.deepEqual(stepVoiceAutoIdle({ autoPanel: true, busy, idleSince: 1000, now: 3500 }), { idleSince: undefined, hide: false })
  }
  // After speech/playback ends, a fresh 3s wait begins from current time, never from the old stamp.
  assert.deepEqual(stepVoiceAutoIdle({ autoPanel: true, busy: false, idleSince: undefined, now: 5000 }), { idleSince: 5000, hide: false })
  assert.deepEqual(stepVoiceAutoIdle({ autoPanel: true, busy: false, idleSince: 5000, now: 7999 }), { idleSince: 5000, hide: false })
  assert.deepEqual(stepVoiceAutoIdle({ autoPanel: true, busy: false, idleSince: 5000, now: 8000 }), { idleSince: 5000, hide: true })
})

test('host wires auto display to long replies, 3s silence, barge-in hold, and manual-collapse suppression', () => {
  const host = read('dist/host/index.js')
  assert.ok(host.includes('shouldAutoShowVoiceReply, stepVoiceAutoIdle, voiceReplyCharCount'))
  assert.ok(host.includes('this.maybeAutoShowLongReply(text);'))
  assert.ok(host.includes('this.syncVoiceAutoPanel(this.options.now());'))
  assert.ok(host.includes('const busy = this.agentBusy === true || this.speechOpen === true || this.questionOpen === true || this.stopping === true || playbackBusy(this.queue);'))
  assert.ok(host.includes('this.autoIdleSince = step.idleSince;'))
  assert.ok(host.includes('if (step.hide) this.resetVoiceAutoPanel("silence3s", false, true);'))
  assert.ok(host.includes('type: "voice-chat-display", panel: true, reason'))
  assert.ok(host.includes('type: "voice-chat-display", panel: false, reason'))
  assert.ok(host.includes('this.resetVoiceAutoPanel("wake", false, true);'))
  assert.ok(host.includes('this.resetVoiceAutoPanel("inactive", false, true);'))
  assert.ok(host.includes('this.voice.resetVoiceAutoPanel("manual-collapse", true, false);'))
  assert.ok(host.includes('isCollapsed: () => this.voiceChatState?.collapsed !== false'))
  assert.ok(host.includes('panel: this.voice.autoPanelShown() === true'))
  // Speech / playback / agent-start paths all call poll(), re-evaluating auto panel busy state.
  const poll = host.slice(host.indexOf('poll() {'), host.indexOf('poll() {') + 260)
  assert.ok(poll.includes('this.syncVoiceAutoPanel'))
})

test('helper only auto-expands for explicit long-reply display and ignores voice-hold otherwise', () => {
  const shell = read('dist/helper/assets/shell.js')
  assert.ok(shell.includes('let voiceChatAutoPanel = false'))
  assert.ok(shell.includes('function applyVoiceChatDisplay(state)'))
  assert.ok(shell.includes('function collapseVoiceChatAutoPanel(reason ='))
  assert.ok(shell.includes('if (voiceChatAutoPanel) void setExpanded(true)'))
  assert.ok(shell.includes('if (voiceChatWanted && voiceChatAutoPanel) return'))
  assert.ok(shell.includes('api.onVoiceChatDisplay?.((state) => { applyVoiceChatDisplay(state) })'))
  assert.ok(shell.includes('if (!active && wasAuto) collapseVoiceChatAutoPanel(\'voice-inactive\')'))
  assert.ok(shell.includes("if (wasAuto || (!voiceChatWanted && reason !== 'sync' && reason !== 'wake'))"))
  const main = read('dist/helper/lib/main.js')
  assert.ok(main.includes('if (record.type === "voice-chat-display")'))
  assert.ok(main.includes('win.webContents.send("orb:voice-chat-display",'))
  const preload = read('dist/helper/preload.cjs')
  assert.ok(preload.includes('onVoiceChatDisplay(callback)'))
  assert.ok(preload.includes("ipcRenderer.on('orb:voice-chat-display'"))
})

test('collapsed-ball Alt toggle fires on press edge with faster polling; expanded panel keeps original gesture', () => {
  const main = read('dist/helper/lib/main.js')
  assert.ok(main.includes('const collapsedAlt = lastViewExpanded === false;'))
  assert.ok(main.includes('if (alt && !altDown) {'))
  assert.ok(main.includes('if (collapsedAlt) {'))
  assert.ok(main.includes('win.webContents.send("orb:voice-hotkey", { key: "alt", down: true });'))
  assert.ok(main.includes('if (!alt && altDown && !collapsedAlt) {'))
  assert.ok(main.includes('rightAltState & 1'))
  assert.ok(main.includes('leftAltState & 1'))
  assert.ok(main.includes('void GetAsyncKeyState(VK_LMENU);'))
  assert.ok(main.includes('}, 15);'))
  const shell = read('dist/helper/assets/shell.js')
  assert.ok(shell.includes("if (payload.key === 'alt' && payload.down === true && !expanded) {"))
  assert.ok(shell.includes("void toggleVoiceChat('alt')"))
})

test('non-helper orb routes resolve connection via ctx.get to avoid Cordis inject 500', () => {
  const host = read('dist/host/index.js')
  const start = host.indexOf('function rejectionStatus(ctx, req) {')
  const end = host.indexOf('function selectionFrom(', start)
  const fn = host.slice(start, end)
  assert.ok(fn.includes('ctx.get("connection")'))
  assert.ok(fn.includes('connection.admit(req)'))
  assert.ok(!fn.includes('ctx.connection.admit'))
  assert.ok(!fn.includes('ctx.connection.isAuthenticated'))
  assert.ok(host.includes('kws test route GET state activeParam='))
  // ctx.get returns a traceable proxy: Connection.admit reads this.authentication,
  // so the orb-host fiber must inject the nested authentication service too.
  const orb = host.slice(host.lastIndexOf('const inject = ['))
  const list = orb.slice(0, orb.indexOf('];'))
  assert.ok(list.includes('"connection.authentication"'))
  assert.ok(list.includes('"connection"'))
})
