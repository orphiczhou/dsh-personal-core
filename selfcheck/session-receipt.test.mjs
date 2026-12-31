import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { createRateLimiter } from '../lib/tools/dialog.js'
import {
  createReceiptTracker,
  formatReceiptText,
  lastAssistantTextForTurn,
  notifyPendingReceipts,
  classifyTurnProgress,
  countTurnToolCalls,
  isAcknowledgementOnlyText,
  registerTurnReceiptHook,
  turnEventSlice,
  turnConsumedFrom,
  RECEIPT_MAX_PER_ENTRY,
} from '../lib/tools/receipts.js'

test('回执 tracker：记录/去重标记/显式回报清除/TTL 清理', () => {
  let now = 10_000
  const tracker = createReceiptTracker({ now: () => now, ttlMs: 100 })
  tracker.record({ sourceSessionId: 'S', targetSessionId: 'T', requestId: 'r1' })
  tracker.record({ sourceSessionId: 'S', targetSessionId: 'T', requestId: 'r2' })
  let pending = tracker.pendingForTarget('T')
  assert.equal(pending.length, 1)
  assert.equal(pending[0].count, 2)
  assert.equal(pending[0].requestId, 'r2')
  assert.equal(tracker.markReceipt('T', 'S', 'body'), true)
  assert.equal(tracker.pendingForTarget('T')[0].lastReceiptText, 'body')
  assert.equal(tracker.clearPair({ targetSessionId: 'T', sourceSessionId: 'S' }), true)
  assert.equal(tracker.pendingForTarget('T').length, 0)
  tracker.record({ sourceSessionId: 'S2', targetSessionId: 'T', requestId: 'r3' })
  now += 101
  assert.equal(tracker.pendingForTarget('T').length, 0)
  assert.equal(tracker.size(), 0)
})

test('lastAssistantTextForTurn 只取指定 turn 的最后一条非空 assistant 文本', () => {
  const events = [
    { type: 'assistant/message', data: { turn: 1, message: { content: [{ type: 'text', text: '旧回合' }] } } },
    { type: 'assistant/message', data: { turn: 2, message: { content: [{ type: 'text', text: '进度' }] } } },
    { type: 'assistant/message', data: { turn: 2, message: { content: [{ type: 'text', text: '最终完成' }] } } },
    { type: 'tool/call', data: { turn: 2 } },
    { type: 'assistant/message', data: { turn: 2, message: { content: [{ type: 'tool-call' }] } } },
  ]
  assert.equal(lastAssistantTextForTurn(events, 2), '最终完成')
  assert.match(formatReceiptText({ targetSessionId: 'T', targetTitle: '目标', text: '完成\n了' }), /自动回执.*目标.*完成 了/)
})

test('回执钩子核心：turn-stopping 给来源会话发一次自动回执，同文去重，换文再发，显式回报后不再发', async () => {
  const marker = { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: `【来自参谋长会话 S，代用户转达，非用户本人输入】\n任务` }] } }
  const events = [
    { type: 'turn/start', data: { turn: 3 } },
    marker,
    { type: 'assistant/message', data: { turn: 3, message: { content: [{ type: 'text', text: '已完成修复，证据在 docs/55' }] } } },
  ]
  const agent = { session: { header: { id: 'T', title: '目标会话' }, snapshotEvents: () => events } }
  const calls = []
  const ctx = {
    sessionController: {
      async state() { return { running: false, pendingInput: [] } },
      async prompt(request) { calls.push(request); return { accepted: true } },
    },
  }
  const receipts = createReceiptTracker()
  receipts.record({ sourceSessionId: 'S', targetSessionId: 'T', requestId: 'r1' })
  const first = await notifyPendingReceipts({ ctx, receipts, agent, turn: 3 })
  assert.deepEqual({ sent: first.sent, skipped: first.skipped, errors: first.errors }, { sent: 1, skipped: 0, errors: 0 })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].sessionId, 'S')
  assert.equal(calls[0].mode, 'queue')
  assert.match(calls[0].content[0].text, /【自动回执 · 回合结束 · 非用户本人输入】/)
  assert.match(calls[0].content[0].text, /目标会话/)
  assert.match(calls[0].content[0].text, /已完成修复/)
  assert.match(calls[0].content[0].text, /不代表任务完成或验收通过/)
  // 同一文本下一轮再次触发：跳过，不重复打扰来源。
  const second = await notifyPendingReceipts({ ctx, receipts, agent, turn: 3 })
  assert.equal(second.sent, 0)
  assert.equal(second.skipped, 1)
  assert.equal(calls.length, 1)
  // 文本变化：发新回执（回合 4 由子会话回报触发，尾窗内）。
  events.push(
    { type: 'turn/end', data: { turn: 3 } },
    { type: 'turn/start', data: { turn: 4 } },
    { type: 'user/message', data: { source: { kind: 'agent-message' }, content: [{ type: 'text', text: 'Agent x sent a message: done' }] } },
    { type: 'assistant/message', data: { turn: 4, message: { content: [{ type: 'text', text: '最终已完成' }] } } },
  )
  const third = await notifyPendingReceipts({ ctx, receipts, agent, turn: 4 })
  assert.equal(third.sent, 1)
  assert.equal(calls.length, 2)
  assert.match(calls[1].content[0].text, /最终已完成/)
  // 目标显式回报来源后（clearPair），后续 turn 不再自动回执。
  receipts.clearPair({ targetSessionId: 'T', sourceSessionId: 'S' })
  const fourth = await notifyPendingReceipts({ ctx, receipts, agent, turn: 4 })
  assert.equal(fourth.sent, 0)
  assert.equal(calls.length, 2)
})

test('回执投递失败不抛、不清 pending，下一回合可重试', async () => {
  const events = [
    { type: 'turn/start', data: { turn: 1 } },
    { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: '【来自参谋长会话 S，代用户转达，非用户本人输入】\n任务' }] } },
    { type: 'assistant/message', data: { turn: 1, message: { content: [{ type: 'text', text: 'ok' }] } } },
  ]
  const agent = { session: { header: { id: 'T' }, snapshotEvents: () => events } }
  const ctx = { sessionController: { async prompt() { throw new Error('source offline') } } }
  const receipts = createReceiptTracker()
  receipts.record({ sourceSessionId: 'S', targetSessionId: 'T' })
  const result = await notifyPendingReceipts({ ctx, receipts, agent, turn: 1 })
  assert.equal(result.errors, 1)
  assert.equal(receipts.pendingForTarget('T').length, 1)
  assert.equal(receipts.pendingForTarget('T')[0].lastReceiptText, '')
})

test('自动回执：与 session_send 共用 60s/3 条限流，写 session-send 审计且失败不丢 pending', async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pc-receipt-audit-'))
  t.after(() => fs.rmSync(home, { recursive: true, force: true }))
  let now = 1_000_000
  const limiter = createRateLimiter({ max: 3, windowMs: 60_000, now: () => now })
  const calls = []
  const ctx = {
    sessionController: {
      async state() { return { running: false, pendingInput: [] } },
      async prompt(request) { calls.push(request); return { accepted: true } },
    },
  }
  const receipts = createReceiptTracker()
  for (let i = 1; i <= 4; i += 1) {
    receipts.record({ sourceSessionId: 'S', targetSessionId: `T${i}`, requestId: `r${i}` })
  }
  const agentFor = (id) => ({
    session: {
      header: { id, title: id },
      snapshotEvents: () => [
        { type: 'turn/start', data: { turn: 1 } },
        { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: '【来自指挥官会话 S，代用户转达，非用户本人输入】\n任务' }] } },
        { type: 'assistant/message', data: { turn: 1, message: { content: [{ type: 'text', text: `已完成${id}` }] } } },
      ],
    },
  })

  const results = []
  for (let i = 1; i <= 4; i += 1) {
    results.push(await notifyPendingReceipts({
      ctx, receipts, agent: agentFor(`T${i}`), turn: 1, limiter, homeDir: home,
    }))
  }
  assert.deepEqual(results.map((r) => [r.sent, r.skipped, r.errors]), [
    [1, 0, 0], [1, 0, 0], [1, 0, 0], [0, 1, 0],
  ])
  assert.equal(calls.length, 3)
  // 第 4 个 receipt 被限流：pending 保留，下一回合（限流窗口过后）还能重试。
  assert.equal(receipts.pendingForTarget('T4').length, 1)
  assert.equal(receipts.pendingForTarget('T4')[0].lastReceiptText, '')

  const auditFile = path.join(home, 'personal-core', 'audit', 'session-send.jsonl')
  const lines = fs.readFileSync(auditFile, 'utf8').trim().split('\n').map((line) => JSON.parse(line))
  assert.equal(lines.length, 3)
  assert.ok(lines.every((entry) => entry.auto_receipt === true && entry.target_session === 'S' && entry.delivery_mode === 'auto-receipt'))
  assert.ok(lines.every((entry) => /^[0-9a-f]{64}$/.test(entry.text_sha256)))
  assert.ok(!fs.readFileSync(auditFile, 'utf8').includes('已完成T'), '审计不应包含回执正文')

  now += 61_000
  const fifth = await notifyPendingReceipts({ ctx, receipts, agent: agentFor('T4'), turn: 1, limiter, homeDir: home })
  assert.deepEqual([fifth.sent, fifth.skipped, fifth.errors], [1, 0, 0])
  assert.equal(calls.length, 4)
  assert.equal(fs.readFileSync(auditFile, 'utf8').trim().split('\n').length, 4)
})

test('回执定性：无工具调用且只回“收到/好的/我先确认…”→ 未开工/未完成；有工具调用或有结果词不误报', () => {
  assert.equal(isAcknowledgementOnlyText('收到。先确认重启后的运行态与当前会话权限，再并行派不同模型子会话做真机验证；最终汇总为 docs/61 报告。'), true)
  assert.equal(isAcknowledgementOnlyText('收到'), true)
  assert.equal(isAcknowledgementOnlyText('好的，我马上处理'), true)
  assert.equal(isAcknowledgementOnlyText('已完成修复，证据在 docs/55'), false, '有结果词不是纯确认')
  assert.equal(isAcknowledgementOnlyText('收到。已完成验证，结论 PASS，证据在 docs/61'), false, '带结果/证据不误报')
  assert.equal(isAcknowledgementOnlyText('PASS ROOT_VERIFIED'), false)
  assert.deepEqual(classifyTurnProgress({ events: [], turn: 1, text: '' }), {
    toolCalls: 0, needsFollowUp: true, reason: 'no_text_no_tools',
  })
  const ack = '收到。先确认重启后的运行态与当前会话权限，再并行派不同模型子会话做真机验证。'
  const ackEvents = [{ type: 'assistant/message', data: { turn: 2, message: { content: [{ type: 'text', text: ack }] } } }]
  assert.equal(classifyTurnProgress({ events: ackEvents, turn: 2, text: ack }).needsFollowUp, true)
  const toolEvents = [
    { type: 'tool/call', data: { turn: 3 } },
    { type: 'assistant/message', data: { turn: 3, message: { content: [{ type: 'text', text: ack }] } } },
  ]
  assert.equal(countTurnToolCalls(toolEvents, 3), 1)
  assert.equal(classifyTurnProgress({ events: toolEvents, turn: 3, text: ack }).needsFollowUp, false)
  assert.equal(countTurnToolCalls([{ type: 'tool/call', data: { turn: 9 } }], 3), 0)
})

test('回执钩子：无工具调用的确认话术原文回执会标“未开工/未完成（需继续跟进）”，不冒充完成', async () => {
  const ack = '收到。先确认重启后的运行态与当前会话权限，再并行派不同模型子会话做真机验证；重点记录并最终汇总为 docs/61 报告。'
  const events = [
    { type: 'turn/start', data: { turn: 7 } },
    { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: '【来自参谋长会话 S，代用户转达，非用户本人输入】\n任务' }] } },
    { type: 'assistant/message', data: { turn: 7, message: { content: [{ type: 'text', text: ack }] } } },
  ]
  const agent = { session: { header: { id: 'T', title: '目标会话' }, snapshotEvents: () => events } }
  const calls = []
  const ctx = {
    sessionController: {
      async state() { return { running: false, pendingInput: [] } },
      async prompt(request) { calls.push(request); return { accepted: true } },
    },
  }
  const receipts = createReceiptTracker()
  receipts.record({ sourceSessionId: 'S', targetSessionId: 'T', requestId: 'r-ack' })
  const result = await notifyPendingReceipts({ ctx, receipts, agent, turn: 7 })
  assert.equal(result.sent, 1)
  assert.equal(result.errors, 0)
  assert.equal(calls.length, 1)
  const body = calls[0].content[0].text
  assert.match(body, /【自动回执 · 回合结束 · 未开工\/未完成（需继续跟进） · 非用户本人输入】/)
  assert.match(body, /本轮没有任何工具调用，只回复了确认\/进行中类文字/)
  assert.match(body, /不要当作完成；请来源会话继续跟进/)
  assert.match(body, /收到。先确认/)
  assert.doesNotMatch(body, /任务完成/)
  // 不是最终完成：pending 仍保留，后续真正有结果时可再发新的回执。
  assert.equal(receipts.pendingForTarget('T').length, 1)
})

test('回执 tracker 持久化：重载后 pending 保留、正文不落盘、同文 hash 去重', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pc-receipt-persist-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = path.join(dir, 'session-receipts.json')
  const a = createReceiptTracker({ storageFile: file })
  a.record({ sourceSessionId: 'S', targetSessionId: 'T', requestId: 'r1', sourceLabel: '参谋长会话' })
  const b = createReceiptTracker({ storageFile: file })
  assert.equal(b.pendingForTarget('T').length, 1)
  assert.equal(b.pendingForTarget('T')[0].requestId, 'r1')
  const secret = '这是一段不应落盘的回执正文'
  b.markReceipt('T', 'S', secret)
  const raw = fs.readFileSync(file, 'utf8')
  assert.equal(raw.includes(secret), false)
  const hash = crypto.createHash('sha256').update(secret, 'utf8').digest('hex')
  const c = createReceiptTracker({ storageFile: file })
  assert.equal(c.pendingForTarget('T')[0].lastReceiptHash, hash)
  c.clearPair({ targetSessionId: 'T', sourceSessionId: 'S' })
  const d = createReceiptTracker({ storageFile: file })
  assert.equal(d.pendingForTarget('T').length, 0)
})

test('回执钩子：session/event 的 turn/end 兜底错误回合（无 turn-stopping）', async (t) => {
  const handlers = {}
  const calls = []
  const ctx = {
    on(name, fn) { handlers[name] = fn; return () => {} },
    sessionController: {
      async state() { return { running: false, pendingInput: [] } },
      async prompt(request) { calls.push(request); return { accepted: true } },
    },
  }
  const receipts = createReceiptTracker()
  receipts.record({ sourceSessionId: 'S', targetSessionId: 'T' })
  const off = registerTurnReceiptHook({ ctx, receipts, logger: { warn() {}, debug() {} } })
  assert.equal(typeof off, 'function')
  const events = [
    { type: 'turn/start', data: { turn: 5 } },
    { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: '【来自参谋长会话 S，代用户转达，非用户本人输入】\n任务' }] } },
    { type: 'assistant/attempt', data: { turn: 5 } },
    { type: 'turn/end', data: { turn: 5, reason: { kind: 'error', error: { message: '429: limit' } } } },
  ]
  const session = { id: 'T', header: { id: 'T', title: '目标会话' }, snapshotEvents: () => events }
  await handlers['session/event'](session, { type: 'turn/end', data: { turn: 5 } })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].sessionId, 'S')
  const body = calls[0].content[0].text
  assert.match(body, /【自动回执 · 回合结束 · 未开工\/未完成（需继续跟进） · 非用户本人输入】/)
  assert.match(body, /本轮没有任何工具调用，也没有文本回复/)
  // 同文再次触发（正常回合 turn-stopping 后再到 turn/end）不会重复发送。
  await handlers['session/event'](session, { type: 'turn/end', data: { turn: 5 } })
  assert.equal(calls.length, 1)
  // 新派活重置去重基线：即使目标又只回了同样的内容，来源也应收到新任务的回执。
  receipts.record({ sourceSessionId: 'S', targetSessionId: 'T', requestId: 'r2' })
  await handlers['session/event'](session, { type: 'turn/end', data: { turn: 5 } })
  assert.equal(calls.length, 2)
  off()
})

test('P7.30 混合回合（异族评审）：同回合既消费来源消息又有用户直接输入 → 标记已消费但本回合不发；尾窗内后续非用户回合仍发', async () => {
  let now = 5_000_000
  const receipts = createReceiptTracker({ now: () => now, tailMs: 60_000 })
  receipts.record({ sourceSessionId: 'S', targetSessionId: 'T' })
  const calls = []
  const ctx = { sessionController: { async state() { return { running: false, pendingInput: [] } }, async prompt(r) { calls.push(r); return { accepted: true } } } }
  const userMsg = (text, kind = 'user') => ({ type: 'user/message', data: { source: { kind }, content: [{ type: 'text', text }] } })
  const asst = (turn, text) => ({ type: 'assistant/message', data: { turn, message: { content: [{ type: 'text', text }] } } })
  const events = [
    { type: 'turn/start', data: { turn: 1 } },
    userMsg('【来自指挥官会话 S，代用户转达，非用户本人输入】\n修复完成，请验收'),
    userMsg('顺便帮我看看另一个项目'),
    asst(1, '好的，已验收'),
  ]
  const agent = { session: { header: { id: 'T' }, snapshotEvents: () => events } }
  const mixed = await notifyPendingReceipts({ ctx, receipts, agent, turn: 1 })
  assert.deepEqual([mixed.sent, mixed.skipped, mixed.mixed], [0, 1, 1])
  assert.equal(calls.length, 0)
  // 已记 consumedAt：尾窗内由子会话回报触发的回合（非用户接管）仍可回执。
  events.push({ type: 'turn/end', data: { turn: 1 } }, { type: 'turn/start', data: { turn: 2 } }, userMsg('Agent x sent a message: done', 'agent-message'), asst(2, '全部完成'))
  const later = await notifyPendingReceipts({ ctx, receipts, agent, turn: 2 })
  assert.equal(later.sent, 1)
  assert.equal(calls.length, 1)
  // 之后用户再次接管 → 丢弃 pending。
  now += 10_000
  events.push({ type: 'turn/end', data: { turn: 2 } }, { type: 'turn/start', data: { turn: 3 } }, userMsg('谢谢'), asst(3, '不客气'))
  const taken = await notifyPendingReceipts({ ctx, receipts, agent, turn: 3 })
  assert.deepEqual([taken.sent, taken.user_takeover], [0, 1])
  assert.equal(receipts.pendingForTarget('T').length, 0)
})

test('P7.28 in-flight 守卫：同一 (target, turn) 的两个钩子重叠执行只发一次', async () => {
  const receipts = createReceiptTracker()
  receipts.record({ sourceSessionId: 'S', targetSessionId: 'T' })
  let release
  const gate = new Promise((resolve) => { release = resolve })
  const calls = []
  const ctx = {
    sessionController: {
      async state() { return { running: false, pendingInput: [] } },
      async prompt(request) { calls.push(request); await gate; return { accepted: true } },
    },
  }
  const agent = {
    session: {
      header: { id: 'T' },
      snapshotEvents: () => [
        { type: 'turn/start', data: { turn: 4 } },
        { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: '【来自参谋长会话 S，代用户转达，非用户本人输入】\n任务' }] } },
        { type: 'assistant/message', data: { turn: 4, message: { content: [{ type: 'text', text: '完成' }] } } },
      ],
    },
  }
  const first = notifyPendingReceipts({ ctx, receipts, agent, turn: 4 })
  const second = await notifyPendingReceipts({ ctx, receipts, agent, turn: 4 })
  assert.deepEqual([second.sent, second.inflight], [0, 1])
  release()
  assert.equal((await first).sent, 1)
  assert.equal(calls.length, 1)
  // 守卫随完成释放：下一回合仍可发。
  assert.equal((await notifyPendingReceipts({ ctx, receipts, agent, turn: 5 })).inflight, undefined)
})

// ── P7.28：2026-12-31 自动回执误投复盘（docs/66）────────────────────────────

test('P7.28 事故复现：重载后目标的显式回报仍识别为回复、不反向登记；多次回报同样；来源再派活重新等待回执', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pc-receipt-p728-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = path.join(dir, 'session-receipts.json')
  const chief = 'session-chief'
  const mroute = 'session-mroute'
  // 23:31Z 参谋长派活给 mroute：pending mroute←chief。
  const before = createReceiptTracker({ storageFile: file })
  before.record({ sourceSessionId: chief, targetSessionId: mroute, requestId: 'dispatch-1', sourceLabel: '参谋长会话' })
  // 23:40Z profile 改写触发插件重载：新实例从盘上恢复（0.9.45 时代这里是空表）。
  const after = createReceiptTracker({ storageFile: file })
  assert.equal(after.pendingForTarget(mroute).length, 1)
  // 23:41Z mroute 显式回报参谋长：识别为回复 → 不登记 chief←mroute。
  assert.equal(after.noteReply({ targetSessionId: mroute, sourceSessionId: chief }), true)
  assert.equal(after.pendingForTarget(chief).length, 0, '参谋长回合结束不得回执 mroute')
  assert.equal(after.pendingForTarget(mroute).length, 0, '已回复的 pending 不再自动回执')
  // 同一来源的第二次回报仍是回复（条目保留到 TTL，而不是被删除）。
  assert.equal(after.noteReply({ targetSessionId: mroute, sourceSessionId: chief }), true)
  assert.equal(after.pendingForTarget(chief).length, 0)
  assert.equal(after.size(), 0)
  // 旧名 clearPair 语义一致：标记已回复而非删除，之后仍能识别回复。
  assert.equal(after.clearPair({ targetSessionId: mroute, sourceSessionId: chief }), true)
  assert.equal(after.noteReply({ targetSessionId: mroute, sourceSessionId: chief }), true)
  // 参谋长再次派活：重新等待回执。
  after.record({ sourceSessionId: chief, targetSessionId: mroute, requestId: 'dispatch-2' })
  const rearmed = after.pendingForTarget(mroute)
  assert.equal(rearmed.length, 1)
  assert.equal(rearmed[0].repliedAt, 0)
  assert.equal(rearmed[0].requestId, 'dispatch-2')
  assert.equal(rearmed[0].count, 2)
  // 真正无派活关系的发送才反向登记（设计内：发送方会收到收尾回执）。
  assert.equal(after.noteReply({ targetSessionId: mroute, sourceSessionId: 'session-stranger' }), false)
  // 落盘只含元数据。
  const raw = fs.readFileSync(file, 'utf8')
  assert.equal(raw.includes('lastReceiptText'), false)
  assert.ok(raw.includes('"repliedAt"'))
})

test('P7.28 回合级回执范围：只有消费了来源消息的回合（及尾窗内后续回合）才回执；无关回合不发，尾窗过后丢弃', async () => {
  let now = 1_000_000
  const receipts = createReceiptTracker({ now: () => now, tailMs: 60_000 })
  receipts.record({ sourceSessionId: 'S', targetSessionId: 'T', requestId: 'r1' })
  const calls = []
  const ctx = {
    sessionController: {
      async state() { return { running: false, pendingInput: [] } },
      async prompt(request) { calls.push(request); return { accepted: true } },
    },
  }
  const userMsg = (text, kind = 'user') => ({ type: 'user/message', data: { source: { kind }, content: [{ type: 'text', text }] } })
  const asst = (turn, text) => ({ type: 'assistant/message', data: { turn, message: { content: [{ type: 'text', text }] } } })
  const events = []
  const agent = { session: { header: { id: 'T', title: 'T' }, snapshotEvents: () => events } }
  const run = (turn) => notifyPendingReceipts({ ctx, receipts, agent, turn })

  // 回合 1：用户自己说话，与 S 无关 → 不发、保留 pending。
  events.push({ type: 'turn/start', data: { turn: 1 } }, userMsg('用户随口一说'), asst(1, '回合1结束'))
  let result = await run(1)
  assert.deepEqual([result.sent, result.skipped, result.errors, result.not_consumed], [0, 1, 0, 1])
  assert.equal(calls.length, 0)
  assert.equal(receipts.pendingForTarget('T').length, 1)
  // 回合 2：消费了 S 的跨会话消息 → 发。
  events.push({ type: 'turn/end', data: { turn: 1 } }, { type: 'turn/start', data: { turn: 2 } },
    userMsg('【来自参谋长会话 S，代用户转达，非用户本人输入】\n去修 bug'), asst(2, '已派子会话，等回报'))
  result = await run(2)
  assert.deepEqual([result.sent, result.skipped, result.errors], [1, 0, 0])
  assert.equal(calls.length, 1)
  assert.match(calls[0].content[0].text, /已派子会话/)
  // 回合 3：子会话回报触发（不是 S 的消息），尾窗内 → 仍发（覆盖最终结果）。
  now += 10_000
  events.push({ type: 'turn/end', data: { turn: 2 } }, { type: 'turn/start', data: { turn: 3 } },
    userMsg('Agent x sent a message: done', 'agent-message'), asst(3, '已完成修复'))
  result = await run(3)
  assert.deepEqual([result.sent, result.skipped, result.errors], [1, 0, 0])
  assert.equal(calls.length, 2)
  assert.match(calls[1].content[0].text, /已完成修复/)
  // 回合 4：尾窗内，但用户亲自接管（人类直接输入、无跨会话标记）→ 丢弃 pending，不再回执。
  events.push({ type: 'turn/end', data: { turn: 3 } }, { type: 'turn/start', data: { turn: 4 } },
    userMsg('元方法论的项目，我把基于V1构建的流程生成的产物发给了设计者……'), asst(4, '已转给元方法论根会话'))
  result = await run(4)
  assert.deepEqual([result.sent, result.skipped, result.errors, result.dropped, result.user_takeover], [0, 0, 0, 1, 1])
  assert.equal(calls.length, 2)
  assert.equal(receipts.pendingForTarget('T').length, 0)
  // 回合里只有「关于 S 的自动回执通知」不算消费 S 的消息（避免回执回执）；提到 id 的人类输入也不算。
  receipts.record({ sourceSessionId: 'S', targetSessionId: 'T', requestId: 'r2' })
  events.push({ type: 'turn/end', data: { turn: 4 } }, { type: 'turn/start', data: { turn: 5 } },
    userMsg('【自动回执 · 回合结束 · 非用户本人输入】任务会话 S 已结束本轮：xx'), asst(5, '收到通知'))
  result = await run(5)
  assert.deepEqual([result.sent, result.not_consumed], [0, 1])
  assert.equal(calls.length, 2)
  assert.equal(receipts.pendingForTarget('T').length, 1)
  events.push({ type: 'turn/end', data: { turn: 5 } }, { type: 'turn/start', data: { turn: 6 } },
    userMsg('你去看看 S 那个会话怎么样了'), asst(6, '好的'))
  result = await run(6)
  assert.deepEqual([result.sent, result.not_consumed], [0, 1], '仅提到来源 id 的人类输入不算消费')
  // 尾窗过期：先消费（发第 3 条），之后子会话回报晚于尾窗 → 丢弃。
  events.push({ type: 'turn/end', data: { turn: 6 } }, { type: 'turn/start', data: { turn: 7 } },
    userMsg('【来自参谋长会话 S，代用户转达，非用户本人输入】\n再来'), asst(7, '开始'))
  result = await run(7)
  assert.equal(result.sent, 1)
  now += 61_000
  events.push({ type: 'turn/end', data: { turn: 7 } }, { type: 'turn/start', data: { turn: 8 } },
    userMsg('Agent x sent a message: late', 'agent-message'), asst(8, '最终完成'))
  result = await run(8)
  assert.deepEqual([result.sent, result.dropped], [0, 1])
  assert.equal(calls.length, 3)
  assert.equal(receipts.pendingForTarget('T').length, 0)
})

test('P7.28 回执只 queue 不 steer：目标正在运行也不打断其回合，审计如实记 target_running', async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pc-receipt-queue-'))
  t.after(() => fs.rmSync(home, { recursive: true, force: true }))
  const receipts = createReceiptTracker()
  receipts.record({ sourceSessionId: 'S', targetSessionId: 'T' })
  const calls = []
  const ctx = {
    sessionController: {
      async state() { return { running: true, pendingInput: [] } },
      async prompt(request) { calls.push(request); return { accepted: true } },
    },
  }
  const agent = {
    session: {
      header: { id: 'T' },
      snapshotEvents: () => [
        { type: 'turn/start', data: { turn: 2 } },
        { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: '【来自参谋长会话 S，代用户转达，非用户本人输入】\n任务' }] } },
        { type: 'assistant/message', data: { turn: 2, message: { content: [{ type: 'text', text: '阶段结果' }] } } },
      ],
    },
  }
  const result = await notifyPendingReceipts({ ctx, receipts, agent, turn: 2, homeDir: home })
  assert.equal(result.sent, 1)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].sessionId, 'S')
  assert.equal(calls[0].mode, 'queue')
  const audit = fs.readFileSync(path.join(home, 'personal-core', 'audit', 'session-send.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
  assert.equal(audit.length, 1)
  assert.equal(audit[0].delivery_mode, 'auto-receipt')
  assert.equal(audit[0].target_running, true)
})

test('P7.28 回执条数上限：同一 pending 发满 RECEIPT_MAX_PER_ENTRY 后，后续无关回合丢弃 pending', async () => {
  const receipts = createReceiptTracker()
  receipts.record({ sourceSessionId: 'S', targetSessionId: 'T' })
  const calls = []
  const ctx = { sessionController: { async state() { return { running: false, pendingInput: [] } }, async prompt(r) { calls.push(r); return { accepted: true } } } }
  const userMsg = (text, kind = 'user') => ({ type: 'user/message', data: { source: { kind }, content: [{ type: 'text', text }] } })
  const asst = (turn, text) => ({ type: 'assistant/message', data: { turn, message: { content: [{ type: 'text', text }] } } })
  const events = [{ type: 'turn/start', data: { turn: 1 } }, userMsg('【来自参谋长会话 S，代用户转达，非用户本人输入】\n开始'), asst(1, 't1')]
  const agent = { session: { header: { id: 'T' }, snapshotEvents: () => events } }
  let turn = 1
  for (let i = 1; i <= RECEIPT_MAX_PER_ENTRY; i += 1) {
    const result = await notifyPendingReceipts({ ctx, receipts, agent, turn })
    assert.equal(result.sent, 1, `第 ${i} 条应发出`)
    turn += 1
    events.push({ type: 'turn/end', data: { turn: turn - 1 } }, { type: 'turn/start', data: { turn } }, userMsg('子会话回报', 'agent-message'), asst(turn, `t${turn}`))
  }
  assert.equal(calls.length, RECEIPT_MAX_PER_ENTRY)
  const overflow = await notifyPendingReceipts({ ctx, receipts, agent, turn })
  assert.deepEqual([overflow.sent, overflow.dropped], [0, 1])
  assert.equal(calls.length, RECEIPT_MAX_PER_ENTRY)
  assert.equal(receipts.pendingForTarget('T').length, 0)
})

test('P7.28 回合切片：无 turn 标注/无 user/message 时 fail-closed 不发；turn/end 兜底时当前回合的 end 不算边界', async () => {
  assert.equal(turnEventSlice([], 3), null)
  assert.equal(turnEventSlice([{ type: 'user/message', data: {} }], undefined), null)
  assert.equal(turnEventSlice([{ type: 'user/message', data: {} }, { type: 'assistant/message', data: {} }], 3), null, '没有任何 turn 标注 → null')
  // 边界：更早回合的事件与不带 turn 的 turn/end。
  const slice = turnEventSlice([
    { type: 'assistant/message', data: { turn: 2 } },
    { type: 'turn/end', data: {} },
    { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: '【来自参谋长会话 S】' }] } },
    { type: 'assistant/message', data: { turn: 3 } },
    { type: 'turn/end', data: { turn: 3, reason: { kind: 'error' } } },
  ], 3)
  assert.equal(slice.length, 3)
  assert.equal(turnConsumedFrom(slice, 'S'), true)
  assert.equal(turnConsumedFrom(slice, 'S-other'), false)
  // 快照里没有 user/message（旧事件形态/被过滤）：无法判定 → fail-closed 不发，pending 保留。
  const receipts = createReceiptTracker()
  receipts.record({ sourceSessionId: 'S', targetSessionId: 'T' })
  const calls = []
  const ctx = { sessionController: { async state() { return { running: false, pendingInput: [] } }, async prompt(r) { calls.push(r); return { accepted: true } } } }
  const agent = { session: { header: { id: 'T' }, snapshotEvents: () => [{ type: 'assistant/message', data: { turn: 9, message: { content: [{ type: 'text', text: '旧形态' }] } } }] } }
  const result = await notifyPendingReceipts({ ctx, receipts, agent, turn: 9, logger: { debug() {}, warn() {} } })
  assert.deepEqual([result.sent, result.skipped, result.unscoped], [0, 1, 1])
  assert.equal(calls.length, 0)
  assert.equal(receipts.pendingForTarget('T').length, 1)
  // 有 user/message 但没有 turn 编号：同样无法切出回合 → 不发。
  const noTurn = await notifyPendingReceipts({ ctx, receipts, agent: { session: { header: { id: 'T' }, snapshotEvents: () => [{ type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'x' }] } }] } } })
  assert.deepEqual([noTurn.sent, noTurn.unscoped], [0, 1])
  assert.equal(calls.length, 0)
})
