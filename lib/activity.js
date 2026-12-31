/**
 * 项目动态后台统计（P7.14）。
 *
 * 设计边界：
 * - 只由独立定时器（startActivityLoop）或显式手动刷新（refreshProjectActivities）触发；
 *   assistant_project list / assistant_brief 只读 ProjectStore 中的缓存，不调用本模块的扫描。
 * - 扫描只读项目文件/git/会话元数据，唯一写入是 ProjectStore.setActivity → projects.json。
 * - 单个项目/单个数据源失败只降级为 null（或跳过该项目），定时器 tick 永不把异常抛给宿主。
 * - 异步 fs + 异步 git 子进程，定时器回调不阻塞工具调用；扫描串行执行，避免重叠。
 */
import fs from 'node:fs'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { canonical } from './paths.js'
import { errorMessage, nowIso } from './format.js'
import { readConfigValue } from './config-value.js'

const execFileAsync = promisify(execFile)

/** 配置缺省：每小时刷新一次；0=关闭自动刷新（不影响手动 refresh_activity）。 */
export const DEFAULT_ACTIVITY_REFRESH_SEC = 3600
/** 活跃/近期有活动项目的刷新间隔缺省：5 分钟；0=关闭活跃加速。 */
export const DEFAULT_ACTIVITY_REFRESH_ACTIVE_SEC = 300
/** “最近有活动”的判定窗口：10 分钟（运行中会话不受此窗口限制）。 */
export const ACTIVITY_RECENT_WINDOW_SEC = 10 * 60
export const MAX_ACTIVITY_REFRESH_SEC = 24 * 60 * 60
/** 单项目最多遍历的文件数；达到上限后停止并标记 files_truncated。 */
export const MAX_ACTIVITY_FILE_ENTRIES = 20000
/** 目录递归深度上限（项目根为 0）；超过后标记 files_truncated。 */
export const MAX_ACTIVITY_DIR_DEPTH = 20
/** 常见依赖/缓存/虚拟环境目录：不是项目活动的主要来源，跳过以免拖慢后台统计。 */
export const ACTIVITY_IGNORED_DIRS = Object.freeze(new Set([
  '.git',
  'node_modules',
  '.next',
  '.nuxt',
  '.cache',
  '.venv',
  'venv',
  '__pycache__',
  'coverage',
]))

const GIT_TIMEOUT_MS = 5000
const SESSION_LIST_TIMEOUT_MS = 6000
const GIT_MAX_BUFFER = 2 * 1024 * 1024

function warn(ctx, message) {
  try { ctx?.logger?.warn?.(`[personal-core] ${message}`) } catch { /* 日志失败不影响统计 */ }
}

function debug(ctx, message) {
  try { ctx?.logger?.debug?.(`[personal-core] ${message}`) } catch { /* 日志失败不影响统计 */ }
}

/** 读 Config 双面值并归一化秒数：非法/负数回落缺省，0 保留为关闭，正数钳制到上限。 */
export function activityRefreshSecOf(config) {
  const raw = readConfigValue(config?.activity_refresh_sec)
  if (raw === undefined || raw === null || raw === '') return DEFAULT_ACTIVITY_REFRESH_SEC
  const n = Number(raw)
  if (!Number.isFinite(n)) return DEFAULT_ACTIVITY_REFRESH_SEC
  if (n === 0) return 0
  if (n < 0) return DEFAULT_ACTIVITY_REFRESH_SEC
  return Math.min(MAX_ACTIVITY_REFRESH_SEC, Math.max(1, Math.floor(n)))
}

/** 读活跃刷新间隔：缺省 300；0=关闭活跃加速；负数/非法回落缺省；正数钳制到上限。 */
export function activityRefreshActiveSecOf(config) {
  const raw = readConfigValue(config?.activity_refresh_active_sec)
  if (raw === undefined || raw === null || raw === '') return DEFAULT_ACTIVITY_REFRESH_ACTIVE_SEC
  const n = Number(raw)
  if (!Number.isFinite(n)) return DEFAULT_ACTIVITY_REFRESH_ACTIVE_SEC
  if (n === 0) return 0
  if (n < 0) return DEFAULT_ACTIVITY_REFRESH_ACTIVE_SEC
  return Math.min(MAX_ACTIVITY_REFRESH_SEC, Math.max(1, Math.floor(n)))
}

/** 把毫秒/秒时间戳、Date、ISO 字符串统一成 ISO；不可解析返回 null。 */
export function toIsoTime(value) {
  if (value === null || value === undefined || value === '') return null
  let ms
  if (value instanceof Date) {
    ms = value.getTime()
  } else if (typeof value === 'number') {
    ms = value
  } else if (typeof value === 'string') {
    const text = value.trim()
    if (text === '') return null
    if (/^\d+(?:\.\d+)?$/.test(text)) {
      ms = Number(text)
    } else {
      ms = Date.parse(text)
    }
  } else {
    return null
  }
  if (!Number.isFinite(ms)) return null
  // 兼容秒级 epoch（如 1766800000）与毫秒级 epoch（如 1766800000000）。
  if (Math.abs(ms) < 1e11) ms *= 1000
  const date = new Date(ms)
  return Number.isFinite(date.getTime()) ? date.toISOString() : null
}

function timeMs(iso) {
  if (typeof iso !== 'string' || iso === '') return null
  const ms = Date.parse(iso)
  return Number.isFinite(ms) ? ms : null
}

function cleanString(value) {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : ''
}

function isInside(root, candidate) {
  if (typeof root !== 'string' || root === '' || typeof candidate !== 'string' || candidate === '') return false
  const rootCanonical = canonical(root)
  const candidateCanonical = canonical(candidate)
  if (rootCanonical === '' || candidateCanonical === '') return false
  const relative = path.relative(rootCanonical, candidateCanonical)
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
}

function withTimeout(promise, ms, label) {
  let timer
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} 超时（${ms}ms）`)), ms)
    timer.unref?.()
  })
  return Promise.race([Promise.resolve(promise), timeout]).finally(() => {
    try { clearTimeout(timer) } catch { /* ignore */ }
  })
}

function serviceOf(ctx, name) {
  try {
    const viaGet = typeof ctx?.get === 'function' ? ctx.get(name) : undefined
    if (viaGet !== undefined) return viaGet
  } catch { /* cordis 未声明 inject 时属性访问可能抛，继续兜底 */ }
  try { return ctx?.[name] } catch { return undefined }
}

function titleOfLiveAgent(agent) {
  const header = agent?.session?.header
  if (header && typeof header.title === 'string' && header.title !== '') return header.title
  if (typeof agent?.session?.title === 'string' && agent.session.title !== '') return agent.session.title
  if (typeof agent?.title === 'string' && agent.title !== '') return agent.title
  try {
    const events = agent?.session?.events
    const list = typeof events === 'function' ? events() : events
    if (Array.isArray(list)) {
      for (let i = list.length - 1; i >= 0; i -= 1) {
        const event = list[i]
        if (event?.type === 'session/title') {
          const title = event?.data?.title ?? event?.data?.value
          if (typeof title === 'string' && title !== '') return title
        }
      }
    }
  } catch { /* 标题只是辅助信息 */ }
  return ''
}

function controllerRow(item) {
  if (!item || typeof item !== 'object') return null
  const id = cleanString(item.sessionId) || cleanString(item.id)
  if (id === '') return null
  return {
    id,
    cwd: cleanString(item.cwd) || cleanString(item.workingDirectory) || cleanString(item.projectPath)
      || cleanString(item.header?.cwd),
    title: cleanString(item.projections?.values?.title) || cleanString(item.title) || cleanString(item.name),
    updated_at: toIsoTime(
      item.updatedAt ?? item.updated_at ?? item.lastActivityAt ?? item.lastMessageAt ?? item.updated ?? null,
    ),
    running: item.running === true || item.status === 'running',
  }
}

function liveAgentRow(agent) {
  const header = agent?.session?.header ?? agent?.header
  const id = cleanString(header?.id) || cleanString(agent?.session?.id) || cleanString(agent?.sessionId) || cleanString(agent?.id)
  if (id === '') return null
  return {
    id,
    cwd: cleanString(header?.cwd) || cleanString(agent?.cwd),
    title: titleOfLiveAgent(agent),
    updated_at: toIsoTime(
      header?.updatedAt ?? header?.updated_at ?? agent?.updatedAt ?? agent?.lastActivityAt
      ?? agent?.session?.updatedAt ?? null,
    ),
    running: agent?.status === 'running' || agent?.running === true,
  }
}

/**
 * 汇总会话元数据：sessionController.list（持久/跨工作区可见行）+ 活会话表补全。
 * 任一服务缺席/报错/超时都只降级，绝不影响文件与 git 的统计。
 */
async function collectSessionRows(ctx) {
  const rows = new Map()
  const add = (row) => {
    if (!row) return
    const existing = rows.get(row.id)
    if (!existing) {
      rows.set(row.id, row)
      return
    }
    if (!existing.cwd && row.cwd) existing.cwd = row.cwd
    if (!existing.title && row.title) existing.title = row.title
    if (!existing.updated_at && row.updated_at) existing.updated_at = row.updated_at
    if (row.running === true) existing.running = true
  }

  const svc = serviceOf(ctx, 'sessionController')
  if (typeof svc?.list === 'function') {
    try {
      const signal = typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(SESSION_LIST_TIMEOUT_MS) : undefined
      const listed = await withTimeout(svc.list({}, signal), SESSION_LIST_TIMEOUT_MS + 500, 'sessionController.list')
      const items = Array.isArray(listed) ? listed : listed?.items
      if (Array.isArray(items)) {
        for (const item of items) add(controllerRow(item))
      }
    } catch (error) {
      debug(ctx, `项目动态统计读会话列表跳过：${errorMessage(error)}`)
    }
  }

  try {
    const agents = serviceOf(ctx, 'agents')
    const listed = agents?.list?.()
    const live = Array.isArray(listed) ? listed : []
    for (const agent of live) add(liveAgentRow(agent))
  } catch (error) {
    debug(ctx, `项目动态统计读活会话跳过：${errorMessage(error)}`)
  }

  return [...rows.values()]
}

function recentSessionFor(projectPath, sessions) {
  const matches = []
  for (const session of Array.isArray(sessions) ? sessions : []) {
    if (!session || !isInside(projectPath, session.cwd)) continue
    matches.push(session)
  }
  if (matches.length === 0) return null
  // 有时间戳的排在前面；同为 null 时保持会话表原始顺序（稳定排序）。
  matches.sort((a, b) => {
    const at = timeMs(a.updated_at) ?? -Infinity
    const bt = timeMs(b.updated_at) ?? -Infinity
    if (at === bt) return 0
    return bt - at
  })
  const hit = matches[0]
  return {
    id: hit.id,
    title: hit.title || null,
    updated_at: hit.updated_at ?? null,
  }
}

/**
 * 项目是否“活跃”：有运行中会话（cwd 在项目内），或最近 N 分钟内有会话更新/
 * 缓存 last_activity_at。用于分级刷新（不动文件/git，不写盘）。
 */
export function activityProjectIsActive(
  project,
  sessions,
  nowMs = Date.now(),
  recentWindowMs = ACTIVITY_RECENT_WINDOW_SEC * 1000,
) {
  if (!project || typeof project !== 'object') return false
  const projectPath = typeof project.path === 'string' ? project.path : ''
  if (projectPath === '') return false
  const now = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now()
  const cutoff = now - Math.max(0, Number(recentWindowMs) || 0)
  for (const session of Array.isArray(sessions) ? sessions : []) {
    if (!session || typeof session !== 'object') continue
    if (typeof session.cwd !== 'string' || session.cwd === '') continue
    let inside = false
    try { inside = isInside(projectPath, session.cwd) } catch { inside = false }
    if (!inside) continue
    if (session.running === true) return true
    const sessionAt = timeMs(session.updated_at)
    if (sessionAt !== null && sessionAt >= cutoff) return true
  }
  const cachedAt = timeMs(project?.activity?.last_activity_at)
  return cachedAt !== null && cachedAt >= cutoff
}

/**
 * 按分级间隔选出本次到期的项目。首次（lastRefreshed 无记录）一律到期，
 * 保留启动时的全量预热语义。activeIntervalMs<=0 时退化为统一 baseIntervalMs。
 */
export function selectDueActivityProjects({
  projects,
  sessions,
  nowMs,
  lastRefreshed,
  baseIntervalMs,
  activeIntervalMs,
  recentWindowMs = ACTIVITY_RECENT_WINDOW_SEC * 1000,
}) {
  const due = []
  const activeIds = []
  const baseMs = Number.isFinite(Number(baseIntervalMs)) && Number(baseIntervalMs) > 0 ? Number(baseIntervalMs) : 0
  const requestedActiveMs = Number(activeIntervalMs)
  const activeMs = Number.isFinite(requestedActiveMs) && requestedActiveMs > 0 && baseMs > 0
    ? Math.min(requestedActiveMs, baseMs)
    : baseMs
  const now = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now()
  for (const project of Array.isArray(projects) ? projects : []) {
    if (!project || typeof project !== 'object') continue
    const id = project.id
    const active = activityProjectIsActive(project, sessions, now, recentWindowMs)
    if (active) activeIds.push(id)
    const last = lastRefreshed && typeof lastRefreshed.get === 'function' ? lastRefreshed.get(id) : undefined
    const interval = active ? activeMs : baseMs
    if (!Number.isFinite(last) || now < last || baseMs === 0 || now - last >= interval) due.push(project)
  }
  return { due, activeIds }
}

async function defaultGitRunner(cwd, args) {
  const { stdout } = await execFileAsync('git', ['-C', cwd, ...args], {
    cwd,
    encoding: 'utf8',
    timeout: GIT_TIMEOUT_MS,
    windowsHide: true,
    maxBuffer: GIT_MAX_BUFFER,
    env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
  })
  return String(stdout ?? '')
}

function parseCommit(raw) {
  const line = String(raw ?? '').replace(/\r?\n$/, '')
  if (line === '') return null
  const [sha, date, subject] = line.split('\0')
  if (!cleanString(sha)) return null
  return {
    sha: cleanString(sha),
    date: toIsoTime(cleanString(date)),
    subject: typeof subject === 'string' && subject !== '' ? subject : null,
  }
}

/**
 * 读 git 状态。仅当项目根就是仓库顶层时统计，避免把父级 monorepo 的提交/脏状态算到子项目上。
 * 不是 git 仓、没有提交、git 缺席或超时 → 对应字段为 null。
 */
async function scanGit(projectPath, runGit, ctx) {
  let top = ''
  try {
    top = String(await runGit(projectPath, ['rev-parse', '--show-toplevel']) ?? '').trim()
  } catch (error) {
    // 非 git 仓（exit 128）是最常见情况，只记 debug；其他错误同样降级为 null。
    debug(ctx, `项目动态统计 git 探测跳过（${projectPath}）：${errorMessage(error)}`)
    return { recent_commit: null, dirty: null }
  }
  if (top === '' || canonical(top) !== canonical(projectPath)) {
    return { recent_commit: null, dirty: null }
  }

  const [logResult, statusResult] = await Promise.allSettled([
    runGit(projectPath, ['log', '-1', '--format=%H%x00%cI%x00%s']),
    runGit(projectPath, ['status', '--porcelain', '--untracked-files=normal']),
  ])
  let recentCommit = null
  let dirty = null
  if (logResult.status === 'fulfilled') {
    try { recentCommit = parseCommit(logResult.value) } catch { recentCommit = null }
  } else {
    debug(ctx, `项目动态统计 git log 跳过（${projectPath}）：${errorMessage(logResult.reason)}`)
  }
  if (statusResult.status === 'fulfilled') {
    dirty = String(statusResult.value ?? '').trim() !== ''
  } else {
    debug(ctx, `项目动态统计 git status 跳过（${projectPath}）：${errorMessage(statusResult.reason)}`)
  }
  return { recent_commit: recentCommit, dirty }
}

/**
 * 异步遍历项目文件，取最新 mtime。跳过依赖/缓存目录与符号链接；条目/深度上限触发时
 * 返回 files_truncated=true（不假装完整性）。
 */
async function scanRecentFile(root) {
  let latestMs = -Infinity
  let latestPath = null
  let filesScanned = 0
  let truncated = false
  let visited = 0
  const stack = [{ dir: root, rel: '', depth: 0 }]

  while (stack.length > 0) {
    const current = stack.pop()
    let entries
    try {
      entries = await fs.promises.readdir(current.dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      if (visited >= MAX_ACTIVITY_FILE_ENTRIES) {
        truncated = true
        stack.length = 0
        break
      }
      visited += 1
      const name = String(entry.name)
      const full = path.join(current.dir, name)
      const rel = current.rel === '' ? name : `${current.rel}/${name}`
      if (entry.isSymbolicLink()) continue
      if (entry.isDirectory()) {
        if (ACTIVITY_IGNORED_DIRS.has(name.toLowerCase())) continue
        if (current.depth >= MAX_ACTIVITY_DIR_DEPTH) {
          truncated = true
          continue
        }
        stack.push({ dir: full, rel, depth: current.depth + 1 })
        continue
      }
      if (!entry.isFile()) continue
      filesScanned += 1
      try {
        const stat = await fs.promises.stat(full)
        if (Number.isFinite(stat.mtimeMs) && stat.mtimeMs > latestMs) {
          latestMs = stat.mtimeMs
          latestPath = rel
        }
      } catch { /* 文件在扫描中消失/无权限：跳过 */ }
    }
  }

  return {
    last_file_modified_at: Number.isFinite(latestMs) ? new Date(latestMs).toISOString() : null,
    recent_file: latestPath,
    files_scanned: filesScanned,
    files_truncated: truncated,
  }
}

/**
 * 扫描单个项目（不写盘，纯结果）。供 refreshProjectActivities 串行调用与 selfcheck 直接验证。
 * @param {string} projectPath 项目绝对路径（不要求存在；不存在时动态字段均为 null）
 * @param {object} [ctx] 宿主 Context（仅用 sessionController/agents/logger）
 * @param {{sessions?: Array, now?: number|string|Date|(() => number), runGit?: Function}} [options]
 */
export async function scanProjectActivity(projectPath, ctx, options = {}) {
  const rawNow = typeof options.now === 'function' ? options.now() : options.now
  const nowValue = rawNow === undefined || rawNow === null ? Date.now() : rawNow
  const nowDate = nowValue instanceof Date ? nowValue : new Date(nowValue)
  const scannedAt = Number.isFinite(nowDate.getTime()) ? nowDate.toISOString() : nowIso()

  let sessions = options.sessions
  if (Array.isArray(sessions)) {
    // 允许调用方直接传会话行（sessionId/updatedAt 或已归一化 id/updated_at 两种形态）。
    sessions = sessions.map(controllerRow).filter(Boolean)
  } else {
    try { sessions = await collectSessionRows(ctx) } catch { sessions = [] }
  }
  const recentSession = recentSessionFor(projectPath, sessions)

  const runGit = typeof options.runGit === 'function' ? options.runGit : defaultGitRunner
  let git = { recent_commit: null, dirty: null }
  try { git = await scanGit(projectPath, runGit, ctx) } catch (error) {
    debug(ctx, `项目动态统计 git 跳过（${projectPath}）：${errorMessage(error)}`)
  }

  let file = {
    last_file_modified_at: null,
    recent_file: null,
    files_scanned: 0,
    files_truncated: false,
  }
  try { file = await scanRecentFile(projectPath) } catch (error) {
    debug(ctx, `项目动态统计文件遍历跳过（${projectPath}）：${errorMessage(error)}`)
  }

  const stamps = [
    timeMs(recentSession?.updated_at),
    timeMs(git.recent_commit?.date),
    timeMs(file.last_file_modified_at),
  ].filter((value) => Number.isFinite(value))
  const lastActivity = stamps.length > 0 ? new Date(Math.max(...stamps)).toISOString() : null

  return {
    scanned_at: scannedAt,
    last_activity_at: lastActivity,
    recent_session: recentSession,
    recent_commit: git.recent_commit,
    last_file_modified_at: file.last_file_modified_at,
    recent_file: file.recent_file,
    dirty: git.dirty,
    files_scanned: file.files_scanned,
    files_truncated: file.files_truncated,
  }
}

/**
 * 刷新项目册中的动态缓存。会话表每次刷新只读一次；结果逐项写回同一个 ProjectStore，
 * 因此扫描等待期间发生的人工 update/remove 不会被旧快照覆盖（被删项目自动跳过）。
 * @param {{ctx?: object, config?: object, projects: object, targets?: Array<{id:string,path:string,title?:string}>, now?: Function}} params
 */
export async function refreshProjectActivities({ ctx, projects, targets, now, sessions: preloadedSessions } = {}) {
  const startedMs = Date.now()
  const result = {
    ok: true,
    total: 0,
    succeeded: 0,
    failed: 0,
    skipped: 0,
    items: [],
    errors: [],
    duration_ms: 0,
  }
  let todo = []
  try {
    todo = Array.isArray(targets) && targets.length > 0 ? targets.filter(Boolean) : (projects?.list?.() ?? [])
  } catch (error) {
    result.ok = false
    result.failed = 1
    result.errors.push({ id: null, path: null, error: errorMessage(error) })
    result.duration_ms = Date.now() - startedMs
    return result
  }
  result.total = todo.length
  if (todo.length === 0) {
    result.duration_ms = Date.now() - startedMs
    return result
  }

  let sessions = []
  if (Array.isArray(preloadedSessions)) {
    sessions = preloadedSessions
  } else {
    try { sessions = await collectSessionRows(ctx) } catch { sessions = [] }
  }
  const at = typeof now === 'function' ? now : () => Date.now()
  for (const project of todo) {
    try {
      const activity = await scanProjectActivity(project.path, ctx, { sessions, now: at })
      // setActivity 仅更新仍在册的项目（不碰 title/goal/next/updated_at），并原子保存整册。
      const stored = projects.setActivity(project.id, activity)
      if (!stored) {
        result.skipped += 1
        result.items.push({
          id: project.id,
          title: project.title ?? '',
          path: project.path,
          status: 'skipped',
          activity: null,
        })
        continue
      }
      result.succeeded += 1
      result.items.push({
        id: project.id,
        title: stored.title ?? project.title ?? '',
        path: project.path,
        status: 'updated',
        activity: stored.activity,
      })
    } catch (error) {
      result.failed += 1
      const message = errorMessage(error)
      result.errors.push({ id: project.id, path: project.path, error: message })
      result.items.push({
        id: project.id,
        title: project.title ?? '',
        path: project.path,
        status: 'failed',
        error: message,
        activity: null,
      })
    }
  }
  result.ok = result.failed === 0
  result.duration_ms = Date.now() - startedMs
  return result
}

/** 模块级单例：同一宿主进程只保留一个项目动态定时器（参考 watch loop）。 */
let activeActivityLoop = null

/**
 * 启动项目动态后台定时器。activity_refresh_sec=0 返回 null（关闭自动刷新）。
 * P7.23 分级刷新：timer 按 min(activity_refresh_sec, activity_refresh_active_sec) tick，
 * 每个 tick 只读一次会话元数据，按项目分别判断到期：活跃/近 10 分钟有活动 → active 间隔，
 * 其余 → base 间隔。串行、unref、不阻塞；首次 tick 仍全量预热。
 * @param {{projects: object, autoStart?: boolean, refreshOnStart?: boolean, now?: Function}} options
 */
export function startActivityLoop(ctx, config = {}, options = {}) {
  stopActivityLoop()
  const projects = options.projects
  if (!projects) return null
  const intervalSec = activityRefreshSecOf(config)
  if (intervalSec === 0) {
    debug(ctx, '项目动态后台统计已关闭（activity_refresh_sec=0）')
    return null
  }
  const activeRefreshSec = activityRefreshActiveSecOf(config)
  const baseIntervalMs = intervalSec * 1000
  const activeIntervalMs = activeRefreshSec > 0 ? Math.min(activeRefreshSec, intervalSec) * 1000 : baseIntervalMs
  const tickIntervalMs = Math.min(baseIntervalMs, activeIntervalMs)
  const recentWindowMs = ACTIVITY_RECENT_WINDOW_SEC * 1000
  const lastRefreshed = new Map()
  const now = typeof options.now === 'function' ? options.now : () => Date.now()

  const loop = {
    ctx,
    config,
    projects,
    intervalMs: tickIntervalMs,
    tickIntervalMs,
    baseIntervalMs,
    activeIntervalMs,
    intervalSec,
    activeRefreshSec,
    recentWindowMs,
    lastRefreshed,
    timer: null,
    kickoffTimer: null,
    ticking: false,
    stopped: false,
    startedAt: nowIso(),
    lastTickAt: null,
    lastResult: null,
    async tick(nowOverride) {
      if (loop.stopped) return { ok: true, skipped: true, reason: 'stopped' }
      if (loop.ticking) return { ok: true, skipped: true, reason: 'busy' }
      loop.ticking = true
      try {
        const raw = nowOverride !== undefined ? nowOverride : now()
        const date = raw instanceof Date ? raw : new Date(raw)
        const atMs = Number.isFinite(date.getTime()) ? date.getTime() : Date.now()
        let projectList = []
        try {
          const listed = loop.projects.list?.()
          if (Array.isArray(listed)) projectList = listed
        } catch { projectList = [] }
        // 定时器每 tick 只读一次会话元数据（用于判定活跃/近 10 分钟有活动）；扫描复用同一份。
        let sessions = []
        if (projectList.length > 0) {
          try { sessions = await collectSessionRows(loop.ctx) } catch { sessions = [] }
        }
        const currentIds = new Set(projectList.map((project) => project?.id).filter(Boolean))
        for (const id of [...lastRefreshed.keys()]) {
          if (!currentIds.has(id)) lastRefreshed.delete(id)
        }
        const { due, activeIds } = selectDueActivityProjects({
          projects: projectList,
          sessions,
          nowMs: atMs,
          lastRefreshed,
          baseIntervalMs,
          activeIntervalMs,
          recentWindowMs,
        })
        if (due.length === 0) {
          const deferred = {
            ok: true,
            total: 0,
            succeeded: 0,
            failed: 0,
            skipped: 0,
            items: [],
            errors: [],
            duration_ms: 0,
            deferred: projectList.length,
            due_ids: [],
            active_ids: activeIds,
          }
          loop.lastTickAt = new Date(atMs).toISOString()
          loop.lastResult = deferred
          return deferred
        }
        const result = await refreshProjectActivities({
          ctx: loop.ctx,
          projects: loop.projects,
          targets: due,
          sessions,
          now: () => atMs,
        })
        for (const project of due) {
          if (project?.id !== undefined) lastRefreshed.set(project.id, atMs)
        }
        result.deferred = Math.max(0, projectList.length - due.length)
        result.due_ids = due.map((project) => project.id)
        result.active_ids = activeIds
        loop.lastTickAt = new Date(atMs).toISOString()
        loop.lastResult = result
        if (result.failed > 0) warn(ctx, `项目动态后台统计有 ${result.failed} 个项目失败（其余缓存已更新）`)
        return result
      } catch (error) {
        // 兜底：即使刷新函数未来改动抛错，也不让定时器产生未处理拒绝。
        const message = errorMessage(error)
        const result = {
          ok: false,
          total: 0,
          succeeded: 0,
          failed: 1,
          skipped: 0,
          items: [],
          errors: [{ id: null, path: null, error: message }],
          duration_ms: 0,
        }
        loop.lastTickAt = nowIso()
        loop.lastResult = result
        warn(ctx, `项目动态后台统计异常：${message}`)
        return result
      } finally {
        loop.ticking = false
      }
    },
    stop() {
      if (loop.stopped) return
      loop.stopped = true
      if (loop.timer) {
        try { clearInterval(loop.timer) } catch { /* ignore */ }
        loop.timer = null
      }
      if (loop.kickoffTimer) {
        try { clearTimeout(loop.kickoffTimer) } catch { /* ignore */ }
        loop.kickoffTimer = null
      }
      if (activeActivityLoop === loop) activeActivityLoop = null
    },
  }

  if (options.autoStart !== false) {
    const safelyTick = () => {
      loop.tick().catch((error) => warn(ctx, `项目动态后台统计异常：${errorMessage(error)}`))
    }
    loop.timer = setInterval(safelyTick, tickIntervalMs)
    loop.timer.unref?.()
    if (options.refreshOnStart !== false) {
      // 不直接 await：apply 立即返回，首次扫描在事件循环稍后异步进行。
      loop.kickoffTimer = setTimeout(safelyTick, 0)
      loop.kickoffTimer.unref?.()
    }
  }
  activeActivityLoop = loop
  return loop
}

/** 停止当前项目动态定时器（幂等）。 */
export function stopActivityLoop() {
  const loop = activeActivityLoop
  if (!loop) return false
  try { loop.stop() } catch { /* 尽力停 */ }
  activeActivityLoop = null
  return true
}

/** 供诊断/测试读取当前定时器状态（只读快照）。 */
export function getActivityLoopStatus() {
  if (!activeActivityLoop) return { running: false }
  return {
    running: !activeActivityLoop.stopped,
    interval_ms: activeActivityLoop.intervalMs,
    base_interval_ms: activeActivityLoop.baseIntervalMs,
    active_interval_ms: activeActivityLoop.activeIntervalMs,
    active_refresh_sec: activeActivityLoop.activeRefreshSec,
    recent_window_sec: ACTIVITY_RECENT_WINDOW_SEC,
    started_at: activeActivityLoop.startedAt,
    last_tick_at: activeActivityLoop.lastTickAt,
    last_result: activeActivityLoop.lastResult,
  }
}
