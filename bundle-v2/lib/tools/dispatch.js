/**
 * assistant_dispatch：参谋长按需派一个受控子会话（P4-B）。
 *
 * 与 assistant_run 共用 startChild()，避免两份启动实现漂移。
 *
 * 关键宿主事实（详见 docs/18-p4-dispatch.md，证据行号在文档里）：
 * - startActivation 支持 cwd / agentPreset / agentOptions{provider,model,reasoningEffort}
 *   / outputSchema / maxDepth；**没有 per-call 权限、sandbox、工具集参数**。
 * - 子会话权限上限 = 指挥官会话权限，无法逐次降权；本插件的约束面只有：
 *   ① cwd 白名单（dispatch.allow_cwd_roots / 项目册 / 参谋长工作区）
 *   ② chief preset 自带的工具集与 fs-guard 写路径 guard
 *   ③ 模型白名单（dispatch.allowed_models）
 * - activation.result 绝不 await（否则工具挂到任务结束）；只挂 then 清定时器，
 *   完成通知由宿主自动回父会话。启动失败只 warn，仍返回 ok（与 run.js 同口径）。
 */
import fs from 'node:fs'
import path from 'node:path'
import { randomName, errorMessage } from '../format.js'
import { readConfigValue } from '../config-value.js'
import { isRootAgent } from '../assistant-scope.js'

export const EFFORTS = ['off', 'low', 'high', 'max']
export const MAX_PROMPT_CHARS = 20000
export const MAX_DESCRIPTION_CHARS = 200
export const DEFAULT_MAX_DEPTH = 2
export const MAX_DEPTH_CAP = 3
export const DEFAULT_TIMEOUT_SEC = 900
export const MAX_TIMEOUT_SEC = 3600
export const MIN_TIMEOUT_SEC = 60
export const DISPATCH_PURPOSES = ['readonly', 'audit', 'redteam', 'briefing', 'project_work']

const NAME_RE = /^[a-z0-9-]{1,32}$/
const isWin = process.platform === 'win32'

export class DispatchError extends Error {
  constructor(code, message, hint) {
    super(`${code}: ${message}${hint ? `（${hint}）` : ''}`)
    this.name = 'DispatchError'
    this.code = code
    this.hint = hint
  }
}

function fail(code, message, hint) {
  throw new DispatchError(code, message, hint)
}

function cleanString(value) {
  return typeof value === 'string' ? value.trim() : ''
}

function emptyToUndefined(value) {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'string') return value
  const trimmed = value.trim()
  return trimmed === '' ? undefined : trimmed
}

/** dispatch 配置投影：对象整体 volatile，读取时逐字段给默认值（设置页可能只写部分键）。 */
export function readDispatchConfig(config) {
  const raw = readConfigValue(config?.dispatch)
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  const effort = typeof source.default_reasoning_effort === 'string' &&
    EFFORTS.includes(source.default_reasoning_effort) ? source.default_reasoning_effort : 'high'
  const allowedModels = Array.isArray(source.allowed_models)
    ? source.allowed_models.map((item) => cleanString(item)).filter(Boolean)
    : []
  const allowCwdRoots = Array.isArray(source.allow_cwd_roots)
    ? source.allow_cwd_roots.map((item) => cleanString(item)).filter(Boolean)
    : []
  const maxDepthRaw = Number(source.max_depth)
  const maxDepth = Number.isInteger(maxDepthRaw) && maxDepthRaw >= 1 && maxDepthRaw <= MAX_DEPTH_CAP
    ? maxDepthRaw : DEFAULT_MAX_DEPTH
  const timeoutRaw = Number(source.timeout_sec)
  const timeoutSec = Number.isInteger(timeoutRaw) && timeoutRaw >= MIN_TIMEOUT_SEC && timeoutRaw <= MAX_TIMEOUT_SEC
    ? timeoutRaw : DEFAULT_TIMEOUT_SEC
  return {
    enabled: source.enabled !== false,
    default_provider: cleanString(source.default_provider),
    default_model: cleanString(source.default_model),
    default_reasoning_effort: effort,
    allowed_models: allowedModels,
    max_depth: maxDepth,
    timeout_sec: timeoutSec,
    allow_cwd_roots: allowCwdRoots,
    require_description: source.require_description === true,
  }
}

/**
 * 纯参数校验（不做任何 IO）。顺序要求：调用方先跑本函数，再读配置，最后校验 cwd。
 * @param {Record<string, unknown>} args
 * @param {{ requirePrompt?: boolean, requireDescription?: boolean }} [options]
 */
export function validateDispatchArgs(args, options = {}) {
  const { requirePrompt = true, requireDescription = false } = options
  const raw = args && typeof args === 'object' ? args : {}

  const prompt = raw.prompt
  if (requirePrompt) {
    if (typeof prompt !== 'string' || prompt.trim() === '') {
      fail('E_PARAM', 'prompt 不能为空', 'prompt 必填：写清任务、验收标准与约束')
    }
    if (prompt.length > MAX_PROMPT_CHARS) {
      fail('E_PARAM', `prompt 过长（${prompt.length} 字符，上限 ${MAX_PROMPT_CHARS}）`, '拆成多个子任务或写入文件让子会话读取')
    }
  }

  let description
  if (raw.description !== undefined && raw.description !== null) {
    if (typeof raw.description !== 'string') fail('E_PARAM', 'description 必须是字符串', 'description 用于子会话显示名，可省略')
    description = raw.description.trim()
    if (description.length > MAX_DESCRIPTION_CHARS) {
      fail('E_PARAM', `description 过长（${description.length} 字符，上限 ${MAX_DESCRIPTION_CHARS}）`, 'description 是短标签，不是任务书')
    }
    if (description === '') description = undefined
  }
  if (requireDescription && !description) {
    fail('E_PARAM', 'description 必填（设置页 dispatch.require_description=true）', '补一句 ≤200 字的任务标签，或在设置页关闭 require_description')
  }

  const provider = emptyToUndefined(raw.provider)
  const model = emptyToUndefined(raw.model)
  const reasoningEffort = emptyToUndefined(raw.reasoning_effort)
  if (provider !== undefined && typeof provider !== 'string') fail('E_PARAM', 'provider 必须是字符串', '形如 deepseek-official')
  if (model !== undefined && typeof model !== 'string') fail('E_PARAM', 'model 必须是字符串', '形如 deepseek-flash')
  if (provider !== undefined && provider.length > 200) fail('E_PARAM', 'provider 过长', '检查模型路由配置')
  if (model !== undefined && model.length > 200) fail('E_PARAM', 'model 过长', '检查模型路由配置')
  const hasProvider = provider !== undefined
  const hasModel = model !== undefined
  if (hasProvider !== hasModel) {
    fail('E_PARAM', 'provider 与 model 必须成对提供（只给其中一个无法确定路由）', '同时给 provider 和 model，或都不给以继承父会话')
  }
  if (reasoningEffort !== undefined) {
    if (typeof reasoningEffort !== 'string' || !EFFORTS.includes(reasoningEffort)) {
      fail('E_PARAM', `reasoning_effort 非法：${String(reasoningEffort)}（只允许 ${EFFORTS.join('|')}）`, '思考等级用设置页 dispatch.default_reasoning_effort 的同一闭集')
    }
  }

  let cwd
  if (raw.cwd !== undefined && raw.cwd !== null) {
    if (typeof raw.cwd !== 'string') fail('E_PARAM', 'cwd 必须是字符串路径', '可给绝对路径，或相对缺省项目目录的相对路径')
    cwd = raw.cwd.trim()
    if (cwd === '') cwd = undefined
    if (cwd !== undefined && cwd.includes('\u0000')) fail('E_PARAM', 'cwd 含非法字符', '重新给一个目录路径')
  }

  let outputSchema
  if (raw.output_schema !== undefined && raw.output_schema !== null) {
    if (typeof raw.output_schema !== 'object' || Array.isArray(raw.output_schema)) {
      fail('E_PARAM', 'output_schema 必须是 JSON schema 对象', '例如 {"type":"object","properties":{...}}')
    }
    if (raw.output_schema.type !== 'object') {
      fail('E_PARAM', 'output_schema 根类型必须是 object（宿主 assertObjectJsonSchema 的要求）', '把结果包成一个对象，如 {"type":"object","properties":{"summary":{"type":"string"}}}')
    }
    try {
      JSON.stringify(raw.output_schema)
    } catch {
      fail('E_PARAM', 'output_schema 必须可 JSON 序列化', '去掉函数/循环引用等不可序列化值')
    }
    outputSchema = raw.output_schema
  }

  let maxDepth = DEFAULT_MAX_DEPTH
  if (raw.max_depth !== undefined && raw.max_depth !== null) {
    const value = Number(raw.max_depth)
    if (!Number.isInteger(value) || value < 1 || value > MAX_DEPTH_CAP) {
      fail('E_PARAM', `max_depth 必须是 1..${MAX_DEPTH_CAP} 的整数（收到 ${String(raw.max_depth)}）`, '上限 3；宿主可能配置更低的全局 maxDepth')
    }
    maxDepth = value
  }

  let timeoutSec = DEFAULT_TIMEOUT_SEC
  if (raw.timeout_sec !== undefined && raw.timeout_sec !== null) {
    const value = Number(raw.timeout_sec)
    if (!Number.isInteger(value) || value < MIN_TIMEOUT_SEC || value > MAX_TIMEOUT_SEC) {
      fail('E_PARAM', `timeout_sec 必须是 ${MIN_TIMEOUT_SEC}..${MAX_TIMEOUT_SEC} 的整数（收到 ${String(raw.timeout_sec)}）`, '默认 900 秒，上限 3600 秒')
    }
    timeoutSec = value
  }

  let name
  if (raw.name !== undefined && raw.name !== null) {
    if (typeof raw.name !== 'string') fail('E_PARAM', 'name 必须是字符串', '1-32 位小写字母/数字/连字符，字母开头')
    name = raw.name.trim()
    if (name === '') name = undefined
    if (name !== undefined && (!NAME_RE.test(name) || name === 'lead')) {
      fail('E_PARAM', `name 非法：${name}`, '1-32 位小写字母/数字/连字符，且不能是 lead')
    }
  }

  let purpose
  if (raw.purpose !== undefined && raw.purpose !== null) {
    if (typeof raw.purpose !== 'string') fail('E_PARAM', 'purpose 必须是字符串', '可选：readonly/audit/redteam/briefing/project_work')
    purpose = raw.purpose.trim()
    if (purpose === '') purpose = undefined
    if (purpose !== undefined && !DISPATCH_PURPOSES.includes(purpose)) {
      fail('E_PARAM', `purpose 非法：${purpose}（只允许 ${DISPATCH_PURPOSES.join('|')}）`, '项目内实现/修复/调研不属于本工具；一次性只读/红队/简报可传 readonly|audit|redteam|briefing')
    }
  }

  return {
    prompt: typeof prompt === 'string' ? prompt : undefined,
    description,
    provider,
    model,
    reasoningEffort,
    purpose,
    cwd,
    outputSchema,
    maxDepth,
    timeoutSec,
    name,
  }
}

/** 路由解析：显式 route（成对）优先；applyDefaults=true 时配置默认（两者都非空）兜底。 */
export function resolveRoute(spec, cfg, { applyDefaults = true } = {}) {
  let provider = spec.provider
  let model = spec.model
  if (provider === undefined && model === undefined && applyDefaults) {
    if (cfg.default_provider && cfg.default_model) {
      provider = cfg.default_provider
      model = cfg.default_model
    }
  }
  if (provider === undefined && model === undefined) {
    if (spec.reasoningEffort !== undefined) {
      fail('E_PARAM', '只给 reasoning_effort 无法确定路由', '同时给 provider/model，或让设置页 default_provider/default_model 兜底')
    }
    return null
  }
  if (!provider || !model) {
    fail('E_PARAM', 'provider 与 model 必须成对提供', '同时给 provider 和 model，或都不给以继承父会话')
  }
  const effort = spec.reasoningEffort ?? cfg.default_reasoning_effort
  if (!EFFORTS.includes(effort)) {
    fail('E_PARAM', `reasoning_effort 非法：${String(effort)}`, '只允许 off|low|high|max')
  }
  const key = `${provider}/${model}`
  if (cfg.allowed_models.length > 0 && !cfg.allowed_models.includes(key)) {
    fail('E_ROUTE_DENIED', `模型路由不在白名单：${key}`, '到设置页 personal-core → dispatch.allowed_models 添加该 provider/model，或清空数组表示不限')
  }
  return { provider, model, effort }
}

export function assistantWorkspace(config) {
  const value = readConfigValue(config?.assistant_workspace)
  const text = typeof value === 'string' ? value.trim() : ''
  return text || 'D:\\DSH助理'
}

function activeProjectPath(projects) {
  try {
    const project = projects?.active?.()
    return typeof project?.path === 'string' ? project.path : ''
  } catch {
    return ''
  }
}

function projectPaths(projects) {
  try {
    const list = projects?.list?.()
    if (!Array.isArray(list)) return []
    return list.map((project) => (typeof project?.path === 'string' ? project.path : '')).filter(Boolean)
  } catch {
    return []
  }
}

/** 返回 realpath（用于实际 cwd），保留大小写；比较时才做 Windows 大小写归一。 */
export function canonicalPath(value) {
  const resolved = path.resolve(value)
  try {
    return fs.realpathSync.native(resolved)
  } catch {
    return resolved
  }
}

export function samePath(a, b) {
  const left = isWin ? a.toLowerCase() : a
  const right = isWin ? b.toLowerCase() : b
  return left === right
}

export function withinRoot(candidate, root) {
  const child = isWin ? candidate.toLowerCase() : candidate
  const parent = isWin ? root.toLowerCase() : root
  if (samePath(child, parent)) return true
  const prefix = parent.endsWith(path.sep) ? parent : `${parent}${path.sep}`
  return child.startsWith(prefix)
}

/**
 * P0-1 路由守卫：参谋长工作区里派给参谋长子会话的任务，若落在登记项目目录内
 * 且属于实现/修复/调研，一律拒绝并指回该项目工作区根会话。
 * - 非参谋长工作区调用者不拦（项目根会话自己派 worker 合法）；
 * - purpose=readonly/audit/redteam/briefing 显式放行（一次性只读/红队/简报）；
 * - assistant_run 即便没写实现类字眼，只要从参谋长工作区、目标在项目内，也默认拦
 *   （它的语义就是项目执行子会话，项目实现应走根会话）。
 */
export function isAssistantWorkspaceAgent(agent, config) {
  const cwd = agent?.session?.header?.cwd
  if (typeof cwd !== 'string' || cwd.trim() === '') return false
  try {
    return samePath(canonicalPath(cwd), canonicalPath(assistantWorkspace(config)))
  } catch {
    return false
  }
}

export function findProjectForCwd(projects, cwd) {
  if (typeof cwd !== 'string' || cwd.trim() === '') return undefined
  let list
  try {
    list = projects?.list?.()
  } catch {
    return undefined
  }
  if (!Array.isArray(list)) return undefined
  let real
  try {
    real = canonicalPath(cwd)
  } catch {
    return undefined
  }
  for (const project of list) {
    if (typeof project?.path !== 'string' || project.path.trim() === '') continue
    try {
      if (withinRoot(real, canonicalPath(project.path))) return project
    } catch {
      // 单个项目路径坏掉不阻断其他项目。
    }
  }
  return undefined
}

function normalizeRouteText(value) {
  return String(value ?? '')
    .normalize('NFKC')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .trim()
    .toLowerCase()
    .replace(/\\/g, '/')
}

/** 从任务文本里识别登记的绝对项目路径（防 dispatch 不传 cwd 且无激活项目时绕过）。 */
function findProjectInTaskText(projects, task) {
  const text = normalizeRouteText(task)
  if (text === '') return undefined
  let list
  try {
    list = projects?.list?.()
  } catch {
    return undefined
  }
  if (!Array.isArray(list)) return undefined
  for (const project of list) {
    const raw = typeof project?.path === 'string' ? project.path.trim() : ''
    if (!raw) continue
    const candidates = new Set([normalizeRouteText(raw)])
    try { candidates.add(normalizeRouteText(canonicalPath(raw))) } catch { /* 路径坏掉只跳过该候选 */ }
    for (const candidate of candidates) {
      if (candidate !== '' && text.includes(candidate)) return project
    }
  }
  return undefined
}

/**
 * P0-1 路由守卫（P0 复核加强版）：参谋长工作区 → 登记项目 的派活必须显式声明
 * 一次性用途（readonly|audit|redteam|briefing）；否则一律 E_ROUTE 并指回项目根会话。
 * - 目标识别不只依赖最终 cwd：同时检查 fallbackCwd 与任务文本中的项目绝对路径，
 *   避免 assistant_run 传 cwd=参谋长工作区、或 dispatch 无 cwd/无激活项目时绕过；
 * - 不再依赖中英文关键词猜测（旧实现漏拦/误拦并存）；purpose 是显式责任声明；
 * - 非参谋长工作区调用者（如项目根会话自己派 worker）不拦。
 */
export function assertChiefProjectRoute({
  config,
  projects,
  agent,
  cwd,
  fallbackCwd,
  task,
  purpose,
  toolName = 'assistant_dispatch',
}) {
  if (!isAssistantWorkspaceAgent(agent, config)) return
  const declaredPurpose = typeof purpose === 'string' ? purpose.trim() : ''
  if (declaredPurpose === 'readonly' || declaredPurpose === 'audit' || declaredPurpose === 'redteam' || declaredPurpose === 'briefing') return
  // 决策不依赖目标目录/关键词：参谋长工作区里的 dispatch/run 一律要显式声明一次性用途。
  // project 只用于把提示写得更准确（能识别时直接给根会话 id）。
  const project =
    findProjectForCwd(projects, cwd) ||
    findProjectForCwd(projects, fallbackCwd) ||
    findProjectInTaskText(projects, task)
  const tool = toolName || 'assistant_dispatch'
  const rootId = typeof project?.active_root_session_id === 'string' ? project.active_root_session_id : ''
  const title = project?.title || project?.name || project?.id || ''
  const projectHint = project
    ? (rootId
        ? `项目「${title}」请用 assistant_session_send(session_id="${rootId}", text=...) 派给根会话；`
        : `项目「${title}」尚无 active_root_session_id；请先在该项目工作区打开/登记根会话，再用 assistant_session_send 派活；`)
    : ''
  const purposeHint = '只有一次性只读/红队/简报可显式传 purpose=readonly|audit|redteam|briefing；project_work 或未声明 purpose 会被拒绝'
  if (!isRootAgent(agent)) {
    fail(
      'E_ROUTE',
      `路由错位：子会话不能从参谋长工作区用 ${tool} 派活；${tool} 的参谋长路由守卫只允许参谋长根会话做一次性声明式派活`,
      '请把需求/证据回报父会话参谋长，由参谋长对项目根会话 assistant_session_send 派活',
    )
  }
  fail(
    'E_ROUTE',
    `路由错位：参谋长工作区不能用 ${tool} 派子会话执行项目任务；本工具只接受一次性只读/红队/简报`,
    `${projectHint}${purposeHint}`,
  )
}

/**
 * cwd 校验（有 IO，必须在参数/配置校验之后）。
 * 允许根：配置 allow_cwd_roots 非空时仅这些根 + fallback + extraRoots；
 * 为空时 = 参谋长工作区 + 全部项目路径 + fallback + extraRoots。
 * @returns {Promise<string>} realpath
 */
export async function resolveChildCwd(rawCwd, { config, projects, fallbackCwd, extraRoots = [] } = {}) {
  const cfg = readDispatchConfig(config)
  const fallback = fallbackCwd || activeProjectPath(projects) || assistantWorkspace(config)
  if (!fallback) {
    fail('E_CWD', '无法确定默认工作目录：项目册与参谋长工作区都不可用', '先 assistant_project focus 或设置 assistant_workspace')
  }
  const raw = emptyToUndefined(rawCwd)
  const target = raw === undefined
    ? fallback
    : (path.isAbsolute(raw) ? raw : path.resolve(fallback, raw))

  let stat
  try {
    stat = fs.statSync(target)
  } catch {
    fail('E_CWD', `cwd 不存在：${target}`, '先创建目录，或检查 dispatch.allow_cwd_roots')
  }
  if (!stat.isDirectory()) {
    fail('E_CWD', `cwd 不是目录：${target}`, '给一个目录而不是文件')
  }

  const roots = []
  if (cfg.allow_cwd_roots.length > 0) {
    roots.push(...cfg.allow_cwd_roots)
  } else {
    roots.push(assistantWorkspace(config), ...projectPaths(projects))
  }
  roots.push(fallback, ...extraRoots)
  const uniqueRoots = [...new Set(roots.filter(Boolean).map((root) => canonicalPath(root)))]
  const child = canonicalPath(target)
  if (!uniqueRoots.some((root) => withinRoot(child, root))) {
    fail(
      'E_CWD',
      `cwd 不在允许根内：${child}（允许：${uniqueRoots.join('；') || '无'}）`,
      '到设置页 personal-core → dispatch.allow_cwd_roots 添加允许目录，或把任务放进已有项目目录',
    )
  }
  return child
}

/**
 * 公共启动入口：assistant_dispatch / assistant_run 共用。
 * 前置：调用方已用 validateDispatchArgs 做纯参数校验。
 *
 * @param {{
 *   ctx: any, config: any, projects?: any, exec: any, spec: any,
 *   prompt: string, label: string, name?: string,
 *   applyDefaults?: boolean, fallbackCwd?: string, extraRoots?: string[],
 * }} options
 * @returns {Promise<{ activation: any, route: null|{provider:string,model:string,effort:string}, cwd: string, note: string }>}
 */
export async function startChild({
  ctx,
  config,
  projects,
  exec,
  spec,
  prompt,
  label,
  name,
  applyDefaults = true,
  fallbackCwd,
  extraRoots = [],
  toolName = 'assistant_dispatch',
}) {
  const subagents = ctx?.subagents
  if (!subagents || typeof subagents.startActivation !== 'function') {
    fail('E_START', 'ctx.subagents 服务不可用', '需要装载 dsh-subagent 与 dsh-subagent-spawn-in-process')
  }
  const parent = exec?.agent
  if (!parent) {
    fail('E_START', '缺少会话上下文（exec.agent）', '请在模型会话中调用')
  }

  const cfg = readDispatchConfig(config)
  const route = resolveRoute(spec, cfg, { applyDefaults })
  const cwd = await resolveChildCwd(spec.cwd, { config, projects, fallbackCwd, extraRoots })
  assertChiefProjectRoute({
    config,
    projects,
    agent: parent,
    cwd,
    fallbackCwd,
    task: prompt,
    purpose: spec.purpose,
    toolName,
  })
  const maxDepth = spec.maxDepth ?? cfg.max_depth
  const timeoutSec = spec.timeoutSec ?? cfg.timeout_sec
  const childName = name || spec.name || randomName()
  const childLabel = label || spec.description || `dispatch:${childName}`

  const agentOptions = route
    ? { provider: route.provider, model: route.model, reasoningEffort: route.effort }
    : undefined

  let activation
  try {
    activation = await subagents.startActivation({
      provider: 'spawn',
      label: childLabel,
      name: childName,
      prompt: [{ type: 'text', text: prompt }],
      parent,
      signal: exec?.signal,
      delivery: 'parent',
      cwd,
      agentPreset: 'chief',
      ...(agentOptions ? { agentOptions } : {}),
      ...(spec.outputSchema ? { outputSchema: spec.outputSchema } : {}),
      maxDepth,
    })
  } catch (error) {
    fail(
      'E_START',
      `子会话启动失败：${errorMessage(error)}`,
      '检查 dispatch.default_provider/default_model、allowed_models 与宿主 subagent 容量/深度限制',
    )
  }

  // result 是 Promise：绝不 await；挂 then 清超时定时器并防未处理拒绝。
  let timer
  if (Number.isInteger(timeoutSec) && timeoutSec > 0) {
    timer = setTimeout(() => {
      try {
        ctx?.logger?.warn?.(`[personal-core] 子会话 ${childName} 超过 ${timeoutSec}s，尝试 dispose（不改变已返回的 ok）`)
        void Promise.resolve(activation.dispose?.()).catch(() => {})
      } catch {
        // dispose 失败只影响超时清理，不影响派发结果。
      }
    }, timeoutSec * 1000)
    timer.unref?.()
  }
  const clearTimer = () => {
    if (timer) {
      clearTimeout(timer)
      timer = undefined
    }
  }
  void activation.result?.then?.(clearTimer, clearTimer)
  if (!timer) {
    // result 已同步/无 result 时也挂一个 catch，避免未处理拒绝。
    void activation.result?.catch?.(() => {})
  }

  const note = [
    '权限上限=指挥官会话权限（宿主 startActivation 无 per-call 权限/sandbox 参数，无法逐次降权）',
    `preset=chief，cwd=${cwd}，max_depth=${maxDepth}`,
    `timeout=${timeoutSec}s（到点尽力 dispose，不改变已返回的 ok）`,
  ].join('；')

  return { activation, route, cwd, note }
}

/**
 * assistant_dispatch 工具工厂。
 * @param {{ ctx: any, config: any, projects?: any }} deps
 */
export function createDispatchTool({ ctx, config, projects }) {
  return {
    name: 'assistant_dispatch',
    description:
      '参谋长派发一个受控子会话：可指定模型/思考等级/工作目录/输出 schema。' +
      '子会话使用 chief preset，完成通知自动回本会话；权限上限=本会话权限（无法逐次降权），' +
      '模型受 dispatch.allowed_models 白名单约束，cwd 受 dispatch.allow_cwd_roots 约束。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        prompt: { type: 'string', description: '任务书（必填，≤20000 字符；自包含目标、验收标准、约束）' },
        description: { type: 'string', description: '子会话短标签（可选，≤200 字符）' },
        provider: { type: 'string', description: '模型 provider（可选；与 model 成对，缺省继承父会话）' },
        model: { type: 'string', description: '模型 id（可选；与 provider 成对）' },
        reasoning_effort: { type: 'string', description: '思考等级 off|low|high|max（可选；缺省用 dispatch.default_reasoning_effort）' },
        cwd: { type: 'string', description: '工作目录（可选；缺省当前项目目录；须存在且在 dispatch.allow_cwd_roots 内）' },
        output_schema: { type: 'object', description: '可选 JSON schema，根必须是 object；子会话按 schema 返回结构化结果' },
        max_depth: { type: 'number', description: '子会话深度上限 1..3（默认 dispatch.max_depth）' },
        timeout_sec: { type: 'number', description: '超时秒数 60..3600（默认 dispatch.timeout_sec；到点尽力 dispose）' },
        name: { type: 'string', description: '子会话名（可选，1-32 位小写字母/数字/连字符，字母开头）' },
        purpose: { type: 'string', description: '路由目的：从参谋长工作区派到登记项目时必须显式传 readonly|audit|redteam|briefing（一次性只读/红队/简报）；缺省或 project_work 会被 E_ROUTE 拒绝并指回该项目工作区根会话。项目内实现/修复/调研请改用 assistant_session_send。' },
      },
      required: ['prompt'],
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }],
    },
    async execute(args, exec) {
      // 顺序纪律：纯参数 → 配置 → cwd（cwd 的 IO 在 startChild 内，位于配置检查之后）。
      const spec = validateDispatchArgs(args)
      const cfg = readDispatchConfig(config)
      if (!cfg.enabled) {
        fail('E_DISABLED', 'assistant_dispatch 已被禁用', '到设置页 personal-core → dispatch.enabled 打开')
      }
      if (cfg.require_description && !spec.description) {
        fail('E_PARAM', 'description 必填（dispatch.require_description=true）', '补一句 ≤200 字标签，或在设置页关闭 require_description')
      }
      const fallbackCwd = activeProjectPath(projects) || assistantWorkspace(config)
      const result = await startChild({
        ctx,
        config,
        projects,
        exec,
        spec,
        prompt: spec.prompt,
        label: spec.description,
        name: spec.name,
        applyDefaults: true,
        fallbackCwd,
        toolName: 'assistant_dispatch',
      })
      const childName = result.activation?.name || spec.name || ''
      return {
        ok: true,
        child: childName,
        description: spec.description || '',
        route: result.route ? { provider: result.route.provider, model: result.route.model, effort: result.route.effort } : null,
        cwd: result.cwd,
        note: `${result.note}；child_id=${result.activation?.childId || 'unknown'}`,
      }
    },
  }
}
