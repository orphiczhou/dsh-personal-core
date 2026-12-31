import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'
import {
  DEFAULT_VOICE_CHAT, VOICE_CHAT_CREDENTIALS, normalizeVoiceChat,
  writeVoiceChatRuntime, readVoiceChatRuntime, plainCredentialToken, voiceChatRuntimePath,
} from '../lib/voice-chat-config.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function loadClientPure() {
  const source = fs.readFileSync(path.join(root, 'client.js'), 'utf8')
  let exported
  const sandbox = {
    window: { __ModuleLoader__: { load(def) {
      const module = { exports: {} }
      const React = { createElement() { return null }, useState() {}, useEffect() {} }
      def.factory((name) => {
        if (name === 'react') return React
        throw new Error('unexpected require: ' + name)
      })
      // The loader mutates module.exports in the factory; the returned object is the pure surface.
      void module
      exported = def.__testExports
    } } },
  }
  // Loader callback only registers the factory; evaluate it explicitly to expose __pc.
  let factory
  sandbox.window.__ModuleLoader__.load = (def) => { factory = def.factory }
  vm.runInNewContext(source, sandbox, { filename: 'client.js' })
  assert.equal(typeof factory, 'function')
  const module = { exports: {} }
  factory((name) => {
    if (name === 'react') return { createElement() { return null }, useState() {}, useEffect() {} }
    throw new Error('unexpected require: ' + name)
  })
  const code = source.slice(source.indexOf('const module = { exports: {} }'), source.indexOf('const React = require'))
  assert.ok(code.length >= 0)
  // The factory closes over its own module, so expose __pc through a second minimal loader wrapper.
  const wrapped = source.replace('factory: (require) => {', 'factory: (require, __capture) => {')
    .replace('    const module = { exports: {} }', '    const module = { exports: {} }; __capture(module)')
  let captured
  const s2 = { window: { __ModuleLoader__: { load(def) {
    def.factory((name) => {
      if (name === 'react') return { createElement() { return null }, useState() {}, useEffect() {} }
      throw new Error('unexpected require: ' + name)
    }, (m) => { captured = m })
  } } } }
  vm.runInNewContext(wrapped, s2, { filename: 'client.js' })
  return captured.exports.__pc
}

test('voice_chat normalize: defaults, auth modes, digit ids, hotkey', () => {
  assert.deepEqual(normalizeVoiceChat(undefined), DEFAULT_VOICE_CHAT)
  const v = normalizeVoiceChat({
    enabled: true, auth_mode: 'api_key', asr_app_id: '12a34', tts_app_id: ' 56-78 ',
    asr_resource_id: 'volc.seedasr.sauc.concurrent', tts_enabled: false,
    tts_voice: ' custom_voice\u0000 ', hotkey: '  Ctrl+Alt+V\u0001 ',
  })
  assert.equal(v.enabled, true)
  assert.equal(v.auth_mode, 'api_key')
  assert.equal(v.asr_app_id, '1234')
  assert.equal(v.tts_app_id, '5678')
  assert.equal(v.asr_resource_id, 'volc.seedasr.sauc.concurrent')
  assert.equal(v.tts_enabled, false)
  assert.equal(v.tts_voice, 'custom_voice')
  assert.equal(v.hotkey, 'Ctrl+Alt+V')
  assert.equal(normalizeVoiceChat({ auth_mode: 'other', asr_resource_id: 'evil' }).auth_mode, 'legacy')
  assert.equal(normalizeVoiceChat({ hotkey: '' }).hotkey, '')
  assert.deepEqual(normalizeVoiceChat({}).wake_thresholds, { canmou: 0.12, dafeiyu: 0.1, goutou: 0.26 })
  assert.deepEqual(normalizeVoiceChat({ wake_thresholds: { canmou: 0.01, dafeiyu: 2, goutou: 'x' } }).wake_thresholds, { canmou: 0.05, dafeiyu: 0.9, goutou: 0.26 })
  assert.deepEqual(normalizeVoiceChat({ wake_thresholds: { canmou: 0.234, dafeiyu: 0.126, goutou: 0.6 } }).wake_thresholds, { canmou: 0.23, dafeiyu: 0.13, goutou: 0.6 })
  // docs/43 连续语音合并默认开启，范围收敛且 max >= quiet。
  const dm = normalizeVoiceChat(undefined)
  assert.equal(dm.merge_enabled, true)
  assert.equal(dm.merge_quiet_ms, 1000)
  assert.equal(dm.merge_max_ms, 9000)
  assert.equal(dm.merge_max_chars, 600)
  const mm = normalizeVoiceChat({
    merge_enabled: false, merge_quiet_ms: 100, merge_max_ms: 99999, merge_max_chars: 5,
  })
  assert.equal(mm.merge_enabled, false)
  assert.equal(mm.merge_quiet_ms, 300)
  assert.equal(mm.merge_max_ms, 30000)
  assert.equal(mm.merge_max_chars, 50)
  const mq = normalizeVoiceChat({ merge_quiet_ms: 5000, merge_max_ms: 2000, merge_max_chars: 'x' })
  assert.equal(mq.merge_quiet_ms, 5000)
  assert.equal(mq.merge_max_ms, 5000, 'max_ms 自动不小于 quiet_ms')
  assert.equal(mq.merge_max_chars, 600)
})

test('voice_chat runtime view contains no credentials and round-trips safely', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pc-voice-'))
  try {
    const value = writeVoiceChatRuntime(dir, {
      enabled: true, auth_mode: 'legacy', asr_app_id: '111', tts_app_id: '222',
      hotkey: 'CommandOrControl+Alt+V', apiKey: 'SECRET_SHOULD_NOT_BE_WRITTEN', accessKey: 'SECRET2',
    })
    const disk = fs.readFileSync(voiceChatRuntimePath(dir), 'utf8')
    assert.equal(disk.includes('SECRET_SHOULD_NOT_BE_WRITTEN'), false)
    assert.equal(disk.includes('SECRET2'), false)
    assert.equal(value.enabled, true)
    assert.equal(readVoiceChatRuntime(dir).asr_app_id, '111')
    assert.equal(readVoiceChatRuntime(dir).hotkey, 'CommandOrControl+Alt+V')
    assert.deepEqual(readVoiceChatRuntime(dir).wake_thresholds, { canmou: 0.12, dafeiyu: 0.1, goutou: 0.26 })
    assert.equal(readVoiceChatRuntime(dir).merge_enabled, true)
    assert.equal(readVoiceChatRuntime(dir).merge_quiet_ms, 1000)
    // 旧 runtime JSON 没有 merge_*：读侧补默认，不要求迁移文件。
    const oldRuntime = JSON.parse(fs.readFileSync(voiceChatRuntimePath(dir), 'utf8'))
    delete oldRuntime.merge_enabled
    delete oldRuntime.merge_quiet_ms
    delete oldRuntime.merge_max_ms
    delete oldRuntime.merge_max_chars
    fs.writeFileSync(voiceChatRuntimePath(dir), JSON.stringify(oldRuntime), 'utf8')
    const migratedRead = readVoiceChatRuntime(dir)
    assert.equal(migratedRead.merge_enabled, true)
    assert.equal(migratedRead.merge_quiet_ms, 1000)
    assert.equal(migratedRead.merge_max_ms, 9000)
    assert.equal(migratedRead.merge_max_chars, 600)
    // Missing or corrupt file falls back safely (enabled=false, no throw).
    fs.writeFileSync(voiceChatRuntimePath(dir), '{broken')
    assert.equal(readVoiceChatRuntime(dir).enabled, false)
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

test('credential refs are valid shell identifiers and token unwrapping is shape tolerant', () => {
  for (const ref of Object.values(VOICE_CHAT_CREDENTIALS)) assert.match(ref, /^[A-Za-z_][A-Za-z0-9_]*$/)
  assert.equal(plainCredentialToken({ value: 'abc' }), 'abc')
  assert.equal(plainCredentialToken('abc'), 'abc')
  assert.equal(plainCredentialToken(undefined), '')
})

test('client form retains voice_chat, saves it, and validates hotkey shape', () => {
  const pc = loadClientPure()
  assert.equal(pc.VOICE_CHAT_DEFAULTS.auth_mode, 'legacy')
  assert.equal(JSON.stringify(pc.VOICE_CHAT_DEFAULTS.wake_thresholds), JSON.stringify({ canmou: 0.12, dafeiyu: 0.1, goutou: 0.26 }))
  assert.equal(pc.WAKE_THRESHOLD_RANGE.min, 0.05)
  assert.equal(pc.WAKE_THRESHOLD_RANGE.max, 0.9)
  assert.equal(pc.WAKE_WORD_CONTROLS.length, 3)
  assert.equal(pc.clampWakeThreshold(0.001, 0.3), 0.05)
  assert.equal(pc.clampWakeThreshold(1.4, 0.3), 0.9)
  assert.equal(pc.clampWakeThreshold('0.2', 0.3), 0.3)
  const form = pc.formFromView({ value: { voice_chat: { enabled: true, auth_mode: 'api_key', hotkey: 'Ctrl+Alt+V' } } })
  assert.equal(form.voice_chat.enabled, true)
  assert.equal(form.voice_chat.auth_mode, 'api_key')
  assert.equal(form.voice_chat.hotkey, 'Ctrl+Alt+V')
  assert.equal(JSON.stringify(form.voice_chat.wake_thresholds), JSON.stringify({ canmou: 0.12, dafeiyu: 0.1, goutou: 0.26 }))
  assert.equal(form.voice_chat.merge_enabled, true)
  assert.equal(form.voice_chat.merge_quiet_ms, 1000)
  assert.equal(form.voice_chat.merge_max_ms, 9000)
  assert.equal(form.voice_chat.merge_max_chars, 600)
  form.voice_chat.wake_thresholds = { canmou: 0.24, dafeiyu: 0.11, goutou: 0.4 }
  assert.equal(pc.validateForm(form).length, 0)
  const ops = pc.buildSaveOps(form)
  const op = ops.find((item) => item.path?.length === 1 && item.path[0] === 'voice_chat')
  assert.ok(op)
  assert.equal(op.value.auth_mode, 'api_key')
  assert.equal(op.value.wake_thresholds.canmou, 0.24)
  assert.equal(op.value.wake_thresholds.dafeiyu, 0.11)
  // 设置页可调/可关合并：合法值保存，脏值由客户端校验拦截；关闭时数字框不阻塞。
  form.voice_chat.merge_quiet_ms = 850
  form.voice_chat.merge_max_ms = 12000
  form.voice_chat.merge_max_chars = 888
  assert.equal(pc.validateForm(form).length, 0)
  const opMerge = pc.buildSaveOps(form).find((item) => item.path?.length === 1 && item.path[0] === 'voice_chat')
  assert.equal(opMerge.value.merge_enabled, true)
  assert.equal(opMerge.value.merge_quiet_ms, 850)
  assert.equal(opMerge.value.merge_max_ms, 12000)
  assert.equal(opMerge.value.merge_max_chars, 888)
  form.voice_chat.merge_max_ms = 100
  assert.ok(pc.validateForm(form).some((text) => text.includes('最长等待上限')))
  form.voice_chat.merge_max_ms = 12000
  form.voice_chat.merge_enabled = false
  form.voice_chat.merge_quiet_ms = Number.NaN
  assert.equal(pc.validateForm(form).length, 0)
  form.voice_chat.merge_enabled = true
  form.voice_chat.merge_quiet_ms = 850
  // A bad accelerator is explained without blocking saves that leave it blank.
  form.voice_chat.hotkey = 'bad hotkey 中文'
  assert.ok(pc.validateForm(form).some((text) => text.includes('语音对话热键')))
  form.voice_chat.hotkey = ''
  assert.equal(pc.validateForm(form).length, 0)
})
