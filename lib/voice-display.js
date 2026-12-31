/**
 * 语音回复自动展示策略的纯逻辑（host 与 selfcheck 共用）。
 *
 * - 折叠态语音对话：约 10 秒能读完的短回复不弹浮窗；预计超过 10 秒的长回复才展开。
 *   按豆包当前播报速度约 4.5 字/秒估算，10 秒 ≈ 45 个非空白字符。
 * - 展开后的自动收回由空闲状态机决定：AI 思考/回复中、TTS 尚未播完、VAD 检测到用户
 *   正在说话（或正在抢占回合）都保持展开；全部安静满 3 秒才请求收回。
 */
export const VOICE_AUTO_LONG_REPLY_CHARS = 45
export const VOICE_AUTO_COLLAPSE_MS = 3000

/** 计入非空白字符（中文/标点/字母均算），用于估算播报时长。 */
export function voiceReplyCharCount(text) {
  if (typeof text !== 'string' || text === '') return 0
  let count = 0
  for (const ch of text) if (!/\s/u.test(ch)) count += 1
  return count
}

/** 只有当前折叠、长回复、语音对话且 TTS 正常时才由 host 请求自动展开。 */
export function shouldAutoShowVoiceReply(input) {
  if (!input || input.chatActive !== true || input.ttsOn !== true) return false
  if (input.autoPanel === true || input.autoSuppress === true) return false
  if (input.collapsed !== true) return false
  return voiceReplyCharCount(input.text) > VOICE_AUTO_LONG_REPLY_CHARS
}

/**
 * 自动收回空闲计时的一步状态更新。busy 包含 AI 回合、用户说话、停播过渡和 TTS 播报。
 * @returns {{idleSince: number | undefined, hide: boolean}}
 */
export function stepVoiceAutoIdle(state) {
  const now = inputNow(state)
  if (state?.autoPanel !== true) return { idleSince: undefined, hide: false }
  if (state.busy === true) return { idleSince: undefined, hide: false }
  if (state.idleSince === undefined) return { idleSince: now, hide: false }
  return { idleSince: state.idleSince, hide: now - state.idleSince >= VOICE_AUTO_COLLAPSE_MS }
}

function inputNow(state) {
  return typeof state?.now === 'number' && Number.isFinite(state.now) ? state.now : Date.now()
}
