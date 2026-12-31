/**
 * 浮窗「项目」页的活动时间视图（纯函数，无 IO / 无 DOM / 可注入 now）。
 *
 * 数据源：projects.json 每个项目的 activity.last_activity_at（docs/40），
 * 不触发扫描、不读取会话；status 继续展示项目册已有状态。
 * 排序：最近活动倒序；无活动/坏数据排最后；同时间与无活动组保持输入相对次序。
 * 活跃度：≤5 分钟 active（绿）、≤1 小时 recent（蓝）、>1 小时 idle（灰）、
 * 无可用活动记录 none（浅灰描边）；总是同时给文字 label + 说明 hint，不只靠颜色。
 */

export const STAFF_ACTIVITY_ACTIVE_MAX_MS = 5 * 60 * 1000
export const STAFF_ACTIVITY_RECENT_MAX_MS = 60 * 60 * 1000
export const STAFF_ACTIVITY_DAY_MS = 24 * 60 * 60 * 1000
/** staff 快照超过该年龄就触发一次补拉（宿主 staff 缓存 stale-while-revalidate 会先回旧快照）。 */
export const STAFF_SNAPSHOT_STALE_MS = 5 * 1000

const LEVELS = ['active', 'recent', 'idle', 'none']

const TEXT = {
  zh: {
    sortHint: '按最近活动排序，最新在上',
    legendTitle: '活跃度图例',
    path: '路径',
    status: '状态',
    lastActivity: '最近活动',
    activity: '活跃度',
    justNow: '刚刚',
    noActivity: '暂无活动',
    minuteAgo: (n) => `${n} 分钟前`,
    hourAgo: (n) => `${n} 小时前`,
    levels: {
      active: { label: '正在活跃', hint: '最近 5 分钟内有活动', range: '≤5 分钟' },
      recent: { label: '近期活跃', hint: '最近 1 小时内有活动', range: '≤1 小时' },
      idle: { label: '较早', hint: '超过 1 小时前有活动', range: '>1 小时' },
      none: { label: '暂无活动', hint: '还没有可用的活动记录', range: '无记录' },
    },
  },
  en: {
    sortHint: 'Sorted by latest activity',
    legendTitle: 'Activity legend',
    path: 'Path',
    status: 'Status',
    lastActivity: 'Last activity',
    activity: 'Activity',
    justNow: 'just now',
    noActivity: 'No activity yet',
    minuteAgo: (n) => `${n}m ago`,
    hourAgo: (n) => `${n}h ago`,
    levels: {
      active: { label: 'Active now', hint: 'Activity within the last 5 minutes', range: '≤5 min' },
      recent: { label: 'Recently active', hint: 'Activity within the last hour', range: '≤1 hour' },
      idle: { label: 'Earlier', hint: 'Last activity more than an hour ago', range: '>1 hour' },
      none: { label: 'No activity', hint: 'No usable activity record yet', range: 'No record' },
    },
  },
}

export function staffActivityUiText(lang = 'zh') {
  return lang === 'en' ? TEXT.en : TEXT.zh
}

/** 判断 host 返回的 staff 快照是否已旧到需要补拉；generatedAt 缺失/非法时不补拉。 */
export function staffSnapshotNeedsRefresh(state, now = Date.now()) {
  const generatedAt = Number(state?.generatedAt)
  if (!Number.isFinite(generatedAt) || generatedAt <= 0) return false
  const base = typeof now === 'number' && Number.isFinite(now) ? now : Date.now()
  return base - generatedAt > STAFF_SNAPSHOT_STALE_MS
}

export function parseStaffActivityTimestamp(value) {
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? value : null
  if (typeof value !== 'string' || value.trim() === '') return null
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null
}

/** 从 staff snapshot 项目项取最新活动时间（毫秒）；缺失/坏值返回 null。 */
export function staffProjectLastActivityAt(project) {
  if (project === null || typeof project !== 'object' || Array.isArray(project)) return null
  const activity = project.activity
  if (activity === null || typeof activity !== 'object' || Array.isArray(activity)) return null
  return parseStaffActivityTimestamp(activity.last_activity_at)
}

/** 供 host staff snapshot 转发：只保留安全的两个时间字段，不把整块 activity/路径塞进浮窗。 */
export function normalizeStaffProjectActivity(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null
  const last = parseStaffActivityTimestamp(value.last_activity_at)
  const scanned = parseStaffActivityTimestamp(value.scanned_at)
  if (last === null && scanned === null) return null
  return {
    last_activity_at: last === null ? null : new Date(last).toISOString(),
    scanned_at: scanned === null ? null : new Date(scanned).toISOString(),
  }
}

function pad2(value) {
  return String(value).padStart(2, '0')
}

/** 本地日期时间 YYYY-MM-DD HH:mm（withSeconds=true 时加 :ss），用于 >1 天显示与 tooltip。 */
export function formatStaffActivityDateTime(value, withSeconds = false) {
  const timestamp = parseStaffActivityTimestamp(value)
  if (timestamp === null) return ''
  const date = new Date(timestamp)
  const head = `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`
  const time = `${pad2(date.getHours())}:${pad2(date.getMinutes())}${withSeconds ? `:${pad2(date.getSeconds())}` : ''}`
  return `${head} ${time}`
}

/**
 * 相对时间：刚刚 / N 分钟前 / N 小时前；超过 24 小时显示本地日期时间；
 * 无有效活动时间返回「暂无活动 / No activity yet」。
 */
export function formatStaffProjectActivityTime(value, now = Date.now(), lang = 'zh') {
  const text = staffActivityUiText(lang)
  const timestamp = parseStaffActivityTimestamp(value)
  if (timestamp === null) return text.noActivity
  const base = typeof now === 'number' && Number.isFinite(now) ? now : Date.now()
  const delta = Math.max(0, base - timestamp)
  if (delta < 60 * 1000) return text.justNow
  if (delta < 60 * 60 * 1000) return text.minuteAgo(Math.floor(delta / (60 * 1000)))
  if (delta < STAFF_ACTIVITY_DAY_MS) return text.hourAgo(Math.floor(delta / (60 * 60 * 1000)))
  return formatStaffActivityDateTime(timestamp, false)
}

/** 活动分级（纯时间判定）：active / recent / idle / none。 */
export function classifyStaffActivity(timestamp, now = Date.now()) {
  const ts = parseStaffActivityTimestamp(timestamp)
  if (ts === null) return 'none'
  const base = typeof now === 'number' && Number.isFinite(now) ? now : Date.now()
  const delta = Math.max(0, base - ts)
  if (delta <= STAFF_ACTIVITY_ACTIVE_MAX_MS) return 'active'
  if (delta <= STAFF_ACTIVITY_RECENT_MAX_MS) return 'recent'
  return 'idle'
}

/**
 * 一个项目项的完整视图：level / label / hint / relative / absolute / timestamp。
 * 缺 activity、activity 非对象、last_activity_at 为空或非法 → level=none，不抛错。
 */
export function staffProjectActivity(project, now = Date.now(), lang = 'zh') {
  const text = staffActivityUiText(lang)
  const timestamp = staffProjectLastActivityAt(project)
  const level = classifyStaffActivity(timestamp, now)
  const info = text.levels[level]
  return {
    level,
    label: info.label,
    hint: info.hint,
    range: info.range,
    relative: formatStaffProjectActivityTime(timestamp, now, lang),
    absolute: timestamp === null ? '' : formatStaffActivityDateTime(timestamp, true),
    timestamp,
  }
}

/** 返回新数组，不修改输入；最近活动倒序，无活动排最后，稳定次序兜底。 */
export function sortStaffProjectsByActivity(projects) {
  if (!Array.isArray(projects)) return []
  return projects
    .map((project, index) => ({ project, index, timestamp: staffProjectLastActivityAt(project) }))
    .sort((left, right) => {
      if (left.timestamp !== null && right.timestamp !== null) {
        if (left.timestamp !== right.timestamp) return right.timestamp - left.timestamp
      } else if (left.timestamp !== null) {
        return -1
      } else if (right.timestamp !== null) {
        return 1
      }
      return left.index - right.index
    })
    .map((item) => item.project)
}

/** 图例项：每级含 level / label / hint / range；颜色由 CSS [data-activity] 决定。 */
export function staffActivityLegend(lang = 'zh') {
  const text = staffActivityUiText(lang)
  return LEVELS.map((level) => ({
    level,
    label: text.levels[level].label,
    hint: text.levels[level].hint,
    range: text.levels[level].range,
  }))
}
