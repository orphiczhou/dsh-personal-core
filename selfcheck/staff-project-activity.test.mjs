/**
 * 浮窗侧栏「项目」页：最近活动排序 / 相对时间 / 活跃度颜色分级 / 无活动降级。
 * 纯逻辑在 lib/project-activity-view.js；shell.js 与 floating.css 只做薄接入。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  STAFF_ACTIVITY_ACTIVE_MAX_MS,
  STAFF_ACTIVITY_RECENT_MAX_MS,
  staffActivityUiText,
  staffActivityLegend,
  formatStaffActivityDateTime,
  formatStaffProjectActivityTime,
  classifyStaffActivity,
  staffProjectActivity,
  sortStaffProjectsByActivity,
  normalizeStaffProjectActivity,
  staffProjectLastActivityAt,
  STAFF_SNAPSHOT_STALE_MS,
  staffSnapshotNeedsRefresh,
} from '../lib/project-activity-view.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const shellSource = fs.readFileSync(path.join(root, 'dist', 'helper', 'assets', 'shell.js'), 'utf8')
const cssSource = fs.readFileSync(path.join(root, 'dist', 'helper', 'assets', 'floating.css'), 'utf8')
const hostSource = fs.readFileSync(path.join(root, 'dist', 'host', 'index.js'), 'utf8')

const NOW = new Date(2026, 11, 27, 12, 0, 0).getTime()
const ago = (ms) => new Date(NOW - ms).toISOString()
const project = (id, activity) => ({
  id,
  title: id,
  path: `D:\\Codes\\${id}`,
  status: 'active',
  ...(activity === undefined ? {} : { activity }),
})

test('相对时间：刚刚 / N 分钟前 / N 小时前 / 超过一天显示本地日期时间；英文与无效值降级', () => {
  assert.equal(formatStaffProjectActivityTime(ago(30 * 1000), NOW), '刚刚')
  assert.equal(formatStaffProjectActivityTime(ago(3 * 60 * 1000), NOW), '3 分钟前')
  assert.equal(formatStaffProjectActivityTime(ago(2 * 60 * 60 * 1000), NOW), '2 小时前')
  assert.equal(formatStaffProjectActivityTime(ago(23 * 60 * 60 * 1000 + 59 * 1000), NOW), '23 小时前')
  const oldIso = new Date(2026, 11, 25, 9, 5, 30).toISOString()
  assert.equal(formatStaffProjectActivityTime(oldIso, NOW), '2026-12-25 09:05')
  assert.match(formatStaffProjectActivityTime(ago(25 * 60 * 60 * 1000), NOW), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/)
  assert.equal(formatStaffActivityDateTime(oldIso, true), '2026-12-25 09:05:30')
  // 未来时间（时钟微偏）按刚刚，不出现负数。
  assert.equal(formatStaffProjectActivityTime(NOW + 5000, NOW), '刚刚')
  // 英文。
  assert.equal(formatStaffProjectActivityTime(ago(30 * 1000), NOW, 'en'), 'just now')
  assert.equal(formatStaffProjectActivityTime(ago(3 * 60 * 1000), NOW, 'en'), '3m ago')
  assert.equal(formatStaffProjectActivityTime(ago(2 * 60 * 60 * 1000), NOW, 'en'), '2h ago')
  // 无活动/非法值降级，不抛。
  for (const empty of [null, undefined, '', 'not-a-date', {}, 0, -1, Number.NaN]) {
    assert.equal(formatStaffProjectActivityTime(empty, NOW), '暂无活动')
    assert.equal(formatStaffProjectActivityTime(empty, NOW, 'en'), 'No activity yet')
    assert.equal(formatStaffActivityDateTime(empty), '')
  }
})

test('活跃度分级：≤5 分钟 active、≤1 小时 recent、>1 小时 idle、无活动/坏值 none', () => {
  assert.equal(STAFF_ACTIVITY_ACTIVE_MAX_MS, 5 * 60 * 1000)
  assert.equal(STAFF_ACTIVITY_RECENT_MAX_MS, 60 * 60 * 1000)
  assert.equal(classifyStaffActivity(NOW, NOW), 'active')
  assert.equal(classifyStaffActivity(NOW - STAFF_ACTIVITY_ACTIVE_MAX_MS, NOW), 'active')
  assert.equal(classifyStaffActivity(NOW - STAFF_ACTIVITY_ACTIVE_MAX_MS - 1, NOW), 'recent')
  assert.equal(classifyStaffActivity(NOW - STAFF_ACTIVITY_RECENT_MAX_MS, NOW), 'recent')
  assert.equal(classifyStaffActivity(NOW - STAFF_ACTIVITY_RECENT_MAX_MS - 1, NOW), 'idle')
  assert.equal(classifyStaffActivity(NOW + 30000, NOW), 'active', '未来时间不误判较早')
  for (const empty of [null, undefined, '', 'bad', 0, -5]) {
    assert.equal(classifyStaffActivity(empty, NOW), 'none')
  }
})

test('项目视图：文字 label/hint 与 tooltip 数据随级别变化；无活动/旧数据/坏 activity 降级', () => {
  const active = staffProjectActivity(project('a', { last_activity_at: ago(2 * 60 * 1000), scanned_at: ago(60000) }), NOW)
  assert.equal(active.level, 'active')
  assert.equal(active.label, '正在活跃')
  assert.match(active.hint, /5 分钟/)
  assert.equal(active.relative, '2 分钟前')
  assert.match(active.absolute, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  assert.equal(active.timestamp, NOW - 2 * 60 * 1000)

  const recent = staffProjectActivity(project('r', { last_activity_at: ago(20 * 60 * 1000) }), NOW)
  assert.equal(recent.level, 'recent')
  assert.equal(recent.label, '近期活跃')
  assert.match(recent.hint, /1 小时/)
  assert.equal(recent.relative, '20 分钟前')

  const idle = staffProjectActivity(project('i', { last_activity_at: ago(2 * 60 * 60 * 1000) }), NOW)
  assert.equal(idle.level, 'idle')
  assert.equal(idle.label, '较早')
  assert.match(idle.hint, /1 小时/)
  assert.equal(idle.relative, '2 小时前')

  const en = staffProjectActivity(project('e', { last_activity_at: ago(2 * 60 * 1000) }), NOW, 'en')
  assert.equal(en.label, 'Active now')
  assert.equal(en.relative, '2m ago')
  assert.equal(staffActivityUiText('en').sortHint, 'Sorted by latest activity')
  assert.equal(staffActivityUiText('zh').sortHint, '按最近活动排序，最新在上')

  const degradedInputs = [
    project('legacy'),
    project('null-activity', null),
    project('bad-activity', 'oops'),
    project('no-last', { scanned_at: ago(60000) }),
    project('bad-last', { last_activity_at: 'not-a-date' }),
    project('empty-last', { last_activity_at: '' }),
  ]
  for (const item of degradedInputs) {
    assert.equal(staffProjectLastActivityAt(item), null, item.id)
    const view = staffProjectActivity(item, NOW)
    assert.equal(view.level, 'none', item.id)
    assert.equal(view.label, '暂无活动')
    assert.equal(view.relative, '暂无活动')
    assert.equal(view.absolute, '')
    assert.equal(view.timestamp, null)
    assert.ok(view.hint.length > 0)
  }
  assert.equal(staffProjectLastActivityAt(null), null)
  assert.equal(staffProjectActivity(undefined, NOW).label, '暂无活动')
})

test('排序：按 activity.last_activity_at 倒序；无活动/坏值排最后；同时间与无活动组保持原相对次序且不改输入', () => {
  const oldIdle = project('idle-3h', { last_activity_at: ago(3 * 60 * 60 * 1000) })
  const noneA = project('none-a')
  const activeNew = project('active-2m', { last_activity_at: ago(2 * 60 * 1000) })
  const recent = project('recent-10m', { last_activity_at: ago(10 * 60 * 1000) })
  const noneB = project('none-b', { last_activity_at: null })
  const activeOld = project('active-4m', { last_activity_at: ago(4 * 60 * 1000) })
  const bad = project('bad', { last_activity_at: 'bad-date' })
  const tieA = project('tie-a', { last_activity_at: ago(20 * 60 * 1000) })
  const tieB = project('tie-b', { last_activity_at: ago(20 * 60 * 1000) })
  const original = [oldIdle, noneA, activeNew, recent, noneB, activeOld, bad, tieA, tieB]
  const snapshot = original.map((item) => item.id)
  const sorted = sortStaffProjectsByActivity(original)
  assert.deepEqual(sorted.map((item) => item.id), [
    'active-2m', 'active-4m', 'recent-10m', 'tie-a', 'tie-b', 'idle-3h', 'none-a', 'none-b', 'bad',
  ])
  assert.deepEqual(original.map((item) => item.id), snapshot, '不修改输入数组')
  assert.deepEqual(sortStaffProjectsByActivity(undefined), [])
  assert.deepEqual(sortStaffProjectsByActivity(null), [])
  assert.deepEqual(sortStaffProjectsByActivity([]), [])
})

test('host snapshot 转发安全 activity 字段；纯函数处理旧数据/坏输入不抛', () => {
  const raw = normalizeStaffProjectActivity({
    last_activity_at: '2026-12-27T03:00:00.000Z',
    scanned_at: '2026-12-27T03:05:00.000Z',
    recent_file: 'D:\\secret\\path',
    recent_session: { title: 'private title' },
  })
  assert.deepEqual(raw, { last_activity_at: '2026-12-27T03:00:00.000Z', scanned_at: '2026-12-27T03:05:00.000Z' })
  assert.equal('recent_file' in raw, false)
  assert.deepEqual(normalizeStaffProjectActivity({ last_activity_at: null, scanned_at: '2026-12-27T03:05:00.000Z' }), {
    last_activity_at: null,
    scanned_at: '2026-12-27T03:05:00.000Z',
  })
  for (const bad of [null, undefined, 'str', [], {}, { last_activity_at: 'bad', scanned_at: null }]) {
    assert.equal(normalizeStaffProjectActivity(bad), null)
  }
  assert.ok(hostSource.includes('import { normalizeStaffProjectActivity } from "../../lib/project-activity-view.js";'))
  assert.ok(hostSource.includes('const activity = normalizeStaffProjectActivity(record?.activity);'))
  assert.ok(hostSource.includes('...activity !== null ? { activity } : {}'))
})

test('shell/CSS 接线：排序后渲染、每项显示活动时间+状态+颜色分级+文字/tooltip/图例', () => {
  assert.match(shellSource, /from '\.\.\/\.\.\/\.\.\/lib\/project-activity-view\.js'/)
  assert.ok(shellSource.includes('sortStaffProjectsByActivity(Array.isArray(state.projects) ? state.projects : [])'))
  assert.ok(shellSource.includes('const projects = sortStaffProjectsByActivity('))
  assert.ok(shellSource.includes('appendStaffProject(list, project, now, lang)'))
  assert.ok(shellSource.includes('staffActivityLegend(lang)'))
  assert.ok(shellSource.includes('chip.dataset.activity = entry.level'))
  assert.ok(shellSource.includes('const activity = staffProjectActivity(project, now, lang)'))
  assert.ok(shellSource.includes('item.dataset.activity = activity.level'))
  assert.ok(shellSource.includes('row.dataset.activity = activity.level'))
  assert.ok(shellSource.includes("badge.className = 'staff-activity-badge'"))
  assert.ok(shellSource.includes("badge.textContent = activity.label"))
  assert.ok(shellSource.includes("time.className = 'staff-project-activity-time'"))
  assert.ok(shellSource.includes('time.textContent = activity.relative'))
  assert.ok(shellSource.includes("status.className = 'staff-project-status'"))
  assert.ok(shellSource.includes('status.textContent = statusText'))
  assert.ok(shellSource.includes('${ui.lastActivity}${sep}${activity.relative}'))
  assert.ok(shellSource.includes('${ui.activity}${sep}${activity.label}${sep}${activity.hint}'))
  assert.ok(shellSource.includes('row.title = ['))

  // 颜色变量在浅色/深色主题都定义，规则只用变量（不硬编码颜色）。
  assert.match(cssSource, /:root\s*\{[\s\S]*?--staff-activity-active:\s*#178a55;/)
  assert.match(cssSource, /:root\s*\{[\s\S]*?--staff-activity-recent:\s*var\(--agent-c0\);/)
  assert.match(cssSource, /body\[data-ds-dark-theme\]\s*\{[\s\S]*?--staff-activity-active:\s*#55c98f;/)
  assert.match(cssSource, /body\[data-ds-dark-theme\]\s*\{[\s\S]*?--staff-activity-recent:\s*#6ea8ff;/)
  for (const level of ['active', 'recent', 'idle', 'none']) {
    assert.ok(cssSource.includes(`.staff-project[data-activity="${level}"] .staff-activity-dot`), level)
    assert.ok(cssSource.includes(`.staff-legend-item[data-activity="${level}"] .staff-activity-dot`), level)
  }
  assert.ok(cssSource.includes('background: var(--staff-activity-active);'))
  assert.ok(cssSource.includes('background: var(--staff-activity-recent);'))
  assert.ok(cssSource.includes('background: var(--staff-activity-idle);'))
  assert.ok(cssSource.includes('border-color: color-mix(in srgb, var(--staff-activity-active) 34%, transparent);'))
  assert.ok(cssSource.includes('.staff-project-status {'))
  assert.ok(cssSource.includes('.staff-project-legend {'))
  // 图例文字：4 级都有可见 text label，不只颜色点。
  assert.deepEqual(staffActivityLegend('zh').map((item) => item.label), ['正在活跃', '近期活跃', '较早', '暂无活动'])
  assert.deepEqual(staffActivityLegend('en').map((item) => item.label), ['Active now', 'Recently active', 'Earlier', 'No activity'])
})

test('端到端合同：项目册样例经 host 转发形状 → 行视图级别/文字/排序（数据到渲染的契约，docs/49）', () => {
  // projects.json 形状样例：正常、仅 scanned、activity:null、无 activity 四类。
  const book = [
    { id: 'p1', path: 'D:\\A', title: 'A', status: 'active', activity: { last_activity_at: ago(2 * 60 * 1000), scanned_at: ago(60000), recent_file: 'lib/a.js', recent_session: { title: '私有标题' } } },
    { id: 'p2', path: 'D:\\B', title: 'B', status: 'paused', activity: { last_activity_at: ago(30 * 60 * 1000), scanned_at: ago(60000) } },
    { id: 'p3', path: 'D:\\C', title: 'C', status: 'done', activity: { scanned_at: ago(60000) } },
    { id: 'p4', path: 'D:\\D', title: 'D', status: 'active', activity: null },
    { id: 'p5', path: 'D:\\E', title: 'E', status: 'active' },
  ]
  // host parseProjectsFile 的转发合同：activity 缺/坏 → 不输出该字段；有效 → 只剩两个时间字段。
  const forwarded = book.map((record) => {
    const activity = normalizeStaffProjectActivity(record.activity ?? undefined)
    return { id: record.id, title: record.title, status: record.status, ...(activity !== null ? { activity } : {}) }
  })
  // 渲染器逐行视图：每行都有级别 + 文字；非 none 行必有相对时间与时间戳。
  const views = forwarded.map((project) => staffProjectActivity(project, NOW))
  assert.deepEqual(views.map((view) => view.level), ['active', 'recent', 'none', 'none', 'none'])
  for (const view of views) {
    assert.ok(view.label.length > 0 && view.hint.length > 0)
    if (view.level !== 'none') {
      assert.notEqual(view.relative, '暂无活动')
      assert.notEqual(view.timestamp, null)
    } else {
      assert.equal(view.relative, '暂无活动')
    }
  }
  // 排序合同：有活动在前、最新在上；无活动组保持输入次序（p3/p4/p5）。
  assert.deepEqual(sortStaffProjectsByActivity(forwarded).map((project) => project.id), ['p1', 'p2', 'p3', 'p4', 'p5'])
  // 转发不泄露敏感字段；缺/坏 activity 不输出该键。
  assert.equal('recent_file' in (forwarded[0].activity ?? {}), false)
  assert.equal('recent_session' in (forwarded[0].activity ?? {}), false)
  assert.equal('activity' in forwarded[3], false)
  assert.equal('activity' in forwarded[4], false)
  assert.equal(forwarded[2].activity.last_activity_at, null)
  assert.notEqual(forwarded[2].activity.scanned_at, null)
})

test('真实数据形状：2 分钟前刚活动的项目必须是 active（绿），不能因旧快照误显示为灰', () => {
  // 与 $DSH_HOME/personal-core/projects.json 的当前运行态同形（去掉具体标题/路径）。
  const liveShape = {
    id: 'p_active',
    title: '活跃项目',
    path: 'D:\\Codes\\dsh-personal-core',
    status: 'active',
    activity: { last_activity_at: ago(2 * 60 * 1000), scanned_at: ago(30 * 1000) },
  }
  const view = staffProjectActivity(liveShape, NOW)
  assert.equal(view.level, 'active')
  assert.equal(view.label, '正在活跃')
  assert.notEqual(view.level, 'idle')
  // CSS 明确定义 active 圆点为绿色变量，而不是沿用 idle/灰。
  const activeRuleStart = cssSource.indexOf('.staff-project[data-activity="active"] .staff-activity-dot')
  const recentRuleStart = cssSource.indexOf('.staff-project[data-activity="recent"] .staff-activity-dot')
  assert.ok(activeRuleStart >= 0 && recentRuleStart > activeRuleStart)
  const activeRule = cssSource.slice(activeRuleStart, recentRuleStart)
  assert.match(activeRule, /background:\s*var\(--staff-activity-active\);/)
  assert.match(cssSource, /--staff-activity-active:\s*#55c98f;/)
  assert.match(cssSource, /--staff-activity-active:\s*#178a55;/)
})

test('旧 staff 快照必须补拉一次：宿主 stale-while-revalidate 先回旧缓存时，shell 按 generatedAt 重试', () => {
  assert.equal(STAFF_SNAPSHOT_STALE_MS, 5000)
  assert.equal(staffSnapshotNeedsRefresh({ generatedAt: NOW - STAFF_SNAPSHOT_STALE_MS - 1 }, NOW), true)
  assert.equal(staffSnapshotNeedsRefresh({ generatedAt: NOW - STAFF_SNAPSHOT_STALE_MS }, NOW), false)
  assert.equal(staffSnapshotNeedsRefresh({ generatedAt: NOW - 1000 }, NOW), false)
  for (const bad of [null, undefined, {}, { generatedAt: 'x' }, { generatedAt: 0 }]) {
    assert.equal(staffSnapshotNeedsRefresh(bad, NOW), false)
  }
  assert.ok(shellSource.includes('staffSnapshotNeedsRefresh'))
  assert.ok(shellSource.includes('scheduleStaffRecheck(response.parsed)'))
  assert.ok(shellSource.includes('if (staffRecheckCount >= STAFF_RECHECK_MAX) return'))
  assert.ok(shellSource.includes('const STAFF_AUTO_REFRESH_MS = 60_000'))
  assert.ok(shellSource.includes('syncStaffAutoRefresh()'))
  assert.ok(shellSource.includes('setInterval(() => {'))
})
