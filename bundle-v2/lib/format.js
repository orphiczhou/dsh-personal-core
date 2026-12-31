/**
 * 纯函数工具：文本输出行、clamp、随机子会话名、ISO 时间。无第三方依赖、无副作用（randomName 除外）。
 */
import { randomBytes } from 'node:crypto'

/** 拼接非空行（跳过空串/undefined）。 */
export function line(...parts) {
  return parts.filter((p) => typeof p === 'string' && p !== '').join('\n')
}

/** 数值钳制 [min, max]。 */
export function clamp(n, min, max) {
  const v = Number(n)
  if (!Number.isFinite(v)) return min
  return Math.min(max, Math.max(min, v))
}

/** 项目行渲染：`- title（path）[status]`。 */
export function projectLine(project) {
  if (!project) return ''
  return `- ${project.title}（${project.path}）[${project.status}]` +
    (project.goal ? ` 目标：${project.goal}` : '') +
    (project.next ? ` 下一步：${project.next}` : '')
}

function cleanText(value, fallback = '') {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : fallback
}

function rootSessionLabel(entry) {
  if (!entry || typeof entry !== 'object') return ''
  const id = cleanText(entry.id)
  const title = cleanText(entry.title)
  if (!id && !title) return ''
  return title ? `「${title}」${id || '(无id)'}` : id
}

function childSessionLabel(entry) {
  if (!entry || typeof entry !== 'object') return ''
  const id = cleanText(entry.id)
  if (!id) return ''
  const name = cleanText(entry.name)
  return name ? `${name}=${id}` : id
}

/** 项目短期目标超过此时长未更新即在显示上标 stale（P7.23）。 */
export const SHORT_GOAL_STALE_MS = 24 * 60 * 60 * 1000
/** 项目 goal/next 超过此时长未更新即标「可能过期」（P7.31：聚焦块每轮推送的「下一步」曾是四天前已完成的任务）。 */
export const GOAL_STALE_MS = 7 * 24 * 60 * 60 * 1000

/**
 * goal/next 的陈旧标记：优先字段级 `goal_updated_at`/`next_updated_at`，旧册回退项目级 `updated_at`；
 * 没有可用时间（字段为空或时间不可解析）返回 ''。`field` ∈ {'goal','next'}。
 */
export function staleGoalMarker(project, field, now = new Date()) {
  if (!project || typeof project !== 'object') return ''
  const value = typeof project[field] === 'string' ? project[field].trim() : ''
  if (value === '') return ''
  const own = project[`${field}_updated_at`]
  const raw = typeof own === 'string' && own.trim() !== '' ? own : project.updated_at
  if (typeof raw !== 'string' || raw.trim() === '') return ''
  const ms = Date.parse(raw.trim())
  if (!Number.isFinite(ms)) return ''
  const base = now instanceof Date ? now.getTime() : typeof now === 'number' ? now : Date.now()
  if (!Number.isFinite(base) || base - ms <= GOAL_STALE_MS) return ''
  const date = new Date(ms)
  return `（⚠ ${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} 更新，可能过期）`
}

/**
 * P0-3 项目级进度块的纯函数渲染（assistant_project list 与 assistant_brief 共用）。
 * 只读项目册现有字段；不改写数据、不扫描文件/会话/宿主。
 * 每项目固定 3 行：概览（状态/根会话/活跃子会话数）、目标与下一步、接棒链+子会话+动态。
 * 缺字段/旧数据/坏数组一律降级成占位文本，不抛异常。
 */
export function formatProjectProgressLines(project, options = {}) {
  if (!project || typeof project !== 'object' || Array.isArray(project)) {
    return ['  （无效项目记录）']
  }
  const active = options.active === true
  const now = options.now instanceof Date ? options.now : new Date()
  const title = cleanText(project.title, '(未命名项目)')
  const projectPath = cleanText(project.path, '(路径缺失)')
  const status = cleanText(project.status, '未知')

  const roots = Array.isArray(project.root_sessions)
    ? project.root_sessions.filter((item) => item && typeof item === 'object' && cleanText(item.id))
    : []
  const activeRootId = cleanText(project.active_root_session_id)
  const currentRoot = roots.find((item) => item.id === activeRootId) ?? null
  const currentRootText = currentRoot ? rootSessionLabel(currentRoot) : (activeRootId || '未绑定')
  const handoffCount = roots.filter((item) => item.status === 'handed_off' || cleanText(item.handed_off_to)).length
  const chainText = roots.length > 0
    ? roots.map((item) => {
        const label = rootSessionLabel(item)
        const rootStatus = cleanText(item.status)
        return rootStatus ? `${label}[${rootStatus}]` : label
      }).join(' → ')
    : (activeRootId ? activeRootId : '无')

  let children = Array.isArray(project.sessions)
    ? project.sessions.filter((item) => item && typeof item === 'object' && cleanText(item.id))
    : []
  if (children.length === 0 && cleanText(project.last_session_id)) {
    children = [{
      id: cleanText(project.last_session_id),
      name: cleanText(project.last_child_name),
      last_run_at: cleanText(project.last_run_at),
    }]
  }
  const inactiveStatuses = new Set(['closed', 'done', 'handed_off'])
  const activeChildren = children.filter((item) => !inactiveStatuses.has(cleanText(item.status)))
  const maxSessions = Number.isInteger(options.maxSessions) && options.maxSessions > 0 ? options.maxSessions : 8
  const shownChildren = children.slice(0, maxSessions).map(childSessionLabel).filter(Boolean)
  if (children.length > shownChildren.length) shownChildren.push(`…等 ${children.length} 个`)
  const childrenText = shownChildren.length > 0 ? shownChildren.join('、') : '无'
  const childrenCountText = children.length > activeChildren.length
    ? `活跃子会话 ${activeChildren.length}（共 ${children.length}）`
    : `活跃子会话 ${activeChildren.length}`
  const rootPart = `根会话：${currentRootText}${roots.length > 0 ? `（接棒 ${handoffCount} 次）` : ''}`
  const goal = cleanText(project.goal, '未设定')
  const next = cleanText(project.next, '未设定')
  const shortGoal = cleanText(project.short_goal)
  let shortGoalStale = false
  if (shortGoal !== '') {
    const updatedMs = typeof project.short_goal_updated_at === 'string' && project.short_goal_updated_at.trim() !== ''
      ? Date.parse(project.short_goal_updated_at.trim())
      : NaN
    if (Number.isFinite(updatedMs) && now.getTime() - updatedMs > SHORT_GOAL_STALE_MS) shortGoalStale = true
  }
  const shortGoalText = shortGoal === ''
    ? '未设置'
    : `${shortGoal}${shortGoalStale ? '（⚠ stale >24h，请重填）' : ''}`
  return [
    `${active ? '★ ' : '  '}${title}（${projectPath}）[${status}]｜${rootPart}｜${childrenCountText}`,
    `  短期目标：${shortGoalText}｜目标：${goal}${staleGoalMarker(project, 'goal', now)}｜下一步：${next}${staleGoalMarker(project, 'next', now)}`,
    `  根会话链：${chainText}｜子会话：${childrenText}｜${formatActivitySummary(project.activity, now)}`,
  ]
}

function pad2(value) {
  return String(value).padStart(2, '0')
}

/** 项目动态时间显示：当年 `MM-DD HH:mm`，跨年 `YYYY-MM-DD HH:mm`（本地时区）。 */
export function formatActivityTime(value, now = new Date()) {
  let ms
  if (value instanceof Date) ms = value.getTime()
  else if (typeof value === 'number') ms = value
  else if (typeof value === 'string' && value.trim() !== '') ms = Date.parse(value.trim())
  if (!Number.isFinite(ms)) return ''
  const date = new Date(ms)
  if (!Number.isFinite(date.getTime())) return ''
  const clock = `${pad2(date.getHours())}:${pad2(date.getMinutes())}`
  const sameYear = now instanceof Date && Number.isFinite(now.getTime()) && date.getFullYear() === now.getFullYear()
  return sameYear
    ? `${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${clock}`
    : `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${clock}`
}

function clipActivityLabel(value, max = 18) {
  const chars = Array.from(String(value ?? '').replace(/\s+/g, ' ').trim())
  if (chars.length <= max) return chars.join('')
  return chars.slice(0, max).join('') + '…'
}

/**
 * 项目动态缓存的一行摘要（list/brief 共用）。只读传入的 activity，不触发任何扫描。
 * 例：`动态：最近活动 12-26 18:45 · 提交 6d35f04「docs: …」 · 会话「…」 · 文件 12-26 18:42 · 工作区干净 · 统计于 12-26 19:00`
 */
export function formatActivitySummary(activity, now = new Date()) {
  if (!activity || typeof activity !== 'object' || Array.isArray(activity)) {
    return '动态：尚未统计（可 assistant_project action=refresh_activity 刷新）'
  }
  const scanned = formatActivityTime(activity.scanned_at, now)
  const hasStat = scanned !== ''
    || activity.last_activity_at != null
    || activity.recent_session != null
    || activity.recent_commit != null
    || activity.last_file_modified_at != null
    || activity.recent_file != null
    || typeof activity.dirty === 'boolean'
  if (!hasStat) return '动态：尚未统计（可 assistant_project action=refresh_activity 刷新）'
  const parts = []
  const lastActivity = formatActivityTime(activity.last_activity_at, now)
  parts.push(lastActivity ? `最近活动 ${lastActivity}` : '暂无活动')

  const commit = activity.recent_commit
  if (commit && typeof commit === 'object' && typeof commit.sha === 'string' && commit.sha !== '') {
    const subject = typeof commit.subject === 'string' && commit.subject.trim() !== ''
      ? `「${clipActivityLabel(commit.subject)}」`
      : ''
    parts.push(`提交 ${commit.sha.slice(0, 7)}${subject}`)
  }

  const session = activity.recent_session
  if (session && typeof session === 'object' && typeof session.id === 'string' && session.id !== '') {
    const label = typeof session.title === 'string' && session.title.trim() !== ''
      ? `「${clipActivityLabel(session.title)}」`
      : ` ${session.id}`
    const at = formatActivityTime(session.updated_at, now)
    parts.push(`会话${label}${at ? ` ${at}` : ''}`)
  }

  const fileAt = formatActivityTime(activity.last_file_modified_at, now)
  if (fileAt) parts.push(`文件 ${fileAt}${activity.recent_file ? `（${clipActivityLabel(activity.recent_file, 28)}）` : ''}`)
  if (activity.dirty === true) parts.push('有未提交改动')
  else if (activity.dirty === false) parts.push('工作区干净')
  if (scanned !== '') parts.push(`统计于 ${scanned}`)
  return `动态：${parts.join(' · ')}`
}

/** 记忆行渲染：`[scope/kind/status] text`。 */
export function memoryLine(entry) {
  if (!entry) return ''
  const status = entry.status === 'verified' ? '已确认' : '待确认'
  return `[${entry.scope}/${entry.kind}/${status}] ${entry.text}`
}

/** 随机子会话名：`proj-` + 6 位 hex。 */
export function randomName() {
  return 'proj-' + randomBytes(3).toString('hex')
}

/** 当前 ISO 时间（UTC，秒级稳定够用）。 */
export function nowIso() {
  return new Date().toISOString()
}

/** 错误消息提取（含 code）。 */
export function errorMessage(error) {
  if (error instanceof Error) {
    return error.code ? `${error.code}: ${error.message}` : error.message
  }
  return String(error)
}
