/**
 * docs/46 记忆习惯升级（P0）：
 * 1) MemoryStore 单调 revision（remember/confirm/删改）+ buildMemoryBlock 按 revision 失效；
 * 2) assistant_brief 顶部「待确认记忆」提示（最近 id+摘要，不自动确认，仅参谋长工作区会话显示）。
 * 注入范围保持旧行为：仅 isAssistantSession（参谋长工作区/identity_scope）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { MemoryStore } from '../lib/memory.js'
import { ProjectStore } from '../lib/projects.js'
import { buildMemoryBlock } from '../lib/persona.js'
import { createBriefTool } from '../lib/tools/brief.js'
import { createRememberTool } from '../lib/tools/memory.js'

const CONFIG = {
  assistant_workspace: 'D:\\DSH助理',
  identity_scope: 'assistant',
  memory_boot_chars: 2000,
}

function tempHome() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'pc-memory-v2-'))
}

function context(cwd, id = 'sess-1', preset = 'chief') {
  return { agent: { session: { header: { id, cwd, agentPreset: preset } } } }
}

function makeProject(home, projects, name) {
  const dir = path.join(home, name)
  fs.mkdirSync(dir, { recursive: true })
  return projects.add({ path: dir, title: name }).project
}

test('MemoryStore.revision：每次有效 remember/确认候选/删改单调 +1；重复无变化不增；confirm 同文升级候选为 verified', () => {
  const home = tempHome()
  const store = new MemoryStore(home)
  assert.equal(store.revision, 0)
  const r1 = store.remember({ text: '候选记忆', confirm: false })
  assert.equal(r1.duplicate, false)
  assert.equal(r1.entry.status, 'candidate')
  assert.equal(store.revision, 1)
  // 重复候选（confirm=false）没有变化：不增 revision。
  const dupCandidate = store.remember({ text: '候选记忆', confirm: false })
  assert.equal(dupCandidate.duplicate, true)
  assert.equal(store.revision, 1)
  // 同文 confirm=true：原地升级 candidate → verified，revision +1。
  const confirmed = store.remember({ text: '候选记忆', confirm: true })
  assert.equal(confirmed.duplicate, true)
  assert.equal(confirmed.confirmed, true)
  assert.equal(confirmed.entry.status, 'verified')
  assert.equal(store.revision, 2)
  assert.equal(store.all().filter((e) => e.text === '候选记忆' && e.status === 'verified').length, 1)
  // 重载持久化：confirm 升级已落盘。
  const persistedAfterConfirm = new MemoryStore(home).all().find((e) => e.text === '候选记忆')
  assert.equal(persistedAfterConfirm.status, 'verified')
  // 已 verified 再次 confirm 无变化：不增。
  assert.equal(store.remember({ text: '候选记忆', confirm: true }).duplicate, true)
  assert.equal(store.revision, 2)
  // 新增 verified：+1。
  const verified = store.remember({ text: '确认事实', confirm: true }).entry
  assert.equal(store.revision, 3)
  // touch（改 last_used_at）= 删改路径：+1；不存在的 id 不增。
  assert.equal(store.touch([verified.id], { when: '2026-12-27T12:00:00.000Z' }), 1)
  assert.equal(store.revision, 4)
  assert.equal(store.touch(['missing-id']), 0)
  assert.equal(store.revision, 4)
  // 全量重写（删改）：+1。
  store.writeAll(store.all())
  assert.equal(store.revision, 5)
  // compact 真正搬走条目：+1；skipped 不增。
  const compacted = store.compact({ maxEntries: 1 })
  assert.equal(compacted.skipped, false)
  assert.equal(compacted.evicted.length, 1)
  assert.equal(store.revision, 6)
  assert.equal(store.compact({ maxEntries: 1 }).skipped, true)
  assert.equal(store.revision, 6)
  // 单调：过程中从未回落。
  assert.ok(store.revision >= 6)
})

test('buildMemoryBlock：缓存按 revision 失效，同会话与参谋长工作区其它线程下一轮立即可见新 remember/confirm', () => {
  const home = tempHome()
  const projects = new ProjectStore(home)
  const project = makeProject(home, projects, '项目甲')
  projects.setActive(project.id)
  const memory = new MemoryStore(home)
  const cacheA = new Map()
  const cacheB = new Map()
  const ctxA = context('D:\\DSH助理', 'sess-a')
  const ctxB = context('d:\\dsh助理', 'sess-b')

  // 候选只占 revision 不进开场块（旧行为保持）；缓存记录空块。
  memory.remember({ text: '候选不能进开场块', confirm: false })
  assert.equal(buildMemoryBlock(ctxA, CONFIG, memory, projects, cacheA), '')
  assert.equal(buildMemoryBlock(ctxB, CONFIG, memory, projects, cacheB), '')
  assert.equal(cacheA.size, 1)
  assert.equal(cacheB.size, 1)

  // 同文 confirm=true 升级候选 → 两个线程同一次 revision 失效，立刻都看到。
  const confirmed = memory.remember({ text: '候选不能进开场块', confirm: true })
  assert.equal(confirmed.entry.status, 'verified')
  const a1 = buildMemoryBlock(ctxA, CONFIG, memory, projects, cacheA)
  const b1 = buildMemoryBlock(ctxB, CONFIG, memory, projects, cacheB)
  assert.match(a1, /^## 已确认记忆（用户级 \+ 项目甲）/)
  assert.ok(a1.includes('候选不能进开场块'))
  assert.equal(b1, a1, '同工作区不同线程内容一致')

  // 同一 revision 内命中缓存，不重复 boot。
  let bootCalls = 0
  const originalBoot = memory.boot.bind(memory)
  memory.boot = (...args) => { bootCalls += 1; return originalBoot(...args) }
  assert.equal(buildMemoryBlock(ctxA, CONFIG, memory, projects, cacheA), a1)
  assert.equal(bootCalls, 0, 'revision 未变时缓存命中')

  // 新增 verified → revision 变：A 下一次重建；B 的旧缓存 revision 过期也重建。
  memory.remember({ text: '项目级新确认', scope: 'project', projectId: project.id, confirm: true })
  const a2 = buildMemoryBlock(ctxA, CONFIG, memory, projects, cacheA)
  assert.ok(a2.includes('项目级新确认'))
  assert.equal(bootCalls, 1)
  const b2 = buildMemoryBlock(ctxB, CONFIG, memory, projects, cacheB)
  assert.ok(b2.includes('项目级新确认'))
  assert.equal(bootCalls, 2)

  // 未确认候选仍不进入开场块（即使与已确认记忆共存）。
  memory.remember({ text: '另一条候选仍不进开场', confirm: false })
  const a3 = buildMemoryBlock(ctxA, CONFIG, memory, projects, cacheA)
  assert.ok(a3.includes('项目级新确认'))
  assert.equal(a3.includes('另一条候选仍不进开场'), false)

  // 切换 active project 即使 revision 不变也重建（标题/项目记忆同步）。
  const projectB = makeProject(home, projects, '项目乙')
  memory.remember({ text: '项目乙专属记忆', scope: 'project', projectId: projectB.id, confirm: true })
  projects.setActive(project.id)
  const beforeSwitch = buildMemoryBlock(ctxA, CONFIG, memory, projects, cacheA)
  assert.ok(beforeSwitch.includes('项目级新确认'))
  const callsBefore = bootCalls
  projects.setActive(projectB.id)
  const switched = buildMemoryBlock(ctxA, CONFIG, memory, projects, cacheA)
  assert.match(switched, /^## 已确认记忆（用户级 \+ 项目乙）/)
  assert.ok(switched.includes('项目乙专属记忆'))
  assert.ok(switched.includes('候选不能进开场块'), '用户级 verified 仍保留')
  assert.equal(bootCalls, callsBefore + 1)
  // 无激活项目时标题仅用户级。
  const emptyProjects = { active: () => null }
  const noProject = buildMemoryBlock(ctxA, CONFIG, memory, emptyProjects, new Map())
  assert.match(noProject, /^## 已确认记忆（用户级）/)
  assert.equal(noProject.includes('项目乙专属记忆'), false)
})

test('注入范围保持旧行为：非参谋长工作区会话不注入（即使 chief preset）；identity_scope=all 旧开关仍有效', () => {
  const home = tempHome()
  const projects = new ProjectStore(home)
  const memory = new MemoryStore(home)
  memory.remember({ text: '仅参谋长工作区可见', confirm: true })
  const otherChief = context('D:\\Codes\\其他项目', 'other-1', 'chief')
  assert.equal(buildMemoryBlock(otherChief, CONFIG, memory, projects, new Map()), '')
  const assistant = context('D:\\DSH助理', 'asst-1', 'default')
  assert.ok(buildMemoryBlock(assistant, CONFIG, memory, projects, new Map()).includes('仅参谋长工作区可见'))
  assert.ok(buildMemoryBlock(otherChief, { ...CONFIG, identity_scope: 'all' }, memory, projects, new Map()).includes('仅参谋长工作区可见'))
})

test('assistant_remember：候选再以 confirm=true 同文记录升级 verified；新确认下一轮共享缓存可读', async () => {
  const home = tempHome()
  const projects = new ProjectStore(home)
  const memory = new MemoryStore(home)
  const tool = createRememberTool({ config: CONFIG, projects, memory, ctx: { logger: { debug() {} } } })
  const first = await tool.execute({ text: '用户已确认新习惯', confirm: false })
  assert.match(first, /status|candidate/)
  assert.ok(first.includes('candidate'))
  const second = await tool.execute({ text: '用户已确认新习惯', confirm: true })
  assert.ok(second.includes('verified'))
  assert.equal(second.includes('candidate 不进新会话'), false)
  const block = buildMemoryBlock(context('D:\\DSH助理', 'tool-sess'), CONFIG, memory, projects, new Map())
  assert.ok(block.includes('用户已确认新习惯'))
})

test('assistant_brief 顶部显示「待确认记忆：N 条」+最近候选 id/摘要；不自动确认；非参谋长会话隐藏并降级', async () => {
  const home = tempHome()
  const projects = new ProjectStore(home)
  const memory = new MemoryStore(home)
  const makeBrief = (workingDirectory) => createBriefTool({ config: CONFIG, projects, memory, homeDir: home, workingDirectory })
  const brief = makeBrief()

  // 0 条候选也显示紧凑提示（顶部第一行后）。
  const empty = await brief.execute({})
  const emptyLines = empty.split('\n')
  assert.match(emptyLines[0], /^（assistant_brief · /)
  assert.equal(emptyLines[1], '待确认记忆：0 条')

  const oldCandidate = memory.remember({ text: '较早的候选摘要内容', confirm: false }).entry
  const longText = '最新的一条候选摘要很长'.repeat(6)
  const newest = memory.remember({ text: longText, confirm: false }).entry
  const verified = memory.remember({ text: '已确认记忆', confirm: true }).entry
  const revBefore = memory.revision

  const out = await brief.execute({})
  const lines = out.split('\n')
  assert.equal(lines[1].startsWith('待确认记忆：2 条（最近 2 条：'), true)
  assert.ok(lines[1].includes(newest.id), '列出最新候选 id')
  assert.ok(lines[1].includes(oldCandidate.id), '列出较早候选 id')
  assert.ok(lines[1].includes('最新的一条候选摘要很长'), '含候选摘要')
  assert.ok(lines[1].includes('…'), '长摘要截断提示')
  assert.equal(lines[1].includes(verified.id), false, '只列 candidate，不列 verified')
  assert.equal(lines[1].includes('\n'), false)
  // 不自动确认：revision/状态不变。
  assert.equal(memory.revision, revBefore)
  assert.equal(memory.all().filter((e) => e.status === 'candidate').length, 2)
  assert.equal(memory.all().find((e) => e.id === newest.id).status, 'candidate')
  assert.ok(out.includes('记忆：共 3 条（已确认 1 · 候选 2'))

  // 参谋长工作区 exec（cwd=参谋长工作区）显示；非参谋长工作区 exec 不显示。
  const asstExec = { agent: { session: { header: { id: 's', cwd: 'D:\\DSH助理', agentPreset: 'chief' } } } }
  const otherExec = { agent: { session: { header: { id: 'o', cwd: 'D:\\Codes\\其他', agentPreset: 'chief' } } } }
  assert.ok((await brief.execute({}, asstExec)).includes('待确认记忆：2 条'))
  const hidden = await brief.execute({}, otherExec)
  assert.equal(hidden.includes('待确认记忆：'), false)
  // workingDirectory 投影优先：header 写参谋长工作区但投影是其它项目 → 隐藏；反之显示。
  const projectedOther = makeBrief({ get: () => 'D:\\Codes\\其他' })
  assert.equal((await projectedOther.execute({}, asstExec)).includes('待确认记忆：'), false)
  const projectedAsst = makeBrief({ get: () => 'D:\\DSH助理' })
  assert.ok((await projectedAsst.execute({}, otherExec)).includes('待确认记忆：2 条'))

  // 旧/残缺 memory 对象没有 pendingCandidates/all：只给计数，不抛。
  const degraded = createBriefTool({
    config: CONFIG,
    projects,
    memory: { stats: () => ({ total: 3, verified: 1, candidate: 2, user: 2, project: 1, bad_lines: 0 }) },
    homeDir: home,
  })
  assert.ok((await degraded.execute({})).includes('待确认记忆：2 条'))
})
