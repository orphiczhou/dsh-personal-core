/**
 * P7.23 项目短期目标（short_goal）：旧册兼容、update/清除/上限、list/brief 展示、
 * >24h stale 标记、提示词同步。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ProjectStore, SHORT_GOAL_MAX_CHARS } from '../lib/projects.js'
import { projectsFile } from '../lib/paths.js'
import { formatProjectProgressLines, SHORT_GOAL_STALE_MS } from '../lib/format.js'
import { createProjectTool } from '../lib/tools/project.js'
import { createBriefTool } from '../lib/tools/brief.js'
import { CHIEF_STYLE_BLOCK, DEFAULT_OPERATING } from '../lib/persona.js'

function tmpHome(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pc-short-goal-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

function emptyMemory() {
  return { stats: () => ({ total: 0, verified: 0, candidate: 0, user: 0, project: 0, bad_lines: 0 }) }
}

test('short_goal：旧 projects.json 缺字段读取补空/null且不写回；update 自动时间戳、清除、上限', (t) => {
  const home = tmpHome(t)
  const projectDir = path.join(home, 'legacy')
  fs.mkdirSync(path.join(home, 'personal-core'), { recursive: true })
  fs.writeFileSync(projectsFile(home), JSON.stringify({
    version: 1,
    active_project_id: 'p_legacy',
    projects: [{
      id: 'p_legacy',
      path: projectDir,
      title: '旧项目',
      goal: '旧目标',
      next: '旧下一步',
      status: 'active',
      created_at: '2026-12-01T00:00:00.000Z',
      updated_at: '2026-12-01T00:00:00.000Z',
    }],
  }), 'utf8')
  const beforeRaw = fs.readFileSync(projectsFile(home), 'utf8')
  const store = new ProjectStore(home)
  const legacy = store.get('p_legacy')
  assert.equal(legacy.short_goal, '')
  assert.equal(legacy.short_goal_updated_at, null)
  assert.equal(fs.readFileSync(projectsFile(home), 'utf8'), beforeRaw, '纯读不主动写回旧册')
  assert.equal(SHORT_GOAL_MAX_CHARS, 200)

  // add 新项目自带空字段。
  const dir = path.join(home, 'new-project')
  fs.mkdirSync(dir, { recursive: true })
  const added = store.add({ path: dir, title: '新项目' }).project
  assert.equal(added.short_goal, '')
  assert.equal(added.short_goal_updated_at, null)

  const updated = store.update('p_legacy', { short_goal: '  推进 P7.23 审计收口  ' })
  assert.equal(updated.short_goal, '推进 P7.23 审计收口')
  assert.match(updated.short_goal_updated_at, /^\d{4}-\d{2}-\d{2}T/)
  assert.equal(store.update('p_legacy', { goal: '只改目标' }).short_goal, '推进 P7.23 审计收口', '不改 short_goal 时保留原值/时间戳')
  const reloaded = new ProjectStore(home).get('p_legacy')
  assert.equal(reloaded.short_goal, '推进 P7.23 审计收口')
  assert.equal(reloaded.short_goal_updated_at, updated.short_goal_updated_at)

  const cleared = store.update('p_legacy', { short_goal: '   ' })
  assert.equal(cleared.short_goal, '')
  assert.equal(cleared.short_goal_updated_at, null)
  assert.throws(() => store.update('p_legacy', { short_goal: 'x'.repeat(SHORT_GOAL_MAX_CHARS + 1) }), /short_goal 过长/)
  assert.throws(() => store.update('p_legacy', { short_goal: null }), /short_goal 必须是字符串/)
  assert.throws(() => store.update('p_legacy', {}), /至少提供一个/)
})

test('short_goal 展示：保持 3 行；未设置/新鲜/超过 24h stale/缺时间戳各分支', () => {
  const now = new Date('2026-12-29T12:00:00.000Z')
  const base = {
    id: 'p1', title: '项目', path: 'D:\\proj', status: 'active',
    goal: '目标', next: '下一步', root_sessions: [], sessions: [],
  }
  const fresh = formatProjectProgressLines({
    ...base, short_goal: '推进 X', short_goal_updated_at: new Date(now.getTime() - SHORT_GOAL_STALE_MS + 1000).toISOString(),
  }, { now })
  assert.equal(fresh.length, 3)
  assert.match(fresh[1], /短期目标：推进 X｜目标：目标｜下一步：下一步/)
  assert.doesNotMatch(fresh[1], /stale/)

  const stale = formatProjectProgressLines({
    ...base, short_goal: '推进 X', short_goal_updated_at: new Date(now.getTime() - SHORT_GOAL_STALE_MS - 1).toISOString(),
  }, { now })
  assert.match(stale[1], /短期目标：推进 X（⚠ stale >24h，请重填）｜目标：/)

  const noTime = formatProjectProgressLines({ ...base, short_goal: '推进 X' }, { now })
  assert.match(noTime[1], /短期目标：推进 X｜目标：/)
  assert.doesNotMatch(noTime[1], /stale/)

  const empty = formatProjectProgressLines({ ...base, short_goal: '' }, { now })
  assert.match(empty[1], /短期目标：未设置｜目标：/)
  assert.equal(formatProjectProgressLines({ ...base, short_goal: 'x', short_goal_updated_at: 'bad-date' }, { now })[1].includes('stale'), false)
})

test('short_goal：assistant_project update/list 与 assistant_brief 都显示；空串清除；schema 有字段', async (t) => {
  const home = tmpHome(t)
  const dir = path.join(home, 'proj')
  fs.mkdirSync(dir, { recursive: true })
  const store = new ProjectStore(home)
  const { project } = store.add({ path: dir, title: '短期目标项目' })
  const projectTool = createProjectTool({ ctx: {}, config: {}, projects: store })
  assert.ok(projectTool.parameters.properties.short_goal)

  const updated = await projectTool.execute({ action: 'update', id: project.id, short_goal: '写 docs/59 并跑测试' }, {})
  assert.match(updated, /短期目标：写 docs\/59 并跑测试｜目标：/)
  assert.equal(store.get(project.id).short_goal, '写 docs/59 并跑测试')
  assert.ok(store.get(project.id).short_goal_updated_at)

  const listed = await projectTool.execute({ action: 'list', include_workspaces: false }, {})
  assert.match(listed, /短期目标：写 docs\/59 并跑测试/)
  const brief = createBriefTool({ config: {}, projects: store, memory: emptyMemory(), homeDir: home })
  const briefText = await brief.execute({})
  assert.match(briefText, /短期目标：写 docs\/59 并跑测试/)

  await projectTool.execute({ action: 'update', id: project.id, short_goal: '' }, {})
  assert.equal(store.get(project.id).short_goal, '')
  assert.equal(store.get(project.id).short_goal_updated_at, null)
  assert.match(await projectTool.execute({ action: 'list', include_workspaces: false }, {}), /短期目标：未设置/)
  await assert.rejects(
    () => projectTool.execute({ action: 'update', id: project.id, short_goal: 'x'.repeat(SHORT_GOAL_MAX_CHARS + 1) }, {}),
    /short_goal 过长/,
  )
})

test('short_goal：参谋长回复规约 / DEFAULT_OPERATING / persona/OPERATING.md 均要求派活或收口后更新', () => {
  assert.match(CHIEF_STYLE_BLOCK, /assistant_project update short_goal=/)
  assert.match(CHIEF_STYLE_BLOCK, /派活或收口后/)
  assert.match(DEFAULT_OPERATING, /assistant_project update short_goal=/)
  const operatingFile = fs.readFileSync(new URL('../persona/OPERATING.md', import.meta.url), 'utf8')
  assert.match(operatingFile, /short_goal=/)
  assert.match(operatingFile, /派活或收口后/)
})
