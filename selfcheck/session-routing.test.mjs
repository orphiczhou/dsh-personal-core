import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createDialogTools } from '../lib/tools/dialog.js'
import { createContinueTool } from '../lib/tools/run.js'
import { createReceiptTracker } from '../lib/tools/receipts.js'

const WORKSPACE = 'D:\\tmp\\pc-routing-assistant'

test('P0-2：assistant_session_send 对子会话目标走 subagents.sendMessage，不走 sessionController.prompt', async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pc-sub-send-'))
  t.after(() => fs.rmSync(home, { recursive: true, force: true }))
  const subagentTarget = {
    sessionId: 'S-sub', parentSessionId: 'S-parent', cwd: 'D:\\tmp\\proj',
    projections: { values: { title: '子会话' } },
  }
  let promptCalls = 0
  const sent = []
  const ctx = {
    sessionController: {
      async list() { return { items: [subagentTarget] } },
      async state() { throw new Error('state should not be needed for subagent message') },
      async prompt() { promptCalls += 1; throw new Error('sessionController.prompt should not be called') },
      async events() { return { records: [], hasMore: false } },
    },
    sessions: { get() { return undefined } },
    subagents: {
      async sendMessage(agent, targetId, content, options) {
        sent.push({ agent, targetId, content, options })
        return 'sub-msg-1'
      },
    },
    get() { return undefined },
  }
  const config = { assistant_workspace: WORKSPACE, session_send_enabled: true, session_send_confirm: false }
  const [, sendTool] = createDialogTools({ ctx, config, homeDir: home })
  const exec = { agent: { session: { header: { id: 'S-source', cwd: WORKSPACE } } } }
  const result = await sendTool.execute({ session_id: 'S-sub', text: '请处理' }, exec)
  assert.equal(promptCalls, 0)
  assert.equal(sent.length, 1)
  assert.equal(sent[0].targetId, 'S-sub')
  assert.match(sent[0].content[0].text, /来自参谋长会话 S-source/)
  assert.equal(result.delivery.mode, 'subagent-message')
  assert.equal(result.target.parent_session_id, 'S-parent')
})

test('P0-2：assistant_continue 可直接续聊未登记的 assistant_dispatch 子会话 UUID', async () => {
  const project = { id: 'p1', title: 'P1', path: 'D:\\tmp\\p1', sessions: [], last_session_id: '' }
  const projects = { active: () => project, get: () => project }
  const sent = []
  const ctx = {
    subagents: {
      async sendMessage(agent, targetId, content) {
        sent.push({ agent, targetId, content })
        return 'msg-1'
      },
    },
  }
  const tool = createContinueTool({ ctx, config: {}, projects })
  const rawId = '123e4567-e89b-12d3-a456-426614174000'
  const out = await tool.execute({ message: '继续推进', session: rawId }, { agent: { session: { header: { id: 'S-chief' } } } })
  assert.match(out, /已发送给子会话/)
  assert.equal(sent.length, 1)
  assert.equal(sent[0].targetId, rawId)
  await assert.rejects(
    () => tool.execute(
      { message: '找不到', session: 'missing-session' },
      { agent: { session: { header: { id: 'S-chief' } } } },
    ),
    /找不到指定子会话/,
  )
})

test('P0-2：assistant_session_send 成功投递登记 target←source 待回执；反向显式回报清除 pending', async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pc-sub-receipt-'))
  t.after(() => fs.rmSync(home, { recursive: true, force: true }))
  const sessions = [
    { sessionId: 'S-a', cwd: WORKSPACE, projections: { values: { title: 'A' } } },
    { sessionId: 'S-b', cwd: WORKSPACE, projections: { values: { title: 'B' } } },
  ]
  const prompts = []
  const ctx = {
    sessionController: {
      async list() { return { items: sessions } },
      async state() { return { running: false, pendingInput: [] } },
      async prompt(req) { prompts.push(req); return { accepted: true } },
      async events() { return { records: [], hasMore: false } },
    },
    sessions: { get() { return undefined } },
    get() { return undefined },
  }
  const receipts = createReceiptTracker()
  const config = { assistant_workspace: WORKSPACE, session_send_enabled: true, session_send_confirm: false }
  const [, sendTool] = createDialogTools({ ctx, config, homeDir: home, receipts })
  const execA = { agent: { session: { header: { id: 'S-a', cwd: WORKSPACE } } } }
  const execB = { agent: { session: { header: { id: 'S-b', cwd: WORKSPACE } } } }
  // P7.30：只有显式 kind=dispatch 才登记待回执；不传 kind 视为回报/通知，不登记。
  const plain = await sendTool.execute({ session_id: 'S-b', text: '请处理任务' }, execA)
  assert.equal(plain.receipt.state, 'none')
  assert.equal(receipts.pendingForTarget('S-b').length, 0)
  await sendTool.execute({ session_id: 'S-b', text: '请处理任务', kind: 'dispatch' }, execA)
  let pending = receipts.pendingForTarget('S-b')
  assert.equal(pending.length, 1)
  assert.equal(pending[0].sourceSessionId, 'S-a')
  const firstRequestId = prompts[prompts.length - 1].requestId
  assert.equal(pending[0].requestId, firstRequestId)
  // B 主动回报 A（缺省 report）：只标记 B←A 的 pending 已回复，不再反向登记（避免“回执的回执”噪声）。
  const reply = await sendTool.execute({ session_id: 'S-a', text: '已完成' }, execB)
  assert.equal(reply.receipt.state, 'reply')
  assert.equal(receipts.pendingForTarget('S-b').length, 0)
  assert.equal(receipts.pendingForTarget('S-a').length, 0)
})
