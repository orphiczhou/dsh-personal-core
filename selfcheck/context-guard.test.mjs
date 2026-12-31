import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  buildContextGuardBlock,
  CONTEXT_GUARD_WARN_PERCENT,
  CONTEXT_GUARD_FORCE_PERCENT,
  buildFocusBlock,
  CHIEF_STYLE_BLOCK,
} from '../lib/persona.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8')

test('P0-3 上下文护栏：<50% 不注入，50% 提醒，≥65% 强制交棒', () => {
  assert.equal(CONTEXT_GUARD_WARN_PERCENT, 50)
  assert.equal(CONTEXT_GUARD_FORCE_PERCENT, 65)
  assert.equal(buildContextGuardBlock({ pressureTokens: 49, contextWindow: 100 }), '')
  assert.equal(buildContextGuardBlock({}), '')
  assert.equal(buildContextGuardBlock({ pressureTokens: 100, contextWindow: 0 }), '')
  const warn = buildContextGuardBlock({ pressureTokens: 50, contextWindow: 100 })
  assert.match(warn, /自动护栏 · 提醒档 50–64%/)
  assert.match(warn, /50% 提醒线/)
  assert.match(warn, /session_handoff/)
  // 同一档内文本完全稳定（不随精确百分比每步改写系统头部/前缀缓存）。
  assert.equal(warn, buildContextGuardBlock({ pressureTokens: 64, contextWindow: 100 }))
  const strong = buildContextGuardBlock({ pressureTokens: 65, contextWindow: 100 })
  assert.match(strong, /自动护栏 · 强制交棒档 ≥65%/)
  assert.match(strong, /强制交棒线/)
  assert.match(strong, /session_handoff \{action:"handoff"\}/)
  const high = buildContextGuardBlock({ pressureTokens: 220, contextWindow: 100 })
  assert.equal(high, strong)
  // chief-preset 子会话只要求收尾并向父会话回报，不要求调用它未必拥有的 session_handoff。
  const childWarn = buildContextGuardBlock({ pressureTokens: 50, contextWindow: 100 }, { isRoot: false })
  assert.match(childWarn, /回报父会话参谋长/)
  assert.doesNotMatch(childWarn, /session_handoff/)
  const childForce = buildContextGuardBlock({ pressureTokens: 70, contextWindow: 100 }, { isRoot: false })
  assert.match(childForce, /强制收尾线/)
  assert.doesNotMatch(childForce, /session_handoff/)
})

test('P0-1 聚焦块自动带出当前项目根会话；路由句已移入回复规约（P7.28 聚焦块治理）', () => {
  const active = {
    id: 'p1', title: 'P1', name: 'P1', path: 'D:\\Proj', goal: '目标', next: '下一步', status: 'active',
    active_root_session_id: 'session-root-1',
    root_sessions: [{ id: 'session-root-1', title: '项目根会话' }],
  }
  const context = { agent: { session: { header: { id: 's', cwd: 'D:\\DSH助理' } } } }
  const block = buildFocusBlock(context, { assistant_workspace: 'D:\\DSH助理' }, { active: () => active })
  // P7.28：根会话行压缩为「短 id「标题」」，固定的路由/派活说明不再每步重注入。
  assert.match(block, /状态：active｜根会话：root-1「项目根会话」/)
  assert.doesNotMatch(block, /项目内实现\/修复\/调研用 assistant_session_send 派给它/)
  assert.doesNotMatch(block, /参谋长的子会话只接一次性只读\/红队\/简报/)
  assert.match(CHIEF_STYLE_BLOCK, /参谋长自己的子会话只接一次性只读\/红队\/简报/)
})

test('P0-3/prompt wiring：index.js 注册 tokenMeter 动态护栏段并排在 style 之后', () => {
  const index = read('index.js')
  assert.ok(index.includes("ctx.systemPrompt.variable('personal_core_context_guard'"))
  assert.ok(index.includes("text: '{{personal_core_context_guard}}'"))
  assert.ok(index.includes("ctx.get('tokenMeter')"))
  assert.match(index, /buildContextGuardBlock\(meter\.contextPressure\(session\), \{ isRoot: isRootAgent\(agent\) \}\)/)
  assert.match(index, /context_guard: 8997/)
})
