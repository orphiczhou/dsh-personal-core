/**
 * docs/43 语音连续话语聚合：纯聚合器单测（A1–A6 逻辑）+ host 薄接入静态契约。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  VoiceTurnMerger, createVoiceTurnMerger, normalizeVoiceMergeOptions,
  isIgnorableVoiceSegment, countVoiceChars, VOICE_MERGE_DEFAULTS, VOICE_MERGE_LIMITS,
  shouldMergeThinkingInterjection,
} from '../lib/voice-turn-merge.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

test('聚合器默认/归一化：默认开启、snake/camel 别名、空白/纯标点段忽略', () => {
  assert.deepEqual(normalizeVoiceMergeOptions(), VOICE_MERGE_DEFAULTS)
  assert.deepEqual(normalizeVoiceMergeOptions({
    merge_enabled: false, merge_quiet_ms: 850.4, merge_max_ms: 9123.2, merge_max_chars: 321.6,
  }), { enabled: false, quietMs: 850, maxWaitMs: 9123, maxChars: 322 })
  assert.equal(VOICE_MERGE_LIMITS.quietMs.min, 300)
  assert.equal(VOICE_MERGE_LIMITS.quietMs.max, 5000)
  assert.equal(VOICE_MERGE_LIMITS.maxWaitMs.min, 2000)
  assert.equal(VOICE_MERGE_LIMITS.maxWaitMs.max, 30000)
  assert.equal(VOICE_MERGE_LIMITS.maxChars.min, 50)
  assert.equal(countVoiceChars('你好，参谋长'), 6)
  for (const blank of ['', '   ', '\t\n', '，。！？', '、；：', '……——', '  ,.!?  ']) {
    assert.equal(isIgnorableVoiceSegment(blank), true, `应忽略：${JSON.stringify(blank)}`)
  }
  assert.equal(isIgnorableVoiceSegment('你好'), false)
  assert.equal(isIgnorableVoiceSegment('。好'), false)

  const m = createVoiceTurnMerger({ quietMs: 1000, maxWaitMs: 9000, maxChars: 100 })
  assert.equal(m.enabled, true)
  for (const blank of ['', '   ', '，。！？']) {
    const r = m.push(blank, 0)
    assert.equal(r.ignored, true)
    assert.equal(r.events.length, 0)
    assert.equal(r.pending, false)
  }
  assert.equal(m.active, false)
})

test('A1/A2：窗口内两段/三段按 FIFO 合并为一条；静默窗满只 flush 一次；之后新话开新批', () => {
  const m = new VoiceTurnMerger({ quietMs: 1000, maxWaitMs: 9000, maxChars: 200 })
  let r = m.push('第一段。', 0)
  assert.deepEqual(r.events, [{ type: 'open', segments: 1, chars: 4 }])
  assert.deepEqual(r.flushes, [])
  r = m.push('   ', 200)
  assert.equal(r.ignored, true)
  assert.equal(m.active, true)
  r = m.push('，。！', 250)
  assert.equal(r.ignored, true)
  assert.equal(m.active, true)
  r = m.push('第二段，', 300)
  assert.equal(r.events[0].type, 'append')
  assert.equal(r.events[0].segments, 2)
  r = m.push('第三段', 750)
  assert.equal(r.events[0].type, 'append')
  assert.equal(r.events[0].segments, 3)
  assert.equal(m.text, '第一段。 第二段， 第三段')
  assert.equal(m.segmentCount, 3)
  // 最后一段在 750，静默窗 1000 → 1749 不能提前提交，1750 恰好 flush。
  assert.equal(m.tick(1749), null)
  const flushed = m.tick(1750)
  assert.deepEqual(flushed, {
    text: '第一段。 第二段， 第三段',
    reason: 'quiet',
    segments: 3,
    chars: countVoiceChars('第一段。 第二段， 第三段'),
  })
  assert.equal(m.active, false)
  assert.equal(m.tick(5000), null, 'flush 后再次 tick 不重复提交')
  // flush 后新话开新批，旧批不混入。
  r = m.push('新的一批。', 5000)
  assert.deepEqual(r.events, [{ type: 'open', segments: 1, chars: 5 }])
  assert.equal(m.tick(5999), null)
  assert.deepEqual(m.tick(6000), { text: '新的一批。', reason: 'quiet', segments: 1, chars: 5 })
})

test('A3：达到 merge_max_ms 强制 flush（reason=maxWait），即使还在追加/静默窗未满', () => {
  const m = new VoiceTurnMerger({ quietMs: 5000, maxWaitMs: 2000, maxChars: 200 })
  m.push('第一句', 100)
  m.push('第二句', 1500)
  assert.equal(m.quietDeadline, 6500)
  assert.equal(m.maxDeadline, 2100)
  assert.equal(m.tick(2099), null)
  assert.deepEqual(m.tick(2100), { text: '第一句 第二句', reason: 'maxWait', segments: 2, chars: 7 })
  assert.equal(m.active, false)
  // maxWait 与 quiet 同时到：maxWait 优先（强制上限）。
  const tie = new VoiceTurnMerger({ quietMs: 1000, maxWaitMs: 1000, maxChars: 100 })
  tie.push('同到', 0)
  assert.equal(tie.tick(1000).reason, 'maxWait')
})

test('R1/R5：VAD 说话或 ASR 在途期间静默窗与 maxWait 都暂停（不抢答/不切半句），恢复后再判到期', () => {
  const m = new VoiceTurnMerger({ quietMs: 1000, maxWaitMs: 9000, maxChars: 100 })
  m.push('第一段', 1000)
  // host 发现用户还在说/上一段 ASR 还在识别：不允许 quiet 或 maxWait 提交。
  assert.equal(m.tick(2500, { quiet: false }), null)
  assert.equal(m.tick(4000, { quiet: false }), null)
  // 静默真正开始后（quiet 恢复），再过一个窗口才提交。
  assert.deepEqual(m.tick(4500, { quiet: true }), { text: '第一段', reason: 'quiet', segments: 1, chars: 3 })
  // 一直说时即使超过 maxWait 也不能提交半句；quiet 恢复后 maxWait 优先强制 flush。
  const long = new VoiceTurnMerger({ quietMs: 1000, maxWaitMs: 3000, maxChars: 100 })
  long.push('一直说', 100)
  long.push('下一段', 2000)
  assert.equal(long.tick(3099, { quiet: false }), null)
  assert.equal(long.tick(3100, { quiet: false }), null, 'VAD/ASR 在途时 maxWait 也冻结')
  assert.equal(long.tick(5000, { quiet: false }), null)
  assert.deepEqual(long.tick(5100, { quiet: true }), { text: '一直说 下一段', reason: 'maxWait', segments: 2, chars: 7 })
})

test('语音对话思考中：普通 interject 话音并入合并；显式打断/播报中即时插话；已有缓冲时播报插话也不丢前文', () => {
  const base = { mode: 'interject', chatActive: true, mergeEnabled: true, agentBusy: true, bodyBusy: false, keyword: false, explicitInterject: false, mergeActive: false }
  assert.equal(shouldMergeThinkingInterjection(base), true, '思考中普通话音可合并')
  assert.equal(shouldMergeThinkingInterjection({ ...base, mode: 'command' }), false)
  assert.equal(shouldMergeThinkingInterjection({ ...base, chatActive: false }), false)
  assert.equal(shouldMergeThinkingInterjection({ ...base, mergeEnabled: false }), false)
  assert.equal(shouldMergeThinkingInterjection({ ...base, agentBusy: false }), false)
  assert.equal(shouldMergeThinkingInterjection({ ...base, keyword: true }), false)
  assert.equal(shouldMergeThinkingInterjection({ ...base, explicitInterject: true }), false)
  assert.equal(shouldMergeThinkingInterjection({ ...base, bodyBusy: true }), false, '播报中无缓冲的首句仍即时插话')
  assert.equal(shouldMergeThinkingInterjection({ ...base, bodyBusy: true, mergeActive: true }), true, '已有缓冲时新句并入后立即提交')
})

test('A3/R2：最大合并字数超限立即提交新批 reason=too_long；不截断、不丢字，下一段新批', () => {
  const m = new VoiceTurnMerger({ quietMs: 1000, maxWaitMs: 9000, maxChars: 10 })
  let r = m.push('123456', 0)
  assert.equal(r.events[0].type, 'open')
  assert.equal(r.pending, true)
  r = m.push('7890', 100) // 拼接后 "123456 7890" = 11 字符 > 10
  assert.equal(r.pending, false)
  assert.deepEqual(r.flushes, [{ text: '123456 7890', reason: 'too_long', segments: 2, chars: 11 }])
  assert.deepEqual(r.events.map((e) => e.type), ['append', 'flush'])
  assert.equal(m.active, false)
  assert.equal(m.tick(200), null)
  // 触发段已随当前批整体提交，下一段另开新批。
  r = m.push('abc', 300)
  assert.equal(r.events[0].type, 'open')
  assert.equal(m.text, 'abc')
  assert.deepEqual(m.tick(1300), { text: 'abc', reason: 'quiet', segments: 1, chars: 3 })
  // 单段本身超限：open 后立即 too_long 单独提交，不截断。
  const single = new VoiceTurnMerger({ quietMs: 1000, maxWaitMs: 9000, maxChars: 5 })
  r = single.push('这是一段超过上限的单句', 0)
  assert.deepEqual(r.events.map((e) => e.type), ['open', 'flush'])
  assert.deepEqual(r.flushes, [{
    text: '这是一段超过上限的单句', reason: 'too_long', segments: 1, chars: countVoiceChars('这是一段超过上限的单句'),
  }])
  assert.equal(single.active, false)
})

test('A4：merge_enabled=false 不缓冲；host 在关闭分支直接走旧的逐段 command 提交', () => {
  const m = new VoiceTurnMerger({ enabled: false })
  const r = m.push('关闭后立刻提交', 0)
  assert.equal(m.enabled, false)
  assert.equal(r.ignored, true)
  assert.equal(r.reason, 'disabled')
  assert.equal(r.events.length, 0)
  assert.equal(r.pending, false)
  assert.equal(m.tick(100000), null)
  // 恢复开启后正常合并。
  m.configure({ enabled: true, quietMs: 1000 })
  assert.equal(m.enabled, true)
  m.push('恢复', 10)
  assert.equal(m.active, true)
})

test('R5/A5：flush reason=stop 立即提交已有正文；cancel 丢弃且不提交；退下/打断路径由 host 在合并前分流', () => {
  const m = new VoiceTurnMerger({ quietMs: 1000, maxWaitMs: 9000, maxChars: 100 })
  m.push('已有正文一', 0)
  m.push('正文二', 100)
  const batch = m.flush('stop')
  assert.deepEqual(batch, { text: '已有正文一 正文二', reason: 'stop', segments: 2, chars: 9 })
  assert.equal(m.active, false)
  assert.equal(m.flush('stop'), null)
  m.push('会被取消', 200)
  const cancelled = m.cancel('dismiss')
  assert.deepEqual(cancelled, { text: '会被取消', reason: 'dismiss', segments: 1, chars: 4 })
  assert.equal(m.active, false)
  assert.equal(m.tick(2000), null)

  const host = fs.readFileSync(path.join(root, 'dist', 'host', 'index.js'), 'utf8')
  assert.ok(host.includes('import { createVoiceTurnMerger, normalizeVoiceMergeOptions, shouldMergeThinkingInterjection } from "../../lib/voice-turn-merge.js"'))
  const onUtteranceStart = host.indexOf('\tonUtterance(text, tagged, keyword = false) {')
  const onUtteranceEnd = host.indexOf('\tcanFinish(mode) {', onUtteranceStart)
  assert.ok(onUtteranceStart > 0 && onUtteranceEnd > onUtteranceStart)
  const onUtterance = host.slice(onUtteranceStart, onUtteranceEnd)
  const commandBlockStart = onUtterance.indexOf('if (mode === "command") {')
  const commandBlockEnd = onUtterance.indexOf('\n\t\tconst spoken = text.trim();', commandBlockStart)
  const commandBlock = onUtterance.slice(commandBlockStart, commandBlockEnd)
  assert.ok(commandBlock.indexOf('isDismiss(spoken') > 0, '退下词先分流')
  assert.ok(commandBlock.indexOf('this.cancelMerge("dismiss")') > 0, '退下不 flush，取消缓冲')
  assert.ok(commandBlock.indexOf('isDismiss(spoken') < commandBlock.indexOf('this.pushMergeUtterance(spoken)'), '退下词在进入合并之前拦截')
  assert.ok(commandBlock.includes('if (this.merge && this.merge.enabled) {\n\t\t\t\t\tthis.pushMergeUtterance(spoken);\n\t\t\t\t\treturn;\n\t\t\t\t}'))
  assert.ok(commandBlock.includes('this.options.command(spoken);'), '关闭/旧路径仍是逐段即时提交')
  assert.ok(commandBlock.includes('type: "voice-prompt"'), '旧 helper voice-prompt 路径保留')
  // 思考中的普通话音进入合并；显式打断/播报中无缓冲仍立即 cancel + interject。
  assert.ok(onUtterance.includes('shouldMergeThinkingInterjection({'))
  assert.ok(onUtterance.indexOf('if (continueWithMerge) {') > commandBlockEnd)
  assert.ok(onUtterance.includes('if (bodyBusy(this.queue) && this.merge?.active) this.flushMergeForExit("interject");'))
  assert.ok(onUtterance.includes('this.cancelMerge("interject");'))
  assert.ok(onUtterance.includes('if (keyword || settings.bargeInAny === true || explicitInterject) return this.interject(spoken);'))
  assert.ok(onUtterance.includes('return this.interject(spoken);'))
  // 非 command / 未 finishable 不进入合并；未 finishable 清理缓冲。
  assert.ok(onUtterance.includes('if (mode !== "command" && mode !== "interject")'))
  assert.ok(onUtterance.includes('if (this.merge?.active) this.cancelMerge("not-finishable");'))
  // host 合并交付仍走现有 options.command -> onPrompt 同一路径，并留下可观测日志。
  const deliverStart = host.indexOf('\tdeliverMergedBatch(batch) {')
  const deliverEnd = host.indexOf('\tflushMergeForExit(', deliverStart)
  const deliver = host.slice(deliverStart, deliverEnd)
  assert.ok(deliver.includes('this.options.command(batch.text);'))
  assert.ok(deliver.includes('debug(`merge flush reason=${batch.reason} segments=${batch.segments} chars=${batch.chars}`);'))
  const canSubmitStart = host.indexOf('\tcanSubmitMergedBatch() {')
  const canSubmitEnd = host.indexOf('\n\t}', canSubmitStart)
  const canSubmit = host.slice(canSubmitStart, canSubmitEnd)
  assert.ok(!canSubmit.includes('this.agentBusy !== true'), '思考中合并批到期后允许提交（onPrompt/preempt 会切换回合）')
  const pushStart = host.indexOf('\tpushMergeUtterance(spoken) {')
  const push = host.slice(pushStart, pushStart + 1800)
  assert.ok(push.includes('debug(`merge open segments=${event.segments} chars=${event.chars} quietMs=${this.merge.quietMs} maxWaitMs=${this.merge.maxWaitMs}`);'))
  assert.ok(push.includes('debug(`merge append segments=${event.segments} chars=${event.chars}`);'))
  // 合并窗内 VAD speech:false 不得熄灭 speechOpen/提前 idle；poll 推动 quiet/maxWait 到期。
  assert.ok(host.includes('if (!open && this.merge?.active) {'))
  assert.ok(host.includes('const quiet = !(this.vadOpen || this.asrPending);'))
  assert.ok(host.includes('const batch = this.merge.tick(this.options.now(), { quiet });'))
  assert.ok(host.includes('if (record?.source === "vad") {'))
  assert.ok(host.includes('if (record?.source === "asr") this.asrPending = Number(record?.pending) > 0;'))
  assert.ok(host.includes('if (flushedVoiceInput !== true && this.turnRunning) {'))
  // 停止/再点语音退出：已有正文 flush(reason=stop)；退下不 flush。
  assert.ok(host.includes('if (this.flushMergeForExit("stop")) {'))
  assert.ok(host.includes('this.flushMergeForExit("stop");\n\t\t\tthis.cancelMerge("inactive");'))
  const dismissStart = host.indexOf('\tdismiss() {')
  const dismissEnd = host.indexOf('\tinterject(text) {', dismissStart)
  assert.ok(host.slice(dismissStart, dismissEnd).includes('this.cancelMerge("dismiss");'))
  assert.ok(host.includes('\\tmergeEnabled: rt.merge_enabled !== false') || host.includes('mergeEnabled: rt.merge_enabled !== false'))
  assert.ok(host.includes('mergeQuietMs: rt.merge_quiet_ms'))
  assert.ok(host.includes('mergeMaxMs: rt.merge_max_ms'))
  assert.ok(host.includes('mergeMaxChars: rt.merge_max_chars'))
  // 子进程：VAD 事件带 source="vad"（reset 标记），ASR 结果带 source="asr"/pending 供 host 暂停静默窗。
  const child = fs.readFileSync(path.join(root, 'dist', 'voice', 'child.js'), 'utf8')
  assert.ok(child.includes('source: "vad"'))
  assert.ok(child.includes('source: "asr"'))
  assert.ok(child.includes('pending: this.jobs.length'))
  assert.ok(child.includes('if (wasSpeaking) this.onSpeech(false, true);'))
})
