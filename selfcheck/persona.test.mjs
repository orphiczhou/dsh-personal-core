import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ensurePersonaFiles, setPersonaReadonly, readPersona, buildIdentityBlock, buildFocusBlock, buildMemoryBlock, buildOperatingBlock, inflightDispatchLine, projectActivityLine, FOCUS_BLOCK_MAX_CHARS, CHIEF_STYLE_BLOCK } from '../lib/persona.js'
import { createBriefTool } from '../lib/tools/brief.js'
import { createReceiptTracker } from '../lib/tools/receipts.js'
import { ProjectStore } from '../lib/projects.js'
import { MemoryStore } from '../lib/memory.js'
import { personaDir } from '../lib/paths.js'

function tempHome() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'personal-core-'))
}

const CONFIG = {
  assistant_workspace: 'D:\\DSH助理',
  identity_scope: 'assistant',
  memory_boot_chars: 2000,
}

/** 构造 assemble context 形状：{ agent: { session: { header: { id, cwd } } } }。 */
function contextWithCwd(cwd) {
  return { agent: { session: { header: { id: 'sess-1', cwd } } } }
}

test('persona: 默认文件生成 + 幂等不覆盖', () => {
  const home = tempHome()
  const written = ensurePersonaFiles(home, null)
  assert.deepEqual([...written].sort(), ['IDENTITY.md', 'RELATIONSHIP.md', 'SOUL.md'])
  // P4-F：默认写盘后设只读（对齐 OpenClaw chmod 444）；测试改写前先解锁，断言不变。
  setPersonaReadonly(home, false)
  // 用户改写后再次 ensure 不覆盖
  fs.writeFileSync(path.join(personaDir(home), 'SOUL.md'), '用户自定义灵魂', 'utf8')
  ensurePersonaFiles(home, null)
  assert.equal(fs.readFileSync(path.join(personaDir(home), 'SOUL.md'), 'utf8'), '用户自定义灵魂')
})

test('persona: readPersona 缺文件回落默认', () => {
  const home = tempHome()
  const persona = readPersona(home)
  assert.ok(persona.soul.length > 0)
  assert.ok(persona.identity.includes('参谋长'))
})

test('persona: 非参谋长会话返回空串', () => {
  const home = tempHome()
  ensurePersonaFiles(home, null)
  const other = contextWithCwd('D:\\别的目录')
  const projects = new ProjectStore(home)
  const memory = new MemoryStore(home)
  assert.equal(buildIdentityBlock(other, CONFIG, home), '')
  assert.equal(buildFocusBlock(other, CONFIG, projects), '')
  assert.equal(buildMemoryBlock(other, CONFIG, memory, projects, new Map()), '')
  assert.equal(buildOperatingBlock(other, CONFIG, home), '')
})

test('persona: OPERATING.md 工作规则块（参谋长会话注入，含 M0 移植内容）', () => {
  const home = tempHome()
  ensurePersonaFiles(home, null)
  fs.writeFileSync(
    path.join(personaDir(home), 'OPERATING.md'),
    '# OPERATING\n\n## 记忆纪律\n- 写下来，不要「心里记着」。\n',
    'utf8',
  )
  const block = buildOperatingBlock(contextWithCwd('D:\\DSH助理'), CONFIG, home)
  assert.match(block, /^## 工作规则/)
  assert.match(block, /写下来/)
})

test('persona: 参谋长身份块包含三段（大小写无关路径匹配）', () => {
  const home = tempHome()
  ensurePersonaFiles(home, null)
  const block = buildIdentityBlock(contextWithCwd('d:\\dsh助理'), CONFIG, home)
  assert.ok(block.includes('## 你是谁'))
  assert.ok(block.includes('## 立场与风格'))
  assert.ok(block.includes('## 与用户的关系'))
  assert.ok(block.includes('参谋长'))
  assert.ok(!block.includes('\n# 身份'), '不应重复 H1 标题')
  assert.ok(!block.includes('\n# 灵魂'), '不应重复 H1 标题')
})

test('persona: identity_scope=all 时所有会话注入', () => {
  const home = tempHome()
  ensurePersonaFiles(home, null)
  const block = buildIdentityBlock(contextWithCwd('D:\\任意'), { ...CONFIG, identity_scope: 'all' }, home)
  assert.ok(block.includes('## 你是谁'))
})

test('persona: focus 块无/有激活项目', () => {
  const home = tempHome()
  const projects = new ProjectStore(home)
  const ctxAssistant = contextWithCwd(CONFIG.assistant_workspace)
  const noActive = buildFocusBlock(ctxAssistant, CONFIG, projects)
  assert.ok(noActive.includes('没有激活项目'))
  const dir = path.join(home, 'p')
  fs.mkdirSync(dir, { recursive: true })
  projects.add({ path: dir, goal: '完成P0', next: '写selfcheck' })
  const withActive = buildFocusBlock(ctxAssistant, CONFIG, projects)
  assert.ok(withActive.includes('## 当前聚焦'))
  assert.ok(withActive.includes('完成P0'))
  assert.ok(withActive.includes('写selfcheck'))
  // 回归（2026-12-31）：项目册字段是 title，不是 name；曾长期注入「激活项目：undefined」。
  assert.ok(withActive.includes(`激活项目：p（${dir}）`), withActive)
  assert.equal(withActive.includes('undefined'), false)
})

test('persona: focus 块 P7.31 陈旧标记——goal/next 超 7 天未更新标「可能过期」，新鲜不标', () => {
  const now = new Date('2026-12-31T06:00:00Z')
  const stale = new Date('2026-12-20T00:00:00Z').toISOString()
  const fresh = new Date('2026-12-30T00:00:00Z').toISOString()
  const store = {
    active: () => ({ id: 'p1', title: 'dsh-personal-core', path: 'D:\\Codes\\dsh-personal-core', goal: '解析 Proma Bot', next: '做项目动态后台统计', status: 'active', goal_updated_at: fresh, next_updated_at: stale }),
    list: () => [],
  }
  const block = buildFocusBlock({ agent: { session: { header: { id: 'sess-1', cwd: CONFIG.assistant_workspace } } } }, CONFIG, store, undefined, { now: now.getTime() })
  assert.match(block, /目标：解析 Proma Bot$/m)
  assert.match(block, /下一步：做项目动态后台统计（⚠ 12-20 更新，可能过期）$/m)
  assert.ok(CHIEF_STYLE_BLOCK.includes('项目的 `next` 一旦完成就改写或清空'), '回复规约要求收口时改写/清空 next')
})

test('persona: focus 块 P7.28 治理——在途派活来自回执账本、项目动态只列近 1 小时、总长 ≤1000、路由说明移入回复规约', () => {
  const home = tempHome()
  const projects = new ProjectStore(home)
  const ctxAssistant = contextWithCwd(CONFIG.assistant_workspace)
  const now = Date.now()
  // 在途派活：当前会话 sess-1 派出的 pending（另一会话派出的不显示）。
  let clock = now - 10 * 60_000
  const receipts = createReceiptTracker({ now: () => clock })
  receipts.record({ sourceSessionId: 'sess-1', targetSessionId: 'session-aaaaaaaa-1', targetTitle: 'pc 根会话', requestId: 'r1' })
  receipts.record({ sourceSessionId: 'sess-1', targetSessionId: 'session-bbbbbbbb-2', requestId: 'r2' })
  receipts.record({ sourceSessionId: 'sess-other', targetSessionId: 'session-cccccccc-3', requestId: 'r3' })
  clock = now
  // 项目动态：一个 30 分钟前有动态（近 1 小时），一个 3 分钟前（正在活跃，排前），一个 2 小时前（不列），一个未统计（不列）。
  for (const [title, minutesAgo] of [['热项目', 30], ['冷项目', 120], ['无统计', null], ['更热项目', 3]]) {
    const dir = path.join(home, title)
    fs.mkdirSync(dir, { recursive: true })
    const added = projects.add({ path: dir, title, goal: 'g', next: 'n' })
    if (minutesAgo !== null) {
      projects.setActivity(added.project.id, {
        last_activity_at: new Date(now - minutesAgo * 60_000).toISOString(),
        recent_session: { id: 'session-x', title: `${title}根会话` },
        dirty: true,
      })
    }
  }
  const block = buildFocusBlock(ctxAssistant, CONFIG, projects, undefined, { receipts, now })
  // 首个登记的项目自动成为激活项目（册为空时的既有行为）。
  assert.match(block, /激活项目：热项目（/)
  assert.match(block, /在途派活 2：pc 根会话（等开工 ≤30m）、bbbbbbbb（等开工 ≤30m）/)
  assert.equal(block.includes('cccccccc'), false, '别的会话派的不算本会话在途')
  assert.match(block, /项目动态：更热项目（正在活跃「更热项目根会话」 · 未提交改动）、热项目（近 1 小时有动态「热项目根会话」 · 未提交改动）；明细用 assistant_brief/)
  assert.equal(block.includes('冷项目'), false)
  assert.equal(block.includes('无统计'), false)
  assert.equal(block.includes('路由：'), false, '固定路由说明不再每步重注入')
  assert.ok(CHIEF_STYLE_BLOCK.includes('参谋长自己的子会话只接一次性只读/红队/简报'), '路由规则移入回复规约（单次注入）')
  assert.ok(Array.from(block).length <= FOCUS_BLOCK_MAX_CHARS)
  // 已显式回复的 pending 不再算在途。
  receipts.noteReply({ targetSessionId: 'session-aaaaaaaa-1', sourceSessionId: 'sess-1' })
  assert.match(inflightDispatchLine(receipts, 'sess-1', now), /^在途派活 1：bbbbbbbb（等开工 ≤30m）$/)
  // 龄桶粗粒度（≤5m/≤30m/≤2h）：分钟级变化不会触发聚焦块每步重注入（异族评审）。
  assert.equal(inflightDispatchLine(receipts, 'sess-1', now + 60_000), inflightDispatchLine(receipts, 'sess-1', now))
  assert.match(inflightDispatchLine(receipts, 'sess-1', now + 90 * 60_000), /≤2h/)
  assert.equal(inflightDispatchLine(receipts, 'sess-none', now), '')
  assert.equal(projectActivityLine(projects, now + 2 * 60 * 60_000), '', '两小时后热项目也退出一小时窗')
  // 预算：超长时先丢项目动态行，再硬截断。
  const many = new ProjectStore(tempHome())
  for (let i = 0; i < 6; i += 1) many.setActivity(many.add({ path: path.join(home, `p${i}`), title: `项目${i}`, goal: 'g', next: 'n' }).project.id, { last_activity_at: new Date(now).toISOString(), recent_session: { title: `会话${i}` } })
  const big = buildFocusBlock({ agent: { session: { header: { id: 'sess-1', cwd: CONFIG.assistant_workspace } } } }, CONFIG, many, undefined, { receipts, now })
  assert.ok(Array.from(big).length <= FOCUS_BLOCK_MAX_CHARS)
  assert.match(big, /项目动态：项目0（正在活跃「会话0」）、项目1（正在活跃「会话1」）、项目2（正在活跃「会话2」） …共 6 个/)
})

test('persona: 记忆块含 verified 记忆且会话内缓存命中', () => {
  const home = tempHome()
  const projects = new ProjectStore(home)
  const memory = new MemoryStore(home)
  memory.remember({ text: '重要事实：用户讨厌重复确认', scope: 'user', kind: 'fact', confirm: true })
  const cache = new Map()
  const ctxAssistant = contextWithCwd(CONFIG.assistant_workspace)
  const block1 = buildMemoryBlock(ctxAssistant, CONFIG, memory, projects, cache)
  assert.ok(block1.includes('## 已确认记忆'))
  assert.ok(block1.includes('用户讨厌重复确认'))
  assert.equal(cache.size, 1)
  const block2 = buildMemoryBlock(ctxAssistant, CONFIG, memory, projects, cache)
  assert.equal(block1, block2, '缓存命中返回同值')
})

test('persona: workingDirectory 投影优先于 header.cwd（subagent 真实 cwd）', () => {
  const home = tempHome()
  ensurePersonaFiles(home, null)
  // subagent 的 header.cwd 可能是父会话目录；有效目录由 workingDirectory 投影给出。
  const headerParent = contextWithCwd('D:\\Codes\\DSH小插件')
  const projectAssistant = { get: () => 'd:\\dsh助理' }
  assert.ok(buildIdentityBlock(headerParent, CONFIG, home, projectAssistant).includes('## 你是谁'))
  const projectOther = { get: () => 'D:\\Codes\\DSH小插件' }
  assert.equal(buildIdentityBlock(headerParent, CONFIG, home, projectOther), '')
  // 投影服务异常时回退 header（header 恰为参谋长工作区仍注入）。
  const throwing = { get() { throw new Error('projection unavailable') } }
  const headerAssistant = contextWithCwd(CONFIG.assistant_workspace)
  assert.ok(buildIdentityBlock(headerAssistant, CONFIG, home, throwing).includes('## 你是谁'))
})

test('persona: header 缺 cwd/id 时返回空（同步，不抛）', () => {
  const home = tempHome()
  ensurePersonaFiles(home, null)
  const projects = new ProjectStore(home)
  const memory = new MemoryStore(home)
  const noCwd = { agent: { session: { header: { id: 's' } } } }
  assert.equal(buildIdentityBlock(noCwd, CONFIG, home), '')
  const noId = contextWithCwd(CONFIG.assistant_workspace)
  noId.agent.session.header.id = undefined
  assert.equal(buildMemoryBlock(noId, CONFIG, memory, projects, new Map()), '')
})

test('persona: assistant_brief 人设行（正常 / 已改动 N 处）', async () => {
  const home = tempHome()
  ensurePersonaFiles(home, null)
  const brief = createBriefTool({
    config: CONFIG,
    projects: new ProjectStore(home),
    memory: new MemoryStore(home),
    homeDir: home,
  })
  const normal = await brief.execute({})
  assert.match(normal, /人设文件：正常/)

  setPersonaReadonly(home, false)
  fs.writeFileSync(path.join(personaDir(home), 'SOUL.md'), '用户改写后的灵魂', 'utf8')
  const drifted = await brief.execute({})
  assert.match(drifted, /人设文件：已改动（1 处）/)
})
