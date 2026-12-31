import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const read = (rel) => readFileSync(path.join(root, rel), 'utf8')

test('voice child debug audio hook is opt-in, localhost-only, and uses the normal onAudio pipeline', () => {
  const child = read('dist/voice/child.js')
  assert.ok(child.includes('import { createServer } from "node:net";'))
  assert.ok(child.includes('function startTestAudioInput(engine)'))
  assert.ok(child.includes('const marker = join(tmpdir(), "dsh-orb-voice-test-input.on");'))
  assert.ok(child.includes('if (!existsSync(marker)) return;'))
  assert.ok(child.includes('const portFile = join(tmpdir(), "dsh-orb-voice-test-input.json");'))
  assert.ok(child.includes('server.listen(0, "127.0.0.1"'))
  assert.ok(child.includes('engine.onAudio(samples);'))
  assert.ok(child.includes('testAudioSuppressMic = false;'))
  assert.ok(child.includes('if (!this.testAudioSuppressMic) this.onAudio(samples);'))
  assert.ok(child.includes('activeSockets = Math.max(0, activeSockets - 1);'))
  assert.ok(child.includes('if (activeSockets === 0) engine.testAudioSuppressMic = false;'))
  // Both physical capture sources (native and cpal fallback) must honor suppression during injection.
  assert.equal((child.match(/if \(!this\.testAudioSuppressMic\) this\.onAudio\(samples\);/g) ?? []).length >= 2, true)
  assert.ok(child.includes('startTestAudioInput(engine);'))
  // No auth/token/config data is exposed by the test port; it's PCM only.
  assert.ok(!child.slice(child.indexOf('function startTestAudioInput'), child.indexOf('function main()')).includes('token'))
})

test('self-debug tools exist and cover playback, offline speech synthesis, injection, and arm/disarm', () => {
  for (const file of [
    'devtools/audio-play.ps1',
    'devtools/audio-say.ps1',
    'devtools/voice-test-inject.mjs',
    'devtools/voice-test-arm.ps1',
  ]) {
    assert.equal(existsSync(path.join(root, file)), true, `missing ${file}`)
  }
  const play = read('devtools/audio-play.ps1')
  assert.ok(play.includes('waveOutOpen'))
  assert.ok(play.includes('waveOutWrite'))
  assert.ok(play.includes('waveOutClose'))
  assert.ok(play.includes('WAVE_MAPPER') || play.includes('4294967295'))
  assert.ok(play.includes('RIFF') && play.includes('WAVE'))
  const say = read('devtools/audio-say.ps1')
  assert.ok(say.includes('System.Speech'))
  assert.ok(say.includes('Microsoft Huihui Desktop'))
  assert.ok(say.includes('SetOutputToWaveFile'))
  const inject = read('devtools/voice-test-inject.mjs')
  assert.ok(inject.includes('const TARGET_RATE = 16000'))
  assert.ok(inject.includes('dsh-orb-voice-test-input.json'))
  assert.ok(inject.includes('net.createConnection({ host: \'127.0.0.1\', port: endpoint.port })'))
  assert.ok(inject.includes('resampleMono'))
  assert.ok(inject.includes('--pad-ms'))
  const arm = read('devtools/voice-test-arm.ps1')
  assert.ok(arm.includes("ValidateSet('arm', 'disarm', 'status')"))
  assert.ok(arm.includes("dsh-orb-voice-test-input.on"))
  assert.ok(arm.includes("dsh-orb-voice-test-input.json"))
  assert.ok(arm.includes('Get-VoiceChild'))
  assert.ok(arm.includes('Stop-Process'))
})
