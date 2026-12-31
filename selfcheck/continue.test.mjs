import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createContinueTool } from '../lib/tools/run.js'

function makeProject(overrides = {}) {
  return {
    id: 'p_demo',
    title: '演示项目',
    path: 'D:/demo-project',
    goal: '',
    next: '',
    last_session_id: 'child-session-1',
    last_child_name: 'kid',
    ...overrides,
  }
}

function makeTool({ sendMessage, agents }) {
  const project = makeProject()
  const updates = []
  const ctx = {
    subagents: { sendMessage },
    get(name) {
      return name === 'agents' ? agents : undefined
    },
  }
  const projects = {
    get: () => project,
    active: () => project,
    update(id, patch) {
      updates.push({ id, patch })
    },
  }
  return { tool: createContinueTool({ ctx, config: {}, projects }), updates }
}

const caller = { session: { header: { id: 'caller-session' } } }
const exec = { agent: caller }

function unauthorizedError() {
  return Object.assign(new Error('subagent membership in the active tree could not be verified'), {
    code: 'UNAUTHORIZED',
  })
}

test('continue: 同树 sendMessage 成功时不触发恢复', async () => {
  let resumeCalled = false
  const sent = []
  const { tool, updates } = makeTool({
    sendMessage: async (agent, targetId, content, options) => {
      sent.push({ agent, targetId, content, options })
      return 'msg-1'
    },
    agents: {
      async resume() {
        resumeCalled = true
        return { agent: { followup() {} } }
      },
      get() {
        throw new Error('同树成功时不应调用 agents.get')
      },
    },
  })
  const text = await tool.execute({ message: '继续推进' }, exec)
  assert.match(text, /已发送给子会话 kid/)
  assert.match(text, /messageId=msg-1/)
  assert.equal(resumeCalled, false, '同树成功不触发 resume')
  assert.equal(sent.length, 1)
  assert.equal(sent[0].targetId, 'child-session-1')
  assert.equal(sent[0].content[0].text, '继续推进')
  assert.equal(updates.length, 1)
})

test('continue: UNAUTHORIZED 后 resume + followup 降级成功', async () => {
  const delivered = []
  let resumeOptions
  const { tool, updates } = makeTool({
    sendMessage: async () => {
      throw unauthorizedError()
    },
    agents: {
      async resume(options) {
        resumeOptions = options
        return {
          agent: {
            followup(message) {
              delivered.push(message)
            },
          },
        }
      },
      get() {
        throw new Error('resume 成功后不应调用 agents.get')
      },
    },
  })
  const text = await tool.execute({ message: '跨会话继续' }, exec)
  assert.match(text, /已通过恢复会话继续（跨参谋长会话）/)
  assert.match(text, /mode=followup/)
  assert.equal(resumeOptions.resumeSessionId, 'child-session-1')
  assert.equal(delivered.length, 1)
  const message = delivered[0]
  assert.equal(message.role, 'user')
  assert.equal(message.content[0].type, 'text')
  assert.equal(
    message.content[0].text,
    '【来自参谋长会话 caller-session，代用户转达，非用户本人输入】\n跨会话继续',
  )
  assert.deepEqual(message.source, { kind: 'user' })
  assert.match(message.id, /^[0-9a-f-]{36}$/i)
  assert.equal(updates.length, 1)
})

test('continue: resume 失败且无活会话时报中文“无法继续”', async () => {
  const { tool, updates } = makeTool({
    sendMessage: async () => {
      throw unauthorizedError()
    },
    agents: {
      async resume() {
        throw new Error('cannot resume: session persistence is not configured')
      },
      get() {
        return undefined
      },
    },
  })
  await assert.rejects(tool.execute({ message: '继续' }, exec), /无法继续该子会话/)
  assert.equal(updates.length, 0)
})

test('continue: resume 不可用时通过 get 取活 Agent 并 steer 投递', async () => {
  const delivered = []
  const live = {
    steer(message) {
      delivered.push(message)
    },
  }
  const { tool } = makeTool({
    sendMessage: async () => {
      throw unauthorizedError()
    },
    agents: {
      async resume() {
        throw new Error('agent already live in another tree')
      },
      get(id) {
        assert.equal(id, 'child-session-1')
        return live
      },
    },
  })
  const text = await tool.execute({ message: '接着干' }, exec)
  assert.match(text, /已通过恢复会话继续（跨参谋长会话）/)
  assert.match(text, /mode=steer/)
  assert.equal(delivered.length, 1)
  assert.equal(
    delivered[0].content[0].text,
    '【来自参谋长会话 caller-session，代用户转达，非用户本人输入】\n接着干',
  )
})

test('continue: 非跨树错误直接转译中文且不触发恢复', async () => {
  let resumeCalled = false
  const notFound = Object.assign(new Error('target not found'), { code: 'AGENT_NOT_FOUND' })
  const { tool } = makeTool({
    sendMessage: async () => {
      throw notFound
    },
    agents: {
      async resume() {
        resumeCalled = true
        return { agent: { followup() {} } }
      },
      get() {
        return undefined
      },
    },
  })
  await assert.rejects(tool.execute({ message: '继续' }, exec), /无法继续该子会话/)
  assert.equal(resumeCalled, false, '非授权错误不走恢复降级')
})

test('continue 复核：子会话调用被拒（chief preset 子会话也不再跨会话续聊）', async () => {
  let sent = 0
  const { tool } = makeTool({
    sendMessage: async () => { sent += 1; return 'msg-x' },
    agents: undefined,
  })
  const subExec = { agent: { session: { header: { id: 'S-child', parentSession: 'S-parent' } } } }
  await assert.rejects(
    () => tool.execute({ message: '越权续聊' }, subExec),
    /仅参谋长第一层/,
  )
  assert.equal(sent, 0)
})

test('continue 复核：未登记 UUID 跨树恢复必须由当前参谋长直接派出并校验 parentSession', async () => {
  const rawId = '123e4567-e89b-12d3-a456-426614174000'
  let resumeCalled = 0
  let delivered = 0
  const { tool } = makeTool({
    sendMessage: async () => { throw unauthorizedError() },
    agents: {
      async resume() {
        resumeCalled += 1
        return {
          agent: {
            session: { header: { parentSession: 'someone-else' } },
            followup() { delivered += 1 },
          },
        }
      },
      get() { return undefined },
    },
  })
  await assert.rejects(
    () => tool.execute({ message: '越权续聊', session: rawId }, exec),
    /未登记 UUID 只允许/,
  )
  assert.equal(resumeCalled, 1)
  assert.equal(delivered, 0, '所有权校验失败时不得投递')
})

test('continue 复核：session- 前缀归一化；直接下级 UUID 可续聊且跨树消息带来源标记', async () => {
  const rawId = '123e4567-e89b-12d3-a456-426614174000'
  let sentTargetId = ''
  let resumedId = ''
  const delivered = []
  const { tool } = makeTool({
    sendMessage: async (_agent, targetId) => {
      sentTargetId = targetId
      throw unauthorizedError()
    },
    agents: {
      async resume(options) {
        resumedId = options.resumeSessionId
        return {
          agent: {
            session: { header: { parentSession: 'caller-session' } },
            followup(message) { delivered.push(message) },
          },
        }
      },
      get() { return undefined },
    },
  })
  const text = await tool.execute({ message: '继续推进', session: `session-${rawId}` }, exec)
  assert.match(text, /已通过恢复会话继续/)
  assert.equal(sentTargetId, rawId)
  assert.equal(resumedId, rawId)
  assert.equal(delivered.length, 1)
  assert.equal(delivered[0].source.kind, 'user')
  assert.equal(
    delivered[0].content[0].text,
    '【来自参谋长会话 caller-session，代用户转达，非用户本人输入】\n继续推进',
  )
})

test('continue 复核：index.js 只对 assistant_continue 使用 chiefRootWhen', () => {
  const source = fs.readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  assert.match(source, /toolName === 'assistant_continue' \? chiefRootWhen\(toolName\) : chiefWhen\(toolName\)/)
})
