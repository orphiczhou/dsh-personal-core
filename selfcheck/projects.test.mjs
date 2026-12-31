import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ProjectStore } from '../lib/projects.js'
import { projectsFile, readJson } from '../lib/paths.js'
import { workspacePathOf } from '../lib/workspace-path.js'
import { createProjectTool } from '../lib/tools/project.js'
import { formatProjectProgressLines, staleGoalMarker, GOAL_STALE_MS } from '../lib/format.js'

function tempHome() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'personal-core-'))
}

test('projects: add/get/update/remove/active 基本闭环', () => {
  const home = tempHome()
  const store = new ProjectStore(home)
  const dir = path.join(home, 'projA')
  fs.mkdirSync(dir, { recursive: true })
  const { project, created } = store.add({ path: dir, title: 'A项目', goal: '做完P0' })
  assert.equal(created, true)
  assert.match(project.id, /^p_[0-9a-f]{8}$/)
  assert.equal(store.active()?.id, project.id, '首个项目自动激活')
  assert.equal(store.get(project.id).title, 'A项目')
  assert.equal(store.get(dir).id, project.id, '按 path 查找命中')
  const updated = store.update(project.id, { goal: '做完P1', next: '写测试', status: 'paused' })
  assert.equal(updated.goal, '做完P1')
  assert.equal(updated.status, 'paused')
  const removed = store.remove(dir)
  assert.equal(removed.id, project.id)
  assert.equal(store.active(), undefined, '删激活项目后 active 清空')
})

test('projects: 重复 add 返回已有且不新建', () => {
  const home = tempHome()
  const store = new ProjectStore(home)
  const dir = path.join(home, 'dup')
  fs.mkdirSync(dir, { recursive: true })
  const first = store.add({ path: dir })
  const second = store.add({ path: dir, title: '另一个标题' })
  assert.equal(second.created, false)
  assert.equal(second.project.id, first.project.id)
  assert.equal(store.list().length, 1)
})

test('projects: 相对路径拒绝 / 非法 status 拒绝', () => {
  const home = tempHome()
  const store = new ProjectStore(home)
  assert.throws(() => store.add({ path: 'relative/path' }), /绝对路径/)
  const dir = path.join(home, 'ok')
  fs.mkdirSync(dir, { recursive: true })
  const { project } = store.add({ path: dir })
  assert.throws(() => store.update(project.id, { status: 'bogus' }), /status 非法/)
  assert.throws(() => store.update(project.id, {}), /至少提供一个/)
})

test('projects: setActive 与持久化 roundtrip', () => {
  const home = tempHome()
  const store = new ProjectStore(home)
  for (const name of ['a', 'b']) {
    const dir = path.join(home, name)
    fs.mkdirSync(dir, { recursive: true })
    store.add({ path: dir })
  }
  const b = store.get(path.join(home, 'b'))
  store.setActive(b.id)
  const reloaded = new ProjectStore(home)
  assert.equal(reloaded.active()?.id, b.id, 'active 跨实例持久')
  assert.equal(reloaded.list().length, 2)
})

test('projects: 原子写（无残留 tmp）', () => {
  const home = tempHome()
  const store = new ProjectStore(home)
  const dir = path.join(home, 'atomic')
  fs.mkdirSync(dir, { recursive: true })
  store.add({ path: dir })
  const leftovers = fs.readdirSync(path.dirname(projectsFile(home))).filter((f) => f.includes('.tmp-'))
  assert.deepEqual(leftovers, [])
  const { value } = readJson(projectsFile(home), null)
  assert.equal(value.projects.length, 1)
})

test('projects: 损坏 JSON 备份不静默丢数据', () => {
  const home = tempHome()
  fs.mkdirSync(path.join(home, 'personal-core'), { recursive: true })
  fs.writeFileSync(projectsFile(home), '{ broken json !!!', 'utf8')
  const ctx = { logger: { warn() {} } }
  const store = new ProjectStore(home, ctx)
  assert.equal(store.list().length, 0, '损坏后回落空册')
  const backups = fs.readdirSync(path.join(home, 'personal-core')).filter((f) => f.startsWith('projects.json.corrupt-'))
  assert.equal(backups.length, 1, '损坏文件已备份')
})

test('projects: mergeWorkspaces 合并与未登记标记', () => {
  const home = tempHome()
  const store = new ProjectStore(home)
  const dirA = path.join(home, 'a')
  fs.mkdirSync(dirA, { recursive: true })
  store.add({ path: dirA })
  const rows = store.mergeWorkspaces([
    { path: dirA, title: 'a' },
    { path: path.join(home, 'unregistered'), title: 'u' },
  ])
  const aRow = rows.find((r) => r.workspace?.path === dirA)
  assert.equal(aRow.registered, true)
  assert.ok(aRow.project)
  const uRow = rows.find((r) => r.workspace?.title === 'u')
  assert.equal(uRow.registered, false)
  assert.equal(uRow.project, undefined)
  const missingRow = rows.find((r) => r.missing === true)
  assert.ok(!missingRow, '册内项目都有工作区行时无 missing 行')
})

test('projects: DSH 0.4 Workspace（无 path）经默认环境解析主目录', () => {
  const home = tempHome()
  const store = new ProjectStore(home)
  const dirA = path.join(home, 'a')
  const dirU = path.join(home, 'unregistered')
  fs.mkdirSync(dirA, { recursive: true })
  fs.mkdirSync(dirU, { recursive: true })
  store.add({ path: dirA })
  const registry = {
    environments: {
      mainDirectory(id) {
        if (id === 'env-a') return dirA
        if (id === 'env-u') return dirU
        throw new Error(`unknown environment ${id}`)
      },
    },
  }
  const workspaces = [
    { id: 'ws-a', title: 'a-ws', defaultEnvironmentId: 'env-a', sessionIds: [] },
    { id: 'ws-u', title: 'u-ws', defaultEnvironmentId: 'env-u', sessionIds: [] },
  ]
  assert.equal(workspacePathOf(registry, workspaces[0]), dirA)
  assert.equal(workspacePathOf(registry, { defaultEnvironmentId: 'missing' }), '', '环境缺失且无旧 path 时返回空串')
  assert.equal(workspacePathOf(undefined, { path: dirA }), dirA, '旧形状 path 兜底')
  const rows = store.mergeWorkspaces(workspaces, registry)
  assert.equal(rows.find((r) => r.workspace?.id === 'ws-a')?.registered, true)
  const uRow = rows.find((r) => r.workspace?.id === 'ws-u')
  assert.equal(uRow?.registered, false)
  assert.equal(uRow?.project, undefined)
})

test('projects: assistant_project list/purge_empty 显示 0.4 工作区主目录', async () => {
  const home = tempHome()
  const store = new ProjectStore(home)
  const dirA = path.join(home, 'a')
  const dirU = path.join(home, 'u')
  fs.mkdirSync(dirA, { recursive: true })
  fs.mkdirSync(dirU, { recursive: true })
  store.add({ path: dirA })
  const registry = {
    list() {
      return [
        { id: 'ws-a', title: 'a-ws', defaultEnvironmentId: 'env-a', sessionIds: ['session-1'] },
        { id: 'ws-u', title: 'u-ws', defaultEnvironmentId: 'env-u', sessionIds: [] },
      ]
    },
    environments: {
      mainDirectory(id) {
        if (id === 'env-a') return dirA
        if (id === 'env-u') return dirU
        throw new Error(`unknown environment ${id}`)
      },
    },
    delete() {
      throw new Error('dry_run 不应调用 delete')
    },
  }
  const tool = createProjectTool({
    ctx: { workspaceRegistry: registry, logger: { warn() {} } },
    config: {},
    projects: store,
  })
  const listed = await tool.execute({ action: 'list' }, {})
  assert.match(String(listed), new RegExp(`\\[未登记\\] u-ws（${dirU.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}）`))
  const purged = await tool.execute({ action: 'purge_empty', dry_run: true }, {})
  assert.match(String(purged), /u-ws/)
  assert.match(String(purged), new RegExp(dirU.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
})

test('P7.31 goal/next 字段级更新时间与「可能过期」标记', () => {
  const home = tempHome()
  const store = new ProjectStore(home)
  const dir = path.join(home, 'projS')
  fs.mkdirSync(dir, { recursive: true })
  const { project } = store.add({ path: dir, title: 'S', goal: '旧目标', next: '旧下一步' })
  assert.ok(project.goal_updated_at && project.next_updated_at, 'add 时记录字段级时间')
  assert.equal(project.goal_updated_at, project.next_updated_at)
  // 只改 next：goal 的时间不动。
  const t1 = store.update(project.id, { next: '新下一步' })
  assert.equal(t1.goal_updated_at, project.goal_updated_at)
  assert.ok(Date.parse(t1.next_updated_at) >= Date.parse(project.next_updated_at))
  // 其它字段更新不改 goal/next 时间。
  const t2 = store.update(project.id, { short_goal: '短期', status: 'paused' })
  assert.equal(t2.goal_updated_at, t1.goal_updated_at)
  assert.equal(t2.next_updated_at, t1.next_updated_at)
  // 清空 → null。
  const t3 = store.update(project.id, { next: '' })
  assert.equal(t3.next_updated_at, null)
  // 旧册（没有字段级时间）读侧补 null，标记回退到项目级 updated_at。
  const file = projectsFile(home)
  const raw = readJson(file, { version: 1, active_project_id: null, projects: [] }).value
  raw.projects[0] = { ...raw.projects[0], goal_updated_at: undefined, next_updated_at: undefined, updated_at: new Date(Date.now() - GOAL_STALE_MS - 1000).toISOString() }
  fs.writeFileSync(file, JSON.stringify(raw))
  const reloaded = new ProjectStore(home)
  const legacy = reloaded.get(project.id)
  assert.equal(legacy.goal_updated_at, null)
  assert.equal(legacy.next_updated_at, null)
  assert.match(staleGoalMarker(legacy, 'goal'), /（⚠ \d\d-\d\d 更新，可能过期）/, '回退 updated_at 判陈旧')
  assert.equal(staleGoalMarker(legacy, 'next'), '', 'next 已清空不标')
  const now = new Date()
  const fresh = { goal: 'g', next: 'n', goal_updated_at: now.toISOString(), next_updated_at: now.toISOString(), updated_at: new Date(Date.now() - 30 * 86400_000).toISOString() }
  assert.equal(staleGoalMarker(fresh, 'goal', now), '', '字段级时间新鲜时不看项目级 updated_at')
  assert.equal(staleGoalMarker({ goal: '' , updated_at: '2020-01-01T00:00:00Z' }, 'goal', now), '', '空字段不标')
  assert.equal(staleGoalMarker({ goal: 'g', updated_at: 'not-a-date' }, 'goal', now), '', '坏时间不标')
  // brief/list 渲染带标记。
  const stale = { ...fresh, next: '旧下一步', next_updated_at: new Date(Date.now() - 10 * 86400_000).toISOString() }
  const lines = formatProjectProgressLines(stale, { now })
  assert.match(lines[1], /下一步：旧下一步（⚠ \d\d-\d\d 更新，可能过期）/)
  assert.doesNotMatch(lines[1], /目标：g（⚠/)
})