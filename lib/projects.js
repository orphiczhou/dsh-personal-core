/**
 * ProjectStore：多工作区项目册（$DSH_HOME/personal-core/projects.json）。
 * 纯文件逻辑，可单测（构造参数注入目录）。原子写 + 损坏备份（lib/paths.js）。
 */
import fs from 'node:fs'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { projectsFile, atomicWriteJson, readJson, canonical } from './paths.js'
import { nowIso } from './format.js'
import { workspacePathOf } from './workspace-path.js'

const STATUSES = ['active', 'paused', 'done', 'blocked']
const ROOT_SESSION_STATUSES = ['active', 'handed_off', 'closed']
/** 项目「短期目标/当前焦点」最大长度（Unicode 码点；超出由 update 拒绝）。 */
export const SHORT_GOAL_MAX_CHARS = 200

function nonEmptyString(value) {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null
}

/** short_goal 归一化：去首尾空白；空串表示清除；非字符串/超长拒绝。 */
function normalizeShortGoal(value) {
  if (typeof value !== 'string') throw new Error('short_goal 必须是字符串（传空串可清除）')
  const text = value.trim()
  if (Array.from(text).length > SHORT_GOAL_MAX_CHARS) {
    throw new Error(`short_goal 过长（最多 ${SHORT_GOAL_MAX_CHARS} 字，收到 ${Array.from(text).length} 字）`)
  }
  return text
}

/**
 * 归一化根会话历史（读侧兼容旧数据/坏数据，不因字段缺失抛错）。
 * 旧 projects.json 没有 root_sessions 时得到空数组与 null 当前根会话。
 */
function normalizeRootSessions(rawProject) {
  let source = rawProject?.root_sessions
  // 兼容曾经手工/试验写入的单个 root_session_id 字段。
  if (!Array.isArray(source)) {
    const legacyId = nonEmptyString(rawProject?.root_session_id)
    source = legacyId
      ? [{
          id: legacyId,
          title: typeof rawProject?.root_session_title === 'string' ? rawProject.root_session_title : '',
          status: 'active',
          attached_at: typeof rawProject?.root_session_attached_at === 'string' ? rawProject.root_session_attached_at : null,
        }]
      : []
  }
  const roots = []
  const seen = new Set()
  for (const item of source) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const id = nonEmptyString(item.id)
    if (!id || seen.has(id)) continue
    seen.add(id)
    const entry = {
      id,
      title: typeof item.title === 'string' ? item.title : '',
      status: ROOT_SESSION_STATUSES.includes(item.status) ? item.status : 'active',
      attached_at: typeof item.attached_at === 'string' && item.attached_at !== '' ? item.attached_at : null,
    }
    const handedOffTo = nonEmptyString(item.handed_off_to)
    if (handedOffTo) entry.handed_off_to = handedOffTo
    if (typeof item.note === 'string' && item.note !== '') entry.note = item.note
    roots.push(entry)
  }
  let activeId = nonEmptyString(rawProject?.active_root_session_id)
  if (activeId && !seen.has(activeId)) activeId = null
  if (!activeId) {
    const actives = roots.filter((item) => item.status === 'active')
    if (actives.length > 0) activeId = actives[actives.length - 1].id
  }
  return { root_sessions: roots, active_root_session_id: activeId }
}

/**
 * 归一化子会话数组；旧 last_session_id 单槽在 sessions 缺失/不包含时补成一条，
 * 读侧不要求旧文件已有 sessions[]。
 */
function normalizeChildSessions(rawProject) {
  const sessions = []
  const seen = new Set()
  const push = (item) => {
    const id = nonEmptyString(item?.id)
    if (!id || seen.has(id)) return
    seen.add(id)
    const entry = {
      id,
      name: nonEmptyString(item?.name),
      created_at: nonEmptyString(item?.created_at),
      last_run_at: nonEmptyString(item?.last_run_at),
    }
    // 可选状态供读侧统计活跃数；P0 写入方不主动设置，缺省按活跃计。
    if (typeof item?.status === 'string' && item.status.trim() !== '') entry.status = item.status.trim()
    sessions.push(entry)
  }
  if (Array.isArray(rawProject?.sessions)) {
    for (const item of rawProject.sessions) push(item)
  }
  const legacyId = nonEmptyString(rawProject?.last_session_id)
  if (legacyId && !seen.has(legacyId)) {
    push({
      id: legacyId,
      name: rawProject?.last_child_name,
      created_at: rawProject?.last_run_at,
      last_run_at: rawProject?.last_run_at,
    })
  }
  const last = sessions.length > 0 ? sessions[sessions.length - 1] : undefined
  return {
    sessions,
    last_session_id: legacyId ?? last?.id ?? null,
    last_child_name: nonEmptyString(rawProject?.last_child_name) ?? last?.name ?? null,
    last_run_at: nonEmptyString(rawProject?.last_run_at) ?? last?.last_run_at ?? null,
  }
}

/** 动态缓存只接受普通对象/null；深拷贝隔离调用方，避免外部改动未保存的 store。 */
function cloneActivity(activity) {
  if (!activity || typeof activity !== 'object' || Array.isArray(activity)) return null
  try {
    return JSON.parse(JSON.stringify(activity))
  } catch {
    return null
  }
}

function cloneProject(project) {
  if (!project) return project
  const copy = { ...project, activity: cloneActivity(project.activity) }
  if (Array.isArray(project.root_sessions)) copy.root_sessions = project.root_sessions.map((item) => ({ ...item }))
  if (Array.isArray(project.sessions)) copy.sessions = project.sessions.map((item) => ({ ...item }))
  return copy
}

export class ProjectStore {
  /**
   * @param {string} homeDir 持久根（测试注入临时目录）。
   * @param {object} [ctx] cordis Context（仅用于 logger 提示损坏；可缺省）。
   */
  constructor(homeDir, ctx) {
    this.homeDir = homeDir
    this.ctx = ctx
    this.corruptNotified = false
    this.load()
  }

  load() {
    const fallback = { version: 1, active_project_id: null, projects: [] }
    const { value, corrupt } = readJson(projectsFile(this.homeDir), fallback)
    let data = value
    if (corrupt) {
      this.corruptNotified = true
      this.ctx?.logger?.warn?.('[personal-core] projects.json 损坏，已备份为 .corrupt-<ts>，重建空项目册（原文件未删除）')
    }
    if (!data || typeof data !== 'object' || !Array.isArray(data.projects)) {
      data = fallback
    }
    this.data = {
      version: 1,
      active_project_id: typeof data.active_project_id === 'string' ? data.active_project_id : null,
      // 旧版 projects.json 没有 activity/root_sessions/sessions：读侧补默认值，不要求先迁移文件。
      projects: data.projects
        .filter((p) => p && typeof p === 'object' && typeof p.path === 'string' && p.path !== '')
        .map((p) => {
          const roots = normalizeRootSessions(p)
          const children = normalizeChildSessions(p)
          return {
            ...p,
            root_sessions: roots.root_sessions,
            active_root_session_id: roots.active_root_session_id,
            sessions: children.sessions,
            last_session_id: children.last_session_id,
            last_child_name: children.last_child_name,
            last_run_at: children.last_run_at,
            activity: cloneActivity(p.activity),
            // P7.23：旧册缺 short_goal 字段时读侧补空/null（不主动写回）。
            short_goal: typeof p.short_goal === 'string' ? p.short_goal.trim() : '',
            short_goal_updated_at: typeof p.short_goal_updated_at === 'string' && p.short_goal_updated_at.trim() !== ''
              ? p.short_goal_updated_at.trim()
              : null,
            // P7.31：旧册缺字段级 goal/next 时间时读侧补 null（显示层回退项目级 updated_at，不主动写回）。
            goal_updated_at: typeof p.goal_updated_at === 'string' && p.goal_updated_at.trim() !== '' ? p.goal_updated_at.trim() : null,
            next_updated_at: typeof p.next_updated_at === 'string' && p.next_updated_at.trim() !== '' ? p.next_updated_at.trim() : null,
          }
        }),
    }
  }

  save() {
    atomicWriteJson(projectsFile(this.homeDir), this.data)
  }

  list() {
    return this.data.projects.map(cloneProject)
  }

  /** id 精确匹配，或 path 规范化比较；找不到 undefined。 */
  get(idOrPath) {
    if (typeof idOrPath !== 'string' || idOrPath === '') return undefined
    const byId = this.data.projects.find((p) => p.id === idOrPath)
    if (byId) return cloneProject(byId)
    const byPath = this.data.projects.find((p) => canonical(p.path) === canonical(idOrPath))
    return byPath ? cloneProject(byPath) : undefined
  }

  active() {
    if (!this.data.active_project_id) return undefined
    return this.get(this.data.active_project_id)
  }

  /**
   * 登记项目：path 必须绝对；已存在（规范化同路径）返回已有；
   * 册为空时自动设为激活项目。返回 { project, created }。
   */
  add({ path: p, title, goal, next, status }) {
    if (typeof p !== 'string' || p === '') throw new Error('项目路径不能为空')
    if (!path.isAbsolute(p)) throw new Error(`项目路径必须是绝对路径（收到：${p}）`)
    const existing = this.get(p)
    if (existing) return { project: existing, created: false }
    const id = 'p_' + randomBytes(4).toString('hex')
    const stamp = nowIso()
    const project = {
      id,
      path: path.resolve(p),
      title: (typeof title === 'string' && title !== '') ? title : path.basename(path.resolve(p)),
      goal: typeof goal === 'string' ? goal : '',
      next: typeof next === 'string' ? next : '',
      // P7.31：goal/next 各自的更新时间（显示层据此标「可能过期」）；字段为空时为 null。
      goal_updated_at: typeof goal === 'string' && goal.trim() !== '' ? stamp : null,
      next_updated_at: typeof next === 'string' && next.trim() !== '' ? stamp : null,
      status: STATUSES.includes(status) ? status : 'active',
      root_sessions: [],
      active_root_session_id: null,
      sessions: [],
      last_session_id: null,
      last_child_name: null,
      last_run_at: null,
      short_goal: '',
      short_goal_updated_at: null,
      created_at: stamp,
      updated_at: stamp,
      /** 后台统计缓存（见 lib/activity.js）；尚未统计时为 null。 */
      activity: null,
    }
    this.data.projects.push(project)
    if (!this.data.active_project_id) this.data.active_project_id = id
    this.save()
    return { project: cloneProject(project), created: true }
  }

  /**
   * 更新 title/goal/next/status（闭集校验）+ 内部字段（last_*，工具层专用，白名单内）。
   * 至少一个可更新字段。返回更新后副本。
   */
  update(idOrPath, patch) {
    const idx = this.data.projects.findIndex((p) => p.id === idOrPath || canonical(p.path) === canonical(idOrPath))
    if (idx === -1) throw new Error(`项目不存在：${idOrPath}（先用 assistant_project add / list 核对）`)
    const allowed = ['title', 'goal', 'next', 'status', 'last_session_id', 'last_child_name', 'last_run_at', 'short_goal']
    const keys = Object.keys(patch || {}).filter((k) => allowed.includes(k))
    if (keys.length === 0) throw new Error('至少提供一个要更新的字段（title/goal/next/status/short_goal）')
    if (patch.status !== undefined && !STATUSES.includes(patch.status)) {
      throw new Error(`status 非法：${patch.status}（允许 ${STATUSES.join('|')}）`)
    }
    const stamp = nowIso()
    for (const k of keys) {
      if (k === 'short_goal') {
        const text = normalizeShortGoal(patch[k])
        this.data.projects[idx].short_goal = text
        this.data.projects[idx].short_goal_updated_at = text === '' ? null : stamp
        continue
      }
      if (k === 'goal' || k === 'next') {
        const text = typeof patch[k] === 'string' ? patch[k].trim() : ''
        this.data.projects[idx][k] = patch[k]
        // P7.31：字段级时间戳只在 goal/next 本身被改写时刷新；清空则为 null。
        this.data.projects[idx][`${k}_updated_at`] = text === '' ? null : stamp
        continue
      }
      this.data.projects[idx][k] = patch[k]
    }
    this.data.projects[idx].updated_at = stamp
    this.save()
    return cloneProject(this.data.projects[idx])
  }

  /**
   * P0-1 根会话绑定/换绑：同一项目追加根会话历史，不覆盖旧记录。
   * - 首次绑定：新增 active 根会话；无 active_root_session_id 时直接成为当前。
   * - 换绑：旧当前根会话标记 handed_off 并写 handed_off_to=newId；新根会话追加为 active。
   * - handoff_from 可选；若传必须等于当前 active 根会话（没有当前根会话时传了则拒绝）。
   * - 重复传当前 active id 为幂等更新（可改 title/note），不新增记录；已 handed_off/closed 的旧 id 拒绝重绑。
   */
  bindRootSession(idOrPath, input = {}) {
    const idx = this.data.projects.findIndex((p) => p.id === idOrPath || canonical(p.path) === canonical(idOrPath))
    if (idx === -1) throw new Error(`项目不存在：${idOrPath}（先用 assistant_project add / list 核对）`)
    const project = this.data.projects[idx]
    const rootId = nonEmptyString(input.root_session_id)
    if (!rootId) throw new Error('root_session_id 不能为空（请传要绑定/换绑的根会话 id）')
    const handoffFrom = nonEmptyString(input.handoff_from)
    const titleProvided = typeof input.root_session_title === 'string'
    const title = titleProvided ? input.root_session_title.trim() : undefined
    const noteProvided = typeof input.root_session_note === 'string'
    const note = noteProvided ? input.root_session_note.trim() : undefined
    const roots = Array.isArray(project.root_sessions) ? project.root_sessions : []
    const activeId = nonEmptyString(project.active_root_session_id)
    const existing = roots.find((item) => item.id === rootId)
    if (existing) {
      if (existing.id !== activeId) {
        throw new Error(`根会话 ${rootId} 已登记为 ${existing.status}，不能重复绑定或覆盖历史；换新会话请传新的 root_session_id`)
      }
      if (handoffFrom !== null && handoffFrom !== existing.id) {
        throw new Error(`handoff_from 必须是当前根会话 ${existing.id}（收到：${handoffFrom}）`)
      }
      if (!titleProvided && !noteProvided) return cloneProject(project)
      if (titleProvided && title !== '') existing.title = title
      if (noteProvided) {
        if (note === '') delete existing.note
        else existing.note = note
      }
      project.root_sessions = roots
      project.updated_at = nowIso()
      this.save()
      return cloneProject(project)
    }
    if (handoffFrom !== null) {
      if (activeId === null) throw new Error('当前没有可接棒的活跃根会话；handoff_from 只能指定 active_root_session_id')
      if (handoffFrom !== activeId) throw new Error(`handoff_from 必须是当前根会话 ${activeId}（收到：${handoffFrom}）`)
    }
    let outgoing
    if (activeId !== null) {
      outgoing = roots.find((item) => item.id === activeId)
      if (outgoing) {
        outgoing.status = 'handed_off'
        outgoing.handed_off_to = rootId
      }
    }
    const entry = {
      id: rootId,
      title: title ?? '',
      status: 'active',
      attached_at: nowIso(),
    }
    if (noteProvided && note !== '') entry.note = note
    roots.push(entry)
    project.root_sessions = roots
    project.active_root_session_id = rootId
    project.updated_at = nowIso()
    this.save()
    return cloneProject(project)
  }

  /**
   * P0-2 记录 assistant_run 派发的子会话：按 id 追加（重复 id 不重复登记），
   * 同时维护旧 last_session_id/last_child_name/last_run_at 标量镜像供旧读者使用。
   */
  recordRunSession(idOrPath, input = {}) {
    const idx = this.data.projects.findIndex((p) => p.id === idOrPath || canonical(p.path) === canonical(idOrPath))
    if (idx === -1) throw new Error(`项目不存在：${idOrPath}（先用 assistant_project add / list 核对）`)
    const project = this.data.projects[idx]
    const sessionId = nonEmptyString(input.id)
    if (!sessionId) throw new Error('子会话 id 不能为空')
    const now = nowIso()
    const sessions = Array.isArray(project.sessions) ? project.sessions : []
    const existingIndex = sessions.findIndex((item) => item.id === sessionId)
    let entry
    if (existingIndex >= 0) {
      const [existing] = sessions.splice(existingIndex, 1)
      entry = {
        ...existing,
        name: nonEmptyString(input.name) ?? existing.name ?? null,
        last_run_at: nonEmptyString(input.lastRunAt) ?? now,
      }
    } else {
      entry = {
        id: sessionId,
        name: nonEmptyString(input.name),
        created_at: nonEmptyString(input.createdAt) ?? now,
        last_run_at: nonEmptyString(input.lastRunAt) ?? now,
      }
    }
    sessions.push(entry)
    project.sessions = sessions
    project.last_session_id = entry.id
    project.last_child_name = entry.name ?? null
    project.last_run_at = entry.last_run_at ?? now
    project.updated_at = now
    this.save()
    return cloneProject(project)
  }

  /** P0-2 continue 后更新指定子会话的 last_run_at，不改变 sessions 顺序/不覆盖其它会话。 */
  touchSession(idOrPath, sessionId, at = nowIso()) {
    const idx = this.data.projects.findIndex((p) => p.id === idOrPath || canonical(p.path) === canonical(idOrPath))
    if (idx === -1) throw new Error(`项目不存在：${idOrPath}`)
    const project = this.data.projects[idx]
    const id = nonEmptyString(sessionId)
    const sessions = Array.isArray(project.sessions) ? project.sessions : []
    const entry = id ? sessions.find((item) => item.id === id) : undefined
    if (!entry) throw new Error(`项目「${project.title}」没有记录子会话：${String(sessionId)}`)
    entry.last_run_at = at
    project.sessions = sessions
    project.last_run_at = at
    project.updated_at = at
    this.save()
    return cloneProject(project)
  }

  /**
   * 写入后台统计缓存（单项目）。只改 activity，不改 title/goal/next/updated_at；
   * 项目已被移除时返回 undefined（异步扫描完成后的并发安全兜底）。
   */
  setActivity(idOrPath, activity) {
    const idx = this.data.projects.findIndex((p) => p.id === idOrPath || canonical(p.path) === canonical(idOrPath))
    if (idx === -1) return undefined
    const previous = this.data.projects[idx].activity
    this.data.projects[idx].activity = cloneActivity(activity)
    try {
      this.save()
    } catch (error) {
      // 写盘失败回滚内存，避免“读得到新值但文件仍是旧值”的假象。
      this.data.projects[idx].activity = previous
      throw error
    }
    return cloneProject(this.data.projects[idx])
  }

  /**
   * 批量写入动态缓存（一次原子保存整册）。只合并到仍在册的项目；返回实际更新的项目 id。
   * 供调用方在已取得多个项目结果后合并保存（当前后台逐项目 setActivity 写回，保留单项目
   * 失败隔离）；与 setActivity 一样复用活 store，不用旧快照覆盖期间的人工更新。
   */
  setActivities(entries) {
    const pending = []
    for (const entry of Array.isArray(entries) ? entries : []) {
      if (!entry || typeof entry.id !== 'string') continue
      const idx = this.data.projects.findIndex((p) => p.id === entry.id)
      if (idx === -1) continue
      pending.push({ idx, previous: this.data.projects[idx].activity, next: cloneActivity(entry.activity) })
    }
    if (pending.length === 0) return []
    for (const item of pending) this.data.projects[item.idx].activity = item.next
    try {
      this.save()
    } catch (error) {
      for (const item of pending) this.data.projects[item.idx].activity = item.previous
      throw error
    }
    return pending.map((item) => this.data.projects[item.idx].id)
  }

  /** 从册中删（不删目录/工作区/会话）；删的是激活项目则清空 active。返回被删项或 undefined。 */
  remove(idOrPath) {
    const idx = this.data.projects.findIndex((p) => p.id === idOrPath || canonical(p.path) === canonical(idOrPath))
    if (idx === -1) return undefined
    const [removed] = this.data.projects.splice(idx, 1)
    if (this.data.active_project_id === removed.id) this.data.active_project_id = null
    this.save()
    return cloneProject(removed)
  }

  /** 设激活项目（必须已存在）。返回激活项目。 */
  setActive(idOrPath) {
    const project = this.get(idOrPath)
    if (!project) throw new Error(`项目不存在：${idOrPath}（先用 assistant_project list 核对 id 或路径）`)
    this.data.active_project_id = project.id
    this.save()
    return cloneProject(project)
  }

  /**
   * 与 DSH 工作区合并（只读，不写盘）：返回
   * `[{ project?, workspace, registered, missing }]`。
   * registered=true 表示该工作区已在本项目册中（project 字段带册内记录）。
   */
  mergeWorkspaces(workspaces, registry = undefined) {
    const rows = []
    const seen = new Set()
    const wsList = Array.isArray(workspaces) ? workspaces : []
    for (const ws of wsList) {
      if (!ws || typeof ws !== 'object') continue
      const wsPath = workspacePathOf(registry, ws)
      if (wsPath === '') continue
      const project = this.data.projects.find((p) => canonical(p.path) === canonical(wsPath))
      rows.push({ project: project ? cloneProject(project) : undefined, workspace: ws, registered: !!project, missing: false })
      seen.add(canonical(wsPath))
    }
    for (const project of this.data.projects) {
      if (!seen.has(canonical(project.path))) {
        rows.push({ project: cloneProject(project), workspace: undefined, registered: true, missing: true })
      }
    }
    return rows
  }
}
