/**
 * 参谋长项目级总调度 P0（docs/42）回归：
 * P0-1 根会话多条绑定/接棒；P0-2 多子会话 tracking + continue 指定旧会话；
 * P0-3 brief/project list 聚合输出与缺失降级；旧 projects.json 读侧兼容。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ProjectStore } from '../lib/projects.js'
import { projectsFile, readJson } from '../lib/paths.js'
import { formatProjectProgressLines } from '../lib/format.js'
import { createProjectTool } from '../lib/tools/project.js'
import { createBriefTool } from '../lib/tools/brief.js'
import { createRunTool, createContinueTool } from '../lib/tools/run.js'

function tempHome(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pc-p0-'))
  t.after(() => {
    try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* ignore */ }
  })
  return dir
}

function makeProjectDir(home, name) {
  const dir = path.join(home, name)
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

function emptyMemory() {
  return {
    stats: () => ({ total: 0, verified: 0, candidate: 0, user: 0, project: 0, bad_lines: 0 }),
  }
}

function makeToolCtx() {
  return {
    logger: { debug() {}, info() {}, warn() {} },
    workspaceRegistry: { async list() { return [] } },
    get() { return undefined },
  }
}

function makeRunCtx() {
  const activations = []
  const ctx = {
    logger: { debug() {}, info() {}, warn() {} },
    subagents: {
      async startActivation(args) {
        const index = activations.length + 1
        activations.push(args)
        return {
          childId: `child-run-${index}`,
          name: args.name,
          result: Promise.resolve({ ok: true }),
          dispose() {},
        }
      },
    },
    get() { return undefined },
  }
  return { ctx, activations }
}

test('P0 兼容：旧 projects.json 无 root_sessions/sessions 可读；legacy last_session_id 合成子会话且不污染旧字段', async (t) => {
  const home = tempHome(t)
  const dir = makeProjectDir(home, 'legacy')
  fs.mkdirSync(path.join(home, 'personal-core'), { recursive: true })
  fs.writeFileSync(projectsFile(home), JSON.stringify({
    version: 1,
    active_project_id: 'p_legacy',
    projects: [{
      id: 'p_legacy',
      path: dir,
      title: '旧项目',
      goal: '旧目标',
      next: '旧下一步',
      status: 'active',
      last_session_id: 'legacy-child-1',
      last_child_name: '老助手',
      last_run_at: '2026-12-20T01:02:03.000Z',
      created_at: '2026-12-01T00:00:00.000Z',
      updated_at: '2026-12-20T01:02:03.000Z',
    }],
  }), 'utf8')

  const store = new ProjectStore(home)
  const p = store.get('p_legacy')
  assert.deepEqual(p.root_sessions, [], '缺 root_sessions 时读侧补空数组')
  assert.equal(p.active_root_session_id, null)
  assert.equal(p.sessions.length, 1)
  assert.deepEqual(p.sessions[0], {
    id: 'legacy-child-1',
    name: '老助手',
    created_at: '2026-12-20T01:02:03.000Z',
    last_run_at: '2026-12-20T01:02:03.000Z',
  })
  assert.equal(p.last_session_id, 'legacy-child-1', '旧标量字段保留')
  assert.equal(p.last_child_name, '老助手')
  p.sessions[0].name = '外部篡改'
  assert.equal(store.get('p_legacy').sessions[0].name, '老助手', '读返回深拷贝，不污染 store')

  // list/brief 聚合对旧项目降级显示，不报错。
  const ctx = makeToolCtx()
  const projectTool = createProjectTool({ ctx, config: {}, projects: store })
  const listText = await projectTool.execute({ action: 'list', include_workspaces: false }, {})
  assert.match(listText, /旧项目/)
  assert.match(listText, /根会话：未绑定/)
  assert.match(listText, /活跃子会话 1/)
  assert.match(listText, /老助手=legacy-child-1/)
  assert.match(listText, /目标：旧目标/)
  assert.match(listText, /下一步：旧下一步/)
  const briefText = await createBriefTool({ config: {}, projects: store, memory: emptyMemory(), homeDir: home }).execute({})
  assert.match(briefText, /旧项目/)
  assert.match(briefText, /根会话：未绑定/)
  assert.match(briefText, /动态：尚未统计/)

  // 旧文件字段容错：坏 root_sessions/sessions 不抛，仍可绑定根会话。
  fs.writeFileSync(projectsFile(home), JSON.stringify({
    version: 1,
    active_project_id: 'p_legacy',
    projects: [{ ...JSON.parse(fs.readFileSync(projectsFile(home), 'utf8')).projects[0], root_sessions: 'bad', sessions: [{ bad: 1 }] }],
  }), 'utf8')
  const tolerated = new ProjectStore(home)
  assert.deepEqual(tolerated.get('p_legacy').root_sessions, [])
  assert.equal(tolerated.get('p_legacy').sessions.some((x) => x.id === 'legacy-child-1'), true)
  const rebound = tolerated.bindRootSession('p_legacy', { root_session_id: 'session-old-new-root', root_session_title: '接棒根会话' })
  assert.equal(rebound.active_root_session_id, 'session-old-new-root')
  const reloaded = new ProjectStore(home).get('p_legacy')
  assert.equal(reloaded.sessions[0].id, 'legacy-child-1', '旧子会话在后续写盘后仍保留')
  assert.equal(reloaded.last_session_id, 'legacy-child-1')
})

test('P0-1：根会话多条绑定/换绑/handoff_from/幂等与持久化；旧根 handed_off 不覆盖历史', async (t) => {
  const home = tempHome(t)
  const store = new ProjectStore(home)
  const dir = makeProjectDir(home, 'roots')
  const { project } = store.add({ path: dir, title: '根会话试点', goal: '项目目标', next: '下一步' })

  const r1 = store.bindRootSession(project.id, {
    root_session_id: 'session-root-1',
    root_session_title: '第一根会话',
    root_session_note: '初始登记',
  })
  assert.equal(r1.active_root_session_id, 'session-root-1')
  assert.equal(r1.root_sessions.length, 1)
  assert.equal(r1.root_sessions[0].status, 'active')
  assert.equal(r1.root_sessions[0].title, '第一根会话')
  assert.equal(r1.root_sessions[0].note, '初始登记')
  assert.match(r1.root_sessions[0].attached_at, /^\d{4}-\d{2}-\d{2}T/)

  const r2 = store.bindRootSession(project.id, {
    root_session_id: 'session-root-2',
    handoff_from: 'session-root-1',
    root_session_title: '第二根会话',
  })
  assert.equal(r2.active_root_session_id, 'session-root-2')
  assert.deepEqual(r2.root_sessions.map((x) => [x.id, x.status, x.handed_off_to]), [
    ['session-root-1', 'handed_off', 'session-root-2'],
    ['session-root-2', 'active', undefined],
  ])
  assert.equal(r2.root_sessions[0].note, '初始登记', '旧根备注保留')
  assert.equal(r2.root_sessions[1].title, '第二根会话')

  // 不传 handoff_from：自动把当前 active 旧根标 handed_off 并追加新根。
  const r3 = store.bindRootSession(project.id, { root_session_id: 'session-root-3', root_session_title: '第三根会话' })
  assert.deepEqual(r3.root_sessions.map((x) => [x.id, x.status, x.handed_off_to]), [
    ['session-root-1', 'handed_off', 'session-root-2'],
    ['session-root-2', 'handed_off', 'session-root-3'],
    ['session-root-3', 'active', undefined],
  ])
  assert.equal(r3.active_root_session_id, 'session-root-3')

  // 当前 active id 幂等更新标题/备注，不重复追加。
  const updated = store.bindRootSession(project.id, {
    root_session_id: 'session-root-3',
    root_session_title: '第三根会话（接棒）',
    root_session_note: '50% 接棒',
  })
  assert.equal(updated.root_sessions.length, 3)
  assert.equal(updated.root_sessions[2].title, '第三根会话（接棒）')
  assert.equal(updated.root_sessions[2].note, '50% 接棒')

  const beforeBad = JSON.stringify(store.get(project.id))
  assert.throws(() => store.bindRootSession(project.id, {
    root_session_id: 'session-root-4',
    handoff_from: 'session-root-1',
  }), /handoff_from 必须是当前根会话/)
  assert.throws(() => store.bindRootSession(project.id, { root_session_id: 'session-root-1' }), /已登记为 handed_off/)
  assert.throws(() => store.bindRootSession(project.id, { root_session_id: '   ' }), /不能为空/)
  assert.equal(JSON.stringify(store.get(project.id)), beforeBad, '拒绝换绑时不改项目册')

  // 持久化 + 重新载入保留完整接棒链。
  const reloaded = new ProjectStore(home).get(project.id)
  assert.equal(reloaded.active_root_session_id, 'session-root-3')
  assert.equal(reloaded.root_sessions.length, 3)
  assert.deepEqual(reloaded.root_sessions.map((x) => x.status), ['handed_off', 'handed_off', 'active'])

  // assistant_project update 走工具层换绑，list/brief 可见当前根+接棒数+链。
  const ctx = makeToolCtx()
  const tool = createProjectTool({ ctx, config: {}, projects: store })
  const out = await tool.execute({
    action: 'update',
    id: project.id,
    root_session_id: 'session-root-4',
    handoff_from: 'session-root-3',
    root_session_title: '第四根会话',
    root_session_note: '接棒二',
  }, {})
  assert.match(out, /已更新项目：根会话试点/)
  assert.match(out, /根会话：/)
  assert.match(out, /session-root-4/)
  const afterTool = store.get(project.id)
  assert.equal(afterTool.root_sessions.length, 4)
  assert.equal(afterTool.root_sessions[2].handed_off_to, 'session-root-4')
  assert.equal(afterTool.active_root_session_id, 'session-root-4')
  await assert.rejects(() => tool.execute({ action: 'update', id: project.id, handoff_from: 'session-root-1' }, {}), /需要同时提供 root_session_id/)
  await assert.rejects(() => tool.execute({ action: 'update', id: project.id }, {}), /至少提供一个/)

  const list = await tool.execute({ action: 'list', include_workspaces: false }, {})
  assert.match(list, /根会话：「第四根会话」session-root-4（接棒 3 次）/)
  assert.match(list, /根会话链：.*session-root-1\[handed_off\].*→.*session-root-2\[handed_off\].*→.*session-root-3\[handed_off\].*→.*session-root-4\[active\]/)
  const brief = await createBriefTool({ config: {}, projects: store, memory: emptyMemory(), homeDir: home }).execute({})
  assert.match(brief, /根会话：「第四根会话」session-root-4（接棒 3 次）/)
  assert.match(brief, /根会话链：.*session-root-1\[handed_off\]/)
  assert.equal(readJson(projectsFile(home), null).value.projects[0].active_root_session_id, 'session-root-4')
})

test('P0-2：assistant_run 两次派发追加 sessions[]，legacy 标量镜像最新；continue 缺省最新、可指定旧会话/名称、跨树恢复也认指定会话', async (t) => {
  const home = tempHome(t)
  const store = new ProjectStore(home)
  const dir = makeProjectDir(home, 'multi-child')
  const { project } = store.add({ path: dir, title: '多子会话项目', goal: '派两次活', next: '继续旧会话' })
  const { ctx: runCtx, activations } = makeRunCtx()
  const runTool = createRunTool({ ctx: runCtx, config: {}, projects: store })
  const exec = { agent: { session: { header: { id: 'chief-session' } } } }

  const out1 = await runTool.execute({ task: '第一项任务', name: 'kid-one' }, exec)
  const out2 = await runTool.execute({ task: '第二项任务', name: 'kid-two' }, exec)
  assert.match(out1, /子会话 kid-one（child-run-1）/)
  assert.match(out2, /子会话 kid-two（child-run-2）/)
  assert.equal(activations.length, 2)
  assert.ok(activations[0].prompt[0].text.includes('项目目标：派两次活'))
  assert.ok(activations[0].prompt[0].text.includes('第一项任务'))
  assert.ok(activations[0].prompt[0].text.includes('收到任务直接开工'))

  const afterRuns = store.get(project.id)
  assert.deepEqual(afterRuns.sessions.map((x) => [x.id, x.name]), [
    ['child-run-1', 'kid-one'],
    ['child-run-2', 'kid-two'],
  ])
  assert.equal(afterRuns.last_session_id, 'child-run-2', '旧单槽镜像仍指向最新，兼容旧读者')
  assert.equal(afterRuns.last_child_name, 'kid-two')
  assert.ok(afterRuns.last_run_at)
  assert.equal(new ProjectStore(home).get(project.id).sessions.length, 2, '两次子会话都持久化')

  // continue 的默认目标=最新；指定旧会话（id 或唯一 name）可发给任一旧会话。
  const sent = []
  const continueCtx = {
    subagents: {
      async sendMessage(agent, targetId, content, options) {
        sent.push({ agent, targetId, content, options })
        return `msg-${sent.length}`
      },
    },
    get() { return undefined },
  }
  const continueTool = createContinueTool({ ctx: continueCtx, config: {}, projects: store })
  const latest = await continueTool.execute({ message: '继续最新' }, exec)
  assert.match(latest, /已发送给子会话 kid-two/)
  assert.equal(sent.at(-1).targetId, 'child-run-2')

  const oldById = await continueTool.execute({ message: '继续旧 id', session: 'child-run-1' }, exec)
  assert.match(oldById, /已发送给子会话 kid-one/)
  assert.equal(sent.at(-1).targetId, 'child-run-1')
  assert.equal(sent.at(-1).content[0].text, '继续旧 id')

  const oldByName = await continueTool.execute({ message: '继续旧名称', session: 'kid-one' }, exec)
  assert.match(oldByName, /已发送给子会话 kid-one/)
  assert.equal(sent.at(-1).targetId, 'child-run-1')

  // 明确指定的旧会话被 touch，但 sessions 不丢失/不覆盖。
  const touched = store.get(project.id)
  assert.equal(touched.sessions.length, 2)
  assert.ok(touched.sessions[0].last_run_at)
  assert.equal(touched.last_session_id, 'child-run-2', 'continue 旧会话不应改写最新槽')
  await assert.rejects(() => continueTool.execute({ message: '找不到', session: 'missing-session' }, exec), /找不到指定子会话/)

  // 跨树降级：resume 的目标必须是指定的旧会话，而非 last_session_id。
  const resumed = []
  const crossCtx = {
    subagents: {
      async sendMessage() {
        throw Object.assign(new Error('subagent membership in the active tree could not be verified'), { code: 'UNAUTHORIZED' })
      },
    },
    get(name) {
      if (name !== 'agents') return undefined
      return {
        async resume(options) {
          resumed.push(options.resumeSessionId)
          return { agent: { followup() {} } }
        },
      }
    },
  }
  const crossTool = createContinueTool({ ctx: crossCtx, config: {}, projects: store })
  const crossOut = await crossTool.execute({ message: '跨树继续旧会话', session: 'child-run-1' }, exec)
  assert.match(crossOut, /已通过恢复会话继续/)
  assert.deepEqual(resumed, ['child-run-1'])

  const progress = store.get(project.id)
  const lines = formatProjectProgressLines(progress)
  assert.match(lines[0], /活跃子会话 2/)
  assert.match(lines[2], /kid-one=child-run-1/)
  assert.match(lines[2], /kid-two=child-run-2/)
})

test('P0-1/P0-3：brief/project list 每项目 3 行聚合输出；26 项目保持分行可读，缺字段降级', async (t) => {
  const home = tempHome(t)
  const store = new ProjectStore(home)
  for (let i = 1; i <= 26; i++) {
    const dir = makeProjectDir(home, `p${i}`)
    const { project } = store.add({
      path: dir,
      title: `项目${String(i).padStart(2, '0')}`,
      goal: i === 1 ? '交付总调度 P0' : (i === 2 ? '' : `目标${i}`),
      next: i === 1 ? '跑通测试并回报' : (i === 2 ? '' : `下一步${i}`),
      status: i === 2 ? 'paused' : (i === 3 ? 'blocked' : 'active'),
    })
    if (i === 1) {
      store.bindRootSession(project.id, { root_session_id: 'session-root-a', root_session_title: '启动根' })
      store.bindRootSession(project.id, { root_session_id: 'session-root-b', root_session_title: '接棒根', handoff_from: 'session-root-a' })
      store.recordRunSession(project.id, { id: 'child-a', name: 'kid-a' })
      store.recordRunSession(project.id, { id: 'child-b', name: 'kid-b' })
      store.setActivity(project.id, {
        scanned_at: '2026-12-27T03:00:00.000Z',
        last_activity_at: '2026-12-27T02:30:00.000Z',
        recent_session: { id: 'child-b', title: '实现 P0', updated_at: '2026-12-27T02:30:00.000Z' },
        recent_commit: { sha: 'abcdef1234567890', subject: 'feat: P0', date: '2026-12-27T02:00:00.000Z' },
        last_file_modified_at: null,
        recent_file: 'lib/projects.js',
        dirty: true,
      })
    }
  }
  // 无字段缺省/空会话项目（如项目 2）自动降级，不报错。
  const ctx = makeToolCtx()
  const listText = await createProjectTool({ ctx, config: {}, projects: store }).execute({ action: 'list', include_workspaces: false }, {})
  const briefText = await createBriefTool({ config: {}, projects: store, memory: emptyMemory(), homeDir: home }).execute({})
  for (const [label, text] of [['list', listText], ['brief', briefText]]) {
    assert.match(text, /项目01/, `${label}: 26 项目全部在场`)
    assert.match(text, /项目26/)
    assert.match(text, /目标：交付总调度 P0｜下一步：跑通测试并回报/)
    assert.match(text, /根会话：「接棒根」session-root-b（接棒 1 次）/)
    assert.match(text, /活跃子会话 2/)
    assert.match(text, /根会话链：「启动根」session-root-a\[handed_off\] → 「接棒根」session-root-b\[active\]/)
    assert.match(text, /kid-a=child-a/)
    assert.match(text, /kid-b=child-b/)
    assert.match(text, /最近活动 12-27 \d{2}:30/)
    assert.match(text, /动态：/)
    assert.match(text, /项目02（.*）\[paused\][\s\S]*?根会话：未绑定[\s\S]*?活跃子会话 0/)
    assert.match(text, /目标：未设定/)
    assert.match(text, /下一步：未设定/)
    assert.match(text, /根会话链：无｜子会话：无｜动态：尚未统计/)
    assert.match(text, /项目03（.*）\[blocked\]/)
    const lines = text.split('\n')
    assert.ok(lines.length <= 26 * 3 + 18, `${label} 应为每项目固定 3 行 + 少量头部/尾部，实际 ${lines.length} 行`)
    const projectBlocks = lines.filter((lineText) => /^\s*(?:★\s+)?项目\d\d（/.test(lineText))
    assert.equal(projectBlocks.length, 26, `${label}: 26 个项目各占一个 3 行块的首行`)
  }
  assert.match(listText, /项目册（26 项；★=激活；每项目 3 行/)
  assert.deepEqual(formatProjectProgressLines(null), ['  （无效项目记录）'])
  assert.equal(formatProjectProgressLines({ title: '裸项目', path: 'D:/x' }).length, 3)
  assert.equal(formatProjectProgressLines({ title: '坏字段', path: 'D:/x', root_sessions: 'bad', sessions: [null, { id: 3 }], status: '', goal: null, next: 5 }).join('\n').includes('未设定'), true)
})
