/**
 * 语音连续话语聚合器（纯逻辑，无 IO / 无真实计时器 / 无宿主依赖）。
 *
 * 设计：host 在 command 模式收到最终 utterance 后先做唤醒词剥离/退下/打断分流，
 * 再把需要合并的文本按到达顺序 push；host 的 poll/定时器调用 tick(now) 或在
 * 退出/停止时调用 flush。聚合器只负责缓冲、拼接、上限与到期判定，并返回
 * 结构化事件供 host 打日志/提交 onPrompt。
 *
 * 拼接规则：段间使用单个 ASCII 空格；不新增/删除原文标点，不改写、不截断。
 * 忽略空白/纯标点/纯符号段。达到「拼接后超过 maxChars」时立即把当前累计批
 * （包含触发段）整体提交，reason=too_long；单段本身超限也立即单独提交，
 * 保证不丢字、不截断。
 */

export const VOICE_MERGE_DEFAULTS = Object.freeze({
  enabled: true,
  quietMs: 1000,
  maxWaitMs: 9000,
  maxChars: 600,
})

export const VOICE_MERGE_LIMITS = Object.freeze({
  quietMs: Object.freeze({ min: 300, max: 5000 }),
  maxWaitMs: Object.freeze({ min: 2000, max: 30000 }),
  maxChars: Object.freeze({ min: 50, max: 5000 }),
})

function finiteInt(value, fallback, min = 1, max = 3600000) {
  const number = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.min(max, Math.max(min, Math.round(number)))
}

/** 归一化聚合器选项；接受 camelCase（host 内部）及 snake_case（配置）别名。 */
export function normalizeVoiceMergeOptions(options = {}) {
  const src = options && typeof options === 'object' && !Array.isArray(options) ? options : {}
  const enabled = src.enabled === false || src.merge_enabled === false ? false : true
  const quietMs = finiteInt(src.quietMs ?? src.merge_quiet_ms, VOICE_MERGE_DEFAULTS.quietMs, 1, 600000)
  const maxWaitMs = finiteInt(src.maxWaitMs ?? src.merge_max_ms, VOICE_MERGE_DEFAULTS.maxWaitMs, 1, 3600000)
  const maxChars = finiteInt(src.maxChars ?? src.merge_max_chars, VOICE_MERGE_DEFAULTS.maxChars, 1, 1000000)
  return { enabled, quietMs, maxWaitMs, maxChars }
}

/** 只含空白/标点/符号的转写段不算一句话，不进缓冲也不刷日志。 */
export function isIgnorableVoiceSegment(text) {
  if (typeof text !== 'string') return true
  const trimmed = text.trim()
  if (trimmed === '') return true
  return /^[\s\p{P}\p{S}]+$/u.test(trimmed)
}

export function countVoiceChars(text) {
  return typeof text === 'string' ? Array.from(text).length : 0
}

/**
 * 语音对话中，是否把 tagged=`interject` 的普通话音并入合并缓冲。
 *
 * `listenMode()` 在助手忙碌时把收音切到 interject，以便播报中可打断；但助手思考阶段
 * 正文尚未播报，用户自然接着说同一件事时若立即按 interject 处理，会把后文逐段丢掉
 * 合并。这里把「思考中、非显式打断词、无正文播报」的 interject 语音视为 command
 * 延续；正在播报时保留即时插话，只有已有合并缓冲时才接收新句（host 随即立即 flush，
 * 以免丢掉用户已说的前文）。显式打断词/唤醒关键词始终即时处理。
 */
export function shouldMergeThinkingInterjection(input = {}) {
  const src = input && typeof input === 'object' ? input : {}
  if (src.mode !== 'interject') return false
  if (src.chatActive !== true || src.mergeEnabled !== true) return false
  if (src.agentBusy !== true) return false
  if (src.keyword === true || src.explicitInterject === true) return false
  if (src.mergeActive === true) return true
  return src.bodyBusy !== true
}

export class VoiceTurnMerger {
  constructor(options = {}) {
    this.options = normalizeVoiceMergeOptions(options)
    this._reset()
  }

  _reset() {
    this.segments = []
    this.openedAt = null
    this.lastAt = null
  }

  /** 重新应用配置；不丢弃已有缓冲（host 在关闭合并前负责 flush/cancel）。 */
  configure(options = {}) {
    this.options = normalizeVoiceMergeOptions({ ...this.options, ...options })
    return this
  }

  get enabled() {
    return this.options.enabled
  }

  get quietMs() {
    return this.options.quietMs
  }

  get maxWaitMs() {
    return this.options.maxWaitMs
  }

  get maxChars() {
    return this.options.maxChars
  }

  get active() {
    return this.segments.length > 0
  }

  get segmentCount() {
    return this.segments.length
  }

  get text() {
    return this.segments.join(' ')
  }

  get chars() {
    return countVoiceChars(this.text)
  }

  get quietDeadline() {
    return this.active ? this.lastAt + this.options.quietMs : null
  }

  get maxDeadline() {
    return this.active ? this.openedAt + this.options.maxWaitMs : null
  }

  _snapshot() {
    return {
      ignored: false,
      pending: this.active,
      events: [],
      flushes: [],
      segments: this.segmentCount,
      chars: this.chars,
      quietDeadline: this.quietDeadline,
      maxDeadline: this.maxDeadline,
    }
  }

  /**
   * 追加一段最终转写。返回 events（open/append/flush）与 flushes。
   * 时间由调用方给出（毫秒）；不读系统时钟。
   */
  push(text, now = 0) {
    if (!this.enabled) {
      const result = this._snapshot()
      result.ignored = true
      result.reason = 'disabled'
      return result
    }
    const segment = typeof text === 'string' ? text.trim() : ''
    if (isIgnorableVoiceSegment(segment)) {
      const result = this._snapshot()
      result.ignored = true
      result.reason = 'ignorable'
      return result
    }
    const time = typeof now === 'number' && Number.isFinite(now) ? now : 0
    if (!this.active) {
      const chars = countVoiceChars(segment)
      if (chars > this.options.maxChars) {
        // 单段本身超限：立即以独立新批提交，不截断、不等待静默窗。
        const flush = { text: segment, reason: 'too_long', segments: 1, chars }
        this._reset()
        const result = this._snapshot()
        result.events = [
          { type: 'open', segments: 1, chars },
          { type: 'flush', ...flush },
        ]
        result.flushes = [flush]
        return result
      }
      this.segments = [segment]
      this.openedAt = time
      this.lastAt = time
      const result = this._snapshot()
      result.events = [{ type: 'open', segments: 1, chars }]
      return result
    }
    const segments = this.segmentCount + 1
    const candidate = `${this.text} ${segment}`
    const chars = countVoiceChars(candidate)
    if (chars > this.options.maxChars) {
      // 拼接后超过字数上限：把包括本段在内的当前批整体立即提交，下一段开新批。
      const flush = { text: candidate, reason: 'too_long', segments, chars }
      this._reset()
      const result = this._snapshot()
      result.events = [
        { type: 'append', segments, chars },
        { type: 'flush', ...flush },
      ]
      result.flushes = [flush]
      return result
    }
    this.segments.push(segment)
    this.lastAt = time
    const result = this._snapshot()
    result.events = [{ type: 'append', segments, chars }]
    return result
  }

  /**
   * 检查到期：maxWaitMs 优先于 quietMs，返回 flush 批或 null。
   * host 在轮询/收到 utterance 后调用。`quiet:false` 表示 VAD 正在说话或 ASR 在途：
   * 此时静默窗与 maxWait 都暂停（不能把用户正在说的半句按最长等待提前提交），
   * 等 quiet 恢复后再按 maxWait/quiet 判定。
   */
  tick(now, options = {}) {
    if (!this.active) return null
    const time = typeof now === 'number' && Number.isFinite(now) ? now : 0
    const quiet = options && typeof options === 'object' ? options.quiet !== false : true
    if (!quiet) return null
    if (time >= this.openedAt + this.options.maxWaitMs) return this.flush('maxWait')
    if (time >= this.lastAt + this.options.quietMs) return this.flush('quiet')
    return null
  }

  /** 立即提交缓冲（stop/退出/手动 flush）；无缓冲返回 null。 */
  flush(reason = 'stop') {
    if (!this.active) return null
    const batch = {
      text: this.text,
      reason,
      segments: this.segmentCount,
      chars: this.chars,
    }
    this._reset()
    return batch
  }

  /** 丢弃缓冲（退下/打断/状态切换），不提交；返回被丢弃批次摘要或 null。 */
  cancel(reason = 'cancel') {
    if (!this.active) return null
    const info = {
      text: this.text,
      reason,
      segments: this.segmentCount,
      chars: this.chars,
    }
    this._reset()
    return info
  }
}

export function createVoiceTurnMerger(options = {}) {
  return new VoiceTurnMerger(options)
}
