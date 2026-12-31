/**
 * 语音对话配置（A 方案）：non-secret runtime view shared with orb-host / helper.
 * Credentials are NEVER part of this file; they live in ctx.credentials and are
 * resolved only into the host/voice-child memory.
 */
import fs from 'node:fs'
import path from 'node:path'
import { VOICE_MERGE_DEFAULTS, VOICE_MERGE_LIMITS } from './voice-turn-merge.js'

export const VOICE_CHAT_CREDENTIALS = Object.freeze({
  apiKey: 'DOUBAO_SPEECH_API_KEY',
  asrAccessKey: 'DOUBAO_SPEECH_ASR_ACCESS_KEY',
  ttsAccessKey: 'DOUBAO_SPEECH_TTS_ACCESS_KEY',
})

export const DEFAULT_VOICE_CHAT = Object.freeze({
  enabled: false,
  auth_mode: 'legacy',
  asr_app_id: '',
  tts_app_id: '',
  asr_resource_id: 'volc.seedasr.sauc.duration',
  tts_enabled: true,
  tts_resource_id: 'seed-tts-2.0',
  tts_voice: 'zh_female_vv_uranus_bigtts',
  hotkey: 'CommandOrControl+Alt+V',
  // Local KWS sensitivity per wake word (sherpa trigger threshold #, lower = easier).
  // Tuned 2026-12-27: lower within the measured detection plateau to give quiet/real
  // voices more headroom, while staying well above negative-sample triggers (0/8 at .05).
  wake_thresholds: Object.freeze({ canmou: 0.12, dafeiyu: 0.10, goutou: 0.26 }),
  // 语音连续切段合并（docs/43）：非秘密、可关闭回退逐段提交。
  merge_enabled: VOICE_MERGE_DEFAULTS.enabled,
  merge_quiet_ms: VOICE_MERGE_DEFAULTS.quietMs,
  merge_max_ms: VOICE_MERGE_DEFAULTS.maxWaitMs,
  merge_max_chars: VOICE_MERGE_DEFAULTS.maxChars,
})

const PLAIN_TOKEN = /^[A-Za-z0-9._-]{1,100}$/

function text(value, fallback = '', max = 120) {
  if (typeof value !== 'string') return fallback
  const clean = value.trim().replace(/[\u0000-\u001f\u007f]/g, '')
  return clean ? clean.slice(0, max) : fallback
}

function digits(value) {
  return typeof value === 'string' ? value.trim().replace(/\D/g, '').slice(0, 24) : ''
}

export const WAKE_THRESHOLD_MIN = 0.05
export const WAKE_THRESHOLD_MAX = 0.9
export function clampWakeThreshold(value, fallback) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.round(Math.min(WAKE_THRESHOLD_MAX, Math.max(WAKE_THRESHOLD_MIN, value)) * 100) / 100
}

function clampMergeInt(value, fallback, limits, minOverride) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  const min = minOverride ?? limits.min
  return Math.round(Math.min(limits.max, Math.max(min, value)))
}

export function normalizeVoiceChat(value) {
  const src = value && typeof value === 'object' && !Array.isArray(value) ? value : {}
  const d = DEFAULT_VOICE_CHAT
  const wt = src.wake_thresholds && typeof src.wake_thresholds === 'object' && !Array.isArray(src.wake_thresholds)
    ? src.wake_thresholds : {}
  const quietMs = clampMergeInt(src.merge_quiet_ms, d.merge_quiet_ms, VOICE_MERGE_LIMITS.quietMs)
  let maxWaitMs = clampMergeInt(src.merge_max_ms, d.merge_max_ms, VOICE_MERGE_LIMITS.maxWaitMs)
  if (maxWaitMs < quietMs) maxWaitMs = quietMs
  return {
    enabled: src.enabled === true,
    auth_mode: src.auth_mode === 'api_key' ? 'api_key' : 'legacy',
    asr_app_id: digits(src.asr_app_id),
    tts_app_id: digits(src.tts_app_id),
    asr_resource_id: src.asr_resource_id === 'volc.seedasr.sauc.concurrent' ? 'volc.seedasr.sauc.concurrent' : 'volc.seedasr.sauc.duration',
    tts_enabled: src.tts_enabled !== false,
    tts_resource_id: src.tts_resource_id === 'seed-tts-2.0' ? 'seed-tts-2.0' : 'seed-tts-2.0',
    tts_voice: text(src.tts_voice, d.tts_voice, 100),
    hotkey: typeof src.hotkey === 'string' ? text(src.hotkey, '', 80) : d.hotkey,
    wake_thresholds: {
      canmou: clampWakeThreshold(wt.canmou, d.wake_thresholds.canmou),
      dafeiyu: clampWakeThreshold(wt.dafeiyu, d.wake_thresholds.dafeiyu),
      goutou: clampWakeThreshold(wt.goutou, d.wake_thresholds.goutou),
    },
    merge_enabled: src.merge_enabled !== false,
    merge_quiet_ms: quietMs,
    merge_max_ms: maxWaitMs,
    merge_max_chars: clampMergeInt(src.merge_max_chars, d.merge_max_chars, VOICE_MERGE_LIMITS.maxChars),
  }
}

export function voiceChatRuntimePath(homeDir) {
  return path.join(homeDir, 'personal-core', 'voice-chat-runtime.json')
}

/** Write the non-secret view consumed by orb-host/helper. Never includes credentials. */
export function writeVoiceChatRuntime(homeDir, value) {
  const view = { ...normalizeVoiceChat(value), updatedAt: new Date().toISOString() }
  const file = voiceChatRuntimePath(homeDir)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify(view, null, 2), 'utf8')
  return view
}

export function readVoiceChatRuntime(homeDir) {
  try {
    const value = JSON.parse(fs.readFileSync(voiceChatRuntimePath(homeDir), 'utf8'))
    return normalizeVoiceChat(value)
  } catch {
    return { ...DEFAULT_VOICE_CHAT }
  }
}

export function plainCredentialToken(value) {
  if (value && typeof value === 'object' && typeof value.value === 'string') return value.value
  return typeof value === 'string' ? value : ''
}
