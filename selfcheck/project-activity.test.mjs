/**
 * P7.14 项目动态后台统计自检。
 * 覆盖：Config 默认/关闭、旧项目册兼容、缓存写入与读取隔离、git/文件/会话扫描、
 * 后台 tick 写缓存、list/brief 只读缓存不触发扫描、手动 refresh_activity、
 * 失败降级不抛、0=关闭自动统计、异步扫描期间的更新/删除并发安全。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync, spawnSync } from 'node:child_process'
import { ProjectStore } from '../lib/projects.js'
import { projectsFile, readJson } from '../lib/paths.js'
import { Config } from '../lib/config-schema.js'
import { readConfigValue } from '../lib/config-value.js'
import { formatActivitySummary } from '../lib/format.js'
import { createProjectTool } from '../lib/tools/project.js'
import { createBriefTool } from '../lib/tools/brief.js'
import {
  activityRefreshSecOf,
  activityRefreshActiveSecOf,
  activityProjectIsActive,
  selectDueActivityProjects,
  DEFAULT_ACTIVITY_REFRESH_ACTIVE_SEC,
  ACTIVITY_RECENT_WINDOW_SEC,
  getActivityLoopStatus,
  refreshProjectActivities,
  scanProjectActivity,
  startActivityLoop,
  stopActivityLoop,
  toIsoTime,
} from '../lib/activity.js'

const HAS_GIT = spawnSync('git', ['--version'], { stdio: 'ignore' }).status === 0

function tmpHome(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pc-activity-'))
  t.after(() => {
    try { stopActivityLoop() } catch { /* ignore */ }
    try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* ignore */ }
  })
  return dir
}

function initGit(dir, message = 'feat: initial activity') {
  execFileSync('git', ['init', '-q', dir], { stdio: 'ignore' })
  execFileSync('git', ['-C', dir, 'config', 'user.email', 'selfcheck@example.invalid'], { stdio: 'ignore' })
  execFileSync('git', ['-C', dir, 'config', 'user.name', 'personal-core selfcheck'], { stdio: 'ignore' })
  execFileSync('git', ['-C', dir, 'config', 'commit.gpgsign', 'false'], { stdio: 'ignore' })
  fs.writeFileSync(path.join(dir, 'README.md'), '# activity fixture\n', 'utf8')
  execFileSync('git', ['-C', dir, 'add', 'README.md'], { stdio: 'ignore' })
  execFileSync('git', ['-C', dir, 'commit', '-q', '-m', message], { stdio: 'ignore' })
}

function makeCtx({ sessions = [], listImpl, agents = [], agentsThrow = false } = {}) {
  const counts = { sessions: 0, agents: 0 }
  const ctx = {
    logger: { debug() {}, info() {}, warn() {} },
    sessionController: {
      async list() {
        counts.sessions += 1
        if (listImpl) return listImpl()
        return { items: sessions }
      },
    },
    agents: {
      list() {
        counts.agents += 1
        if (agentsThrow) throw new Error('agents unavailable')
        return agents
      },
    },
    workspaceRegistry: { async list() { return [] } },
    get(name) { return ctx[name] },
  }
  return { ctx, counts }
}

function emptyMemory() {
  return {
    stats: () => ({ total: 0, verified: 0, candidate: 0, user: 0, project: 0, bad_lines: 0 }),
  }
}

test('activity config: 默认 3600 且 volatile；0=关闭；双面读取与时间归一化', () => {
  const config = Config({})
  assert.equal(readConfigValue(config.activity_refresh_sec), 3600)
  assert.equal(Config.dict.activity_refresh_sec?.meta?.volatile, true)
  assert.equal(readConfigValue(config.activity_refresh_active_sec), 300)
  assert.equal(Config.dict.activity_refresh_active_sec?.meta?.volatile, true)
  assert.equal(DEFAULT_ACTIVITY_REFRESH_ACTIVE_SEC, 300)
  assert.equal(ACTIVITY_RECENT_WINDOW_SEC, 600)
  assert.equal(readConfigValue(Config({ activity_refresh_sec: 0 }).activity_refresh_sec), 0)
  assert.equal(readConfigValue(Config({ activity_refresh_sec: 120 }).activity_refresh_sec), 120)
  assert.equal(readConfigValue(Config({ activity_refresh_active_sec: 0 }).activity_refresh_active_sec), 0)
  assert.equal(activityRefreshSecOf({ activity_refresh_sec: 0 }), 0)
  assert.equal(activityRefreshSecOf({ activity_refresh_sec: 15 }), 15)
  assert.equal(activityRefreshSecOf({}), 3600)
  assert.equal(activityRefreshActiveSecOf({}), 300)
  assert.equal(activityRefreshActiveSecOf({ activity_refresh_active_sec: 0 }), 0)
  assert.equal(activityRefreshActiveSecOf({ activity_refresh_active_sec: -1 }), 300)
  assert.equal(activityRefreshActiveSecOf({ activity_refresh_active_sec: 45 }), 45)
  assert.equal(toIsoTime(1766800000), new Date(1766800000 * 1000).toISOString(), '秒级 epoch')
  assert.equal(toIsoTime('not-a-date'), null)
})

test('projects activity: 旧册无 activity 可读；setActivity 只写缓存且跨实例持久、不污染元数据', (t) => {
  const home = tmpHome(t)
  const dir = path.join(home, 'legacy-proj')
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
      created_at: '2026-12-01T00:00:00.000Z',
      updated_at: '2026-12-01T00:00:00.000Z',
    }],
  }), 'utf8')

  const store = new ProjectStore(home)
  assert.equal(store.get('p_legacy').activity, null, '旧项目册缺字段时补 null，不崩溃')
  const activity = {
    scanned_at: '2026-12-26T10:00:00.000Z',
    last_activity_at: '2026-12-26T09:30:00.000Z',
    recent_session: { id: 'S-1', title: '会话', updated_at: '2026-12-26T09:30:00.000Z' },
    recent_commit: null,
    last_file_modified_at: '2026-12-26T09:20:00.000Z',
    recent_file: 'a.txt',
    dirty: null,
  }
  const saved = store.setActivity('p_legacy', activity)
  assert.equal(saved.title, '旧项目')
  assert.equal(saved.updated_at, '2026-12-01T00:00:00.000Z', '统计不是用户更新，不改 updated_at')
  assert.deepEqual(saved.activity, activity)
  saved.activity.dirty = true
  assert.equal(store.get('p_legacy').activity.dirty, null, '返回值深拷贝，外部改动不污染 store')

  store.update('p_legacy', { next: '用户新下一步' })
  assert.deepEqual(store.get('p_legacy').activity, activity, '用户 update 保留已有动态缓存')
  const reloaded = new ProjectStore(home)
  assert.deepEqual(reloaded.get('p_legacy').activity, activity, 'activity 随 projects.json 持久化')
  assert.equal(reloaded.get('p_legacy').next, '用户新下一步')
  assert.equal(store.setActivity('p_missing', activity), undefined, '已删除/不存在项目不写回')
  assert.deepEqual(readJson(projectsFile(home), null).value.projects[0].activity, activity)
})

test('scanProjectActivity: 最近会话/git 提交/最新文件/脏状态与 last_activity_at 取最大值', async (t) => {
  if (!HAS_GIT) return t.skip('本机无 git，跳过真实仓库扫描')
  const home = tmpHome(t)
  const dir = path.join(home, 'repo')
  fs.mkdirSync(dir, { recursive: true })
  initGit(dir, 'feat: initial activity')
  const sha = execFileSync('git', ['-C', dir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  fs.mkdirSync(path.join(dir, 'docs'), { recursive: true })
  const newFile = path.join(dir, 'docs', 'new.md')
  fs.writeFileSync(newFile, 'new\n', 'utf8')
  const T = Date.now() + 120_000
  const fileTime = new Date(T - 5000)
  fs.utimesSync(newFile, fileTime, fileTime)

  const { ctx } = makeCtx()
  const sessions = [
    { sessionId: 'S-outside', cwd: `${dir}-sibling`, updatedAt: T + 10_000, projections: { values: { title: '兄弟目录' } } },
    { sessionId: 'S-old', cwd: path.join(dir, 'docs'), updatedAt: T - 60_000, projections: { values: { title: '旧会话' } } },
    { sessionId: 'S-new', cwd: path.join(dir, 'docs'), updatedAt: T, projections: { values: { title: '实现项目动态' } } },
  ]
  const activity = await scanProjectActivity(dir, ctx, { sessions, now: T + 1000 })

  assert.equal(activity.recent_session.id, 'S-new')
  assert.equal(activity.recent_session.title, '实现项目动态')
  assert.equal(activity.recent_session.updated_at, new Date(T).toISOString())
  assert.equal(activity.recent_commit.sha, sha)
  assert.equal(activity.recent_commit.subject, 'feat: initial activity')
  assert.ok(Number.isFinite(Date.parse(activity.recent_commit.date)), '提交日期为可解析 ISO')
  assert.equal(activity.last_activity_at, new Date(T).toISOString(), '会话时间最大')
  assert.equal(activity.last_file_modified_at, fileTime.toISOString())
  assert.equal(activity.recent_file, 'docs/new.md')
  assert.equal(activity.dirty, true, '未跟踪的新文件也算 dirty')
  assert.equal(activity.files_truncated, false)
  assert.ok(activity.files_scanned >= 2)
  assert.equal(activity.scanned_at, new Date(T + 1000).toISOString())

  // 提交后工作区应干净，最近提交更新为第二条。
  execFileSync('git', ['-C', dir, 'add', '-A'], { stdio: 'ignore' })
  execFileSync('git', ['-C', dir, 'commit', '-q', '-m', 'chore: clean tree'], { stdio: 'ignore' })
  const clean = await scanProjectActivity(dir, ctx, { sessions: [], now: T + 1000 })
  assert.equal(clean.dirty, false)
  assert.equal(clean.recent_commit.subject, 'chore: clean tree')
  assert.equal(clean.recent_session, null, '没有匹配会话时写 null')

  const plain = path.join(home, 'plain')
  fs.mkdirSync(plain, { recursive: true })
  fs.writeFileSync(path.join(plain, 'note.txt'), 'plain\n', 'utf8')
  const noGit = await scanProjectActivity(plain, ctx, { sessions: [], now: T + 1000 })
  assert.equal(noGit.recent_commit, null)
  assert.equal(noGit.dirty, null)
  assert.ok(Date.parse(noGit.last_file_modified_at) > 0)
  assert.equal(noGit.recent_file, 'note.txt')
})

test('background loop: tick 写入 activity；list/brief 读缓存且不调用会话/活会话扫描', async (t) => {
  const home = tmpHome(t)
  const dir = path.join(home, 'project')
  fs.mkdirSync(dir, { recursive: true })
  let sha7 = ''
  if (HAS_GIT) {
    initGit(dir, 'docs: cache summary')
    sha7 = execFileSync('git', ['-C', dir, 'rev-parse', '--short=7', 'HEAD'], { encoding: 'utf8' }).trim()
  } else {
    fs.writeFileSync(path.join(dir, 'a.txt'), 'a\n', 'utf8')
  }
  const store = new ProjectStore(home)
  const { project } = store.add({ path: dir, title: '后台统计项目', goal: '读缓存' })
  const T = Date.now() + 300_000
  const session = {
    sessionId: 'S-cache',
    cwd: dir,
    updatedAt: T,
    projections: { values: { title: '缓存会话标题' } },
  }
  const { ctx, counts } = makeCtx({ sessions: [session] })
  const config = { activity_refresh_sec: 3600 }
  const loop = startActivityLoop(ctx, config, { projects: store, autoStart: false, now: () => T + 1000 })
  t.after(() => loop.stop())

  assert.equal(store.get(project.id).activity, null, 'tick 前 list 只能看到未统计')
  const result = await loop.tick()
  assert.equal(result.ok, true)
  assert.equal(result.succeeded, 1)
  assert.equal(counts.sessions, 1, '一次 tick 只读一次会话列表')
  const cached = store.get(project.id).activity
  assert.equal(cached.last_activity_at, new Date(T).toISOString())
  assert.equal(cached.recent_session.title, '缓存会话标题')
  assert.equal(cached.scanned_at, new Date(T + 1000).toISOString())
  if (HAS_GIT) assert.equal(cached.recent_commit.sha.slice(0, 7), sha7)

  // 模拟 tick 后项目又产生新文件：list/brief 仍应只读旧缓存、不现场扫描。
  fs.writeFileSync(path.join(dir, 'after-tick.txt'), 'later\n', 'utf8')
  const before = { ...counts }
  const tool = createProjectTool({ ctx, config, projects: store })
  const listText = await tool.execute({ action: 'list' }, {})
  assert.match(listText, /动态：/)
  assert.match(listText, /最近活动 \d{2}-\d{2} \d{2}:\d{2}/)
  assert.match(listText, /缓存会话标题/)
  assert.match(listText, /统计于/)
  if (HAS_GIT) {
    assert.ok(listText.includes(`提交 ${sha7}`), 'list 输出带缓存提交 sha 缩写')
    assert.match(listText, /工作区干净/)
  }
  assert.deepEqual(counts, before, 'assistant_project list 不触发会话/活会话扫描')

  const briefTool = createBriefTool({ config, projects: store, memory: emptyMemory(), homeDir: home })
  const briefText = await briefTool.execute({})
  assert.match(briefText, /后台统计项目/)
  assert.match(briefText, /最近活动 \d{2}-\d{2} \d{2}:\d{2}/)
  assert.match(briefText, /统计于/)
  assert.deepEqual(counts, before, 'assistant_brief 不触发会话/活会话扫描')
  assert.equal(store.get(project.id).activity.scanned_at, cached.scanned_at)
  assert.equal(store.get(project.id).activity.recent_file.includes('after-tick.txt'), false)

  const reloaded = new ProjectStore(home)
  assert.deepEqual(reloaded.get(project.id).activity, cached, '后台结果已落盘到项目册数据')
  const disk = readJson(projectsFile(home), null).value
  assert.equal(disk.projects[0].title, '后台统计项目')
  assert.ok(disk.projects[0].activity)
})

test('手动 refresh_activity: 显式扫描并按 id/path 限定；无缓存时提示尚未统计', async (t) => {
  const home = tmpHome(t)
  const dirA = path.join(home, 'a')
  const dirB = path.join(home, 'b')
  fs.mkdirSync(dirA, { recursive: true })
  fs.mkdirSync(dirB, { recursive: true })
  fs.writeFileSync(path.join(dirA, 'a.txt'), 'a\n', 'utf8')
  fs.writeFileSync(path.join(dirB, 'b.txt'), 'b\n', 'utf8')
  const store = new ProjectStore(home)
  const a = store.add({ path: dirA, title: 'A' }).project
  const b = store.add({ path: dirB, title: 'B' }).project
  const { ctx, counts } = makeCtx({ sessions: [] })
  const tool = createProjectTool({ ctx, config: { activity_refresh_sec: 3600 }, projects: store })
  const before = await tool.execute({ action: 'list', include_workspaces: false }, {})
  assert.match(before, /尚未统计/)
  assert.equal(counts.sessions, 0, 'list 不扫描')

  const one = await tool.execute({ action: 'refresh_activity', id: a.id }, {})
  assert.equal(counts.sessions, 1)
  assert.match(one, /成功 1/)
  assert.match(one, /最近活动/)
  assert.ok(store.get(a.id).activity)
  assert.equal(store.get(b.id).activity, null, '传 id 只刷新该项目')

  const all = await tool.execute({ action: 'refresh_activity' }, {})
  assert.equal(counts.sessions, 2, '全量手动刷新再读一次会话列表')
  assert.match(all, /成功 2/)
  assert.ok(store.get(a.id).activity)
  assert.ok(store.get(b.id).activity)
  assert.ok(store.get(b.id).activity.last_file_modified_at)
  await assert.rejects(
    () => tool.execute({ action: 'refresh_activity', id: 'p_missing' }, {}),
    /找不到要刷新动态的项目/,
  )
})

test('activity_refresh_sec=0: 不起定时器、不扫描；正数则挂 unref 定时器并可停止', async (t) => {
  const home = tmpHome(t)
  const dir = path.join(home, 'p')
  fs.mkdirSync(dir, { recursive: true })
  const store = new ProjectStore(home)
  store.add({ path: dir, title: 'P' })
  const { ctx, counts } = makeCtx({ sessions: [] })
  assert.equal(startActivityLoop(ctx, { activity_refresh_sec: 0 }, { projects: store }), null)
  await new Promise((resolve) => setTimeout(resolve, 30))
  assert.equal(counts.sessions, 0)
  assert.equal(getActivityLoopStatus().running, false)

  const loop = startActivityLoop(ctx, { activity_refresh_sec: 3600 }, {
    projects: store,
    refreshOnStart: false,
  })
  t.after(() => loop.stop())
  assert.ok(loop.timer, '启用时挂了 setInterval')
  assert.equal(getActivityLoopStatus().running, true)
  assert.equal(loop.intervalMs, 300 * 1000, '默认活跃项目 5 分钟 tick')
  assert.equal(loop.baseIntervalMs, 3600 * 1000)
  assert.equal(loop.activeIntervalMs, 300 * 1000)
  loop.stop()
  assert.equal(getActivityLoopStatus().running, false)
  assert.equal(loop.timer, null)
  const afterStop = await loop.tick()
  assert.equal(afterStop.skipped, true)
  assert.equal(afterStop.reason, 'stopped')

  // active=0：关闭活跃加速，tick 回到基础间隔（保持旧行为）。
  const legacy = startActivityLoop(ctx, { activity_refresh_sec: 3600, activity_refresh_active_sec: 0 }, {
    projects: store,
    autoStart: false,
  })
  t.after(() => legacy.stop())
  assert.equal(legacy.intervalMs, 3600 * 1000)
})

test('活跃判定：running 会话 / 近 10 分钟会话更新 / 缓存 last_activity_at；过窗/非本项目的活动不算', () => {
  const nowMs = Date.parse('2026-12-29T12:00:00.000Z')
  const iso = (deltaMs) => new Date(nowMs - deltaMs).toISOString()
  const project = { id: 'p1', path: 'D:\\projA', activity: null }
  assert.equal(activityProjectIsActive(project, [], nowMs), false)
  assert.equal(activityProjectIsActive(project, [
    { id: 'S-run', cwd: 'D:\\projA', updated_at: iso(60 * 60_000), running: true },
  ], nowMs), true, '运行中会话即使旧也活跃')
  assert.equal(activityProjectIsActive(project, [
    { id: 'S-recent', cwd: 'D:\\projA\\sub', updated_at: iso(5 * 60_000), running: false },
  ], nowMs), true, '近 10 分钟会话更新')
  assert.equal(activityProjectIsActive(project, [
    { id: 'S-old', cwd: 'D:\\projA', updated_at: iso(11 * 60_000), running: false },
  ], nowMs), false, '超过 10 分钟窗口且不在运行')
  assert.equal(activityProjectIsActive(project, [
    { id: 'S-other', cwd: 'D:\\projB', updated_at: iso(1_000), running: true },
  ], nowMs), false, '别的项目的会话不算')
  const cached = { ...project, activity: { last_activity_at: iso(8 * 60_000) } }
  assert.equal(activityProjectIsActive(cached, [], nowMs), true, '缓存 last_activity_at 在窗口内')
  assert.equal(activityProjectIsActive({ ...project, activity: { last_activity_at: iso(10 * 60_000 + 1) } }, [], nowMs), false)
})

test('分级刷新：活跃项目按 active 间隔、非活跃项目等到基础间隔；tick 只读一次会话元数据', async (t) => {
  const home = tmpHome(t)
  const dirA = path.join(home, 'active-project')
  const dirB = path.join(home, 'idle-project')
  fs.mkdirSync(dirA, { recursive: true })
  fs.mkdirSync(dirB, { recursive: true })
  fs.writeFileSync(path.join(dirA, 'a.txt'), 'a\n', 'utf8')
  fs.writeFileSync(path.join(dirB, 'b.txt'), 'b\n', 'utf8')
  const store = new ProjectStore(home)
  const a = store.add({ path: dirA, title: '活跃项目' }).project
  const b = store.add({ path: dirB, title: '闲置项目' }).project
  const t0 = Date.parse('2026-12-29T12:00:00.000Z')
  // 固定过去时刻的测试夹具：把文件 mtime 也钉在 t0 之前，避免真实系统时钟晚于 t0
  // 时被 scanProjectActivity 当成“未来活动”，令闲置项目在 +5 分钟被误判为活跃。
  const old = new Date(t0 - 2 * 3_600_000)
  fs.utimesSync(path.join(dirA, 'a.txt'), old, old)
  fs.utimesSync(path.join(dirB, 'b.txt'), old, old)
  const session = { sessionId: 'S-active', cwd: dirA, updatedAt: t0, running: true }
  const { ctx, counts } = makeCtx({ sessions: [session] })
  const loop = startActivityLoop(ctx, { activity_refresh_sec: 3600, activity_refresh_active_sec: 300 }, {
    projects: store,
    autoStart: false,
    now: () => t0,
  })
  t.after(() => loop.stop())

  const first = await loop.tick(t0)
  assert.equal(first.total, 2, '首次 tick 全量预热')
  assert.equal(first.succeeded, 2)
  assert.equal(counts.sessions, 1, '一级 tick 只读一次会话列表')
  assert.equal(counts.agents, 1)
  assert.deepEqual([...first.due_ids].sort(), [a.id, b.id].sort())

  const second = await loop.tick(t0 + 300_000)
  assert.equal(second.total, 1, '5 分钟后只刷新活跃项目')
  assert.deepEqual(second.due_ids, [a.id])
  assert.equal(second.active_ids.includes(a.id), true)
  assert.equal(second.active_ids.includes(b.id), false)
  assert.equal(second.deferred, 1)
  assert.equal(store.get(b.id).activity.scanned_at, new Date(t0).toISOString(), '闲置项目缓存未更新')
  assert.equal(store.get(a.id).activity.scanned_at, new Date(t0 + 300_000).toISOString())

  const idle = await loop.tick(t0 + 600_000)
  assert.equal(idle.total, 1, '仍只刷活跃项目（闲置未到 1 小时）')
  assert.deepEqual(idle.due_ids, [a.id])

  const hourly = await loop.tick(t0 + 3_600_000)
  assert.equal(hourly.total, 2, '1 小时点活跃与闲置都到期')
  assert.deepEqual([...hourly.due_ids].sort(), [a.id, b.id].sort())

  // 仅缓存 last_activity_at 近 10 分钟、无 running 会话的项目也按活跃处理。
  const c = store.add({ path: path.join(home, 'cached-project'), title: '缓存活跃' }).project
  fs.mkdirSync(c.path, { recursive: true })
  store.setActivity(c.id, { scanned_at: new Date(t0).toISOString(), last_activity_at: new Date(t0).toISOString() })
  const t1 = t0 + 3_600_000
  const selected = selectDueActivityProjects({
    projects: store.list(),
    sessions: [],
    nowMs: t1,
    lastRefreshed: new Map([[a.id, t1], [b.id, t1], [c.id, t1 - 300_000]]),
    baseIntervalMs: 3_600_000,
    activeIntervalMs: 300_000,
  })
  // 在 t1 看，c 的缓存 last_activity_at 仍是 t0（相对 t1 已过去 1 小时，不在 10 分钟窗口），
  // 所以用 t0+300s 验证活跃窗口判定更直观。
  const selectedAtWarm = selectDueActivityProjects({
    projects: store.list(),
    sessions: [],
    nowMs: t0 + 300_000,
    lastRefreshed: new Map([[a.id, t0 + 300_000], [b.id, t0], [c.id, t0]]),
    baseIntervalMs: 3_600_000,
    activeIntervalMs: 300_000,
  })
  assert.ok(selectedAtWarm.activeIds.includes(c.id))
  assert.ok(selectedAtWarm.due.map((p) => p.id).includes(c.id))
  assert.equal(selected.due.some((p) => p.id === c.id), false)
})

test('失败降级不抛: 会话/活会话服务抛错、项目目录不存在时 tick 仍返回，动态字段写 null；重叠 tick 跳过', async (t) => {
  const home = tmpHome(t)
  const missing = path.join(home, 'deleted-project')
  const store = new ProjectStore(home)
  const { project } = store.add({ path: missing, title: '已不存在' })
  const { ctx } = makeCtx({ listImpl: async () => { throw new Error('sessions down') }, agentsThrow: true })
  const loop = startActivityLoop(ctx, { activity_refresh_sec: 3600 }, {
    projects: store,
    autoStart: false,
    now: () => new Date('2026-12-26T10:00:00.000Z'),
  })
  t.after(() => loop.stop())

  const running = loop.tick()
  const overlapped = await loop.tick()
  assert.equal(overlapped.skipped, true)
  assert.equal(overlapped.reason, 'busy')
  const result = await running
  assert.equal(result.ok, true, '数据源失败是降级而非项目失败')
  assert.equal(result.succeeded, 1)
  const activity = store.get(project.id).activity
  assert.equal(activity.scanned_at, '2026-12-26T10:00:00.000Z')
  assert.equal(activity.last_activity_at, null)
  assert.equal(activity.recent_session, null)
  assert.equal(activity.recent_commit, null)
  assert.equal(activity.last_file_modified_at, null)
  assert.equal(activity.dirty, null)
})

test('并发写安全: 后台扫描等待期间的人工更新保留、被删项目不写回；旧值失败回滚', async (t) => {
  const home = tmpHome(t)
  const dirA = path.join(home, 'keep')
  const dirB = path.join(home, 'remove')
  fs.mkdirSync(dirA, { recursive: true })
  fs.mkdirSync(dirB, { recursive: true })
  fs.writeFileSync(path.join(dirA, 'a.txt'), 'a\n', 'utf8')
  fs.writeFileSync(path.join(dirB, 'b.txt'), 'b\n', 'utf8')
  const store = new ProjectStore(home)
  const a = store.add({ path: dirA, title: '旧标题' }).project
  const b = store.add({ path: dirB, title: '将被移除' }).project

  let releaseList
  let markStarted
  const started = new Promise((resolve) => { markStarted = resolve })
  const gate = new Promise((resolve) => { releaseList = resolve })
  const { ctx } = makeCtx({
    listImpl: async () => {
      markStarted()
      await gate
      return { items: [] }
    },
  })
  const pending = refreshProjectActivities({ ctx, projects: store })
  await started
  store.update(a.id, { title: '扫描期间的新标题', next: '扫描期间的新下一步' })
  store.remove(b.id)
  releaseList()
  const result = await pending

  assert.equal(result.succeeded, 1)
  assert.equal(result.skipped, 1, '被删项目扫描完成后跳过写入')
  assert.equal(result.items.find((item) => item.id === a.id).title, '扫描期间的新标题')
  const after = store.get(a.id)
  assert.equal(after.title, '扫描期间的新标题', '后台写缓存不覆盖期间的人工 update')
  assert.equal(after.next, '扫描期间的新下一步')
  assert.ok(after.activity)
  assert.equal(store.get(b.id), undefined)
  const reloaded = new ProjectStore(home)
  assert.equal(reloaded.get(a.id).title, '扫描期间的新标题')
  assert.ok(reloaded.get(a.id).activity)
  assert.equal(reloaded.get(b.id), undefined)

  // 写盘失败时 setActivity 回滚内存并抛给调用方计数，不留下半写缓存。
  const before = store.get(a.id).activity
  const originalSave = store.save
  store.save = () => { throw new Error('disk full') }
  assert.throws(() => store.setActivity(a.id, { ...before, dirty: true }), /disk full/)
  store.save = originalSave
  assert.deepEqual(store.get(a.id).activity, before)

  // 格式化函数纯读缓存：未统计给出提示，有缓存时带提交/脏状态。
  assert.match(formatActivitySummary(null), /尚未统计/)
  assert.match(formatActivitySummary({}), /尚未统计/)
  assert.match(formatActivitySummary({ recent_commit: { sha: 'deadbeef12345678' } }), /提交 deadbee/)
  const text = formatActivitySummary({
    scanned_at: '2026-12-26T10:00:00.000Z',
    last_activity_at: '2026-12-26T09:30:00.000Z',
    recent_commit: { sha: '6d35f04abcdef1234567890', date: '2026-12-26T09:00:00.000Z', subject: 'docs: demo' },
    dirty: true,
  }, new Date('2026-12-26T11:00:00'))
  assert.match(text, /最近活动/)
  assert.match(text, /提交 6d35f04/)
  assert.match(text, /有未提交改动/)
})
