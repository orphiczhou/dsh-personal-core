/**
 * assistant_session_new — 参谋长在项目工作区新建顶层根会话，并发出首条任务书。
 *
 * 宿主依据（DSH 0.4.0-rc.1）：
 * - `sessionController.create({ workspaceId | cwd, agentPreset? })` → `{ sessionId, agentPreset? }`
 *   是普通会话创建（`agents.create`，不写 parentSession），所以它是 target 工作区的 root；
 * - `sessionController.prompt({ requestId, sessionId, mode, content }, signal)` 发首条用户消息；
 * - 可选模型：先用宿主 `llm.resolveCallConfig(selection, signal)` 预校验，再在新建的 Agent 上调用
 *   `agent.model.select(selection)`。不调用 `sessionController.selectModel`，因为公开方法还会把
 *   选择保存为宿主默认模型（副作用超出“只给本次新会话指定模型”）。
 *
 * 安全边界：
 * - 仅参谋长 preset 的第一层（root）会话可调：注册 gate + execute 内双重校验；
 * - project 必须是项目册已登记项目，cwd/workspace 只取项目册路径；
 * - 自动绑定项目册根会话默认关闭（bind=false）；bind=true 只在首条消息被宿主接受后执行，
 *   且只走 ProjectStore.bindRootSession（旧根 handed_off、历史保留）；
 * - 任务书带来源标记；不绕过宿主权限/工具/模型路由；审计只记元数据与任务书 hash，不落正文。
 */
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID, createHash } from 'node:crypto'
import { isChiefPresetAgent, isRootAgent, agentSessionId } from '../assistant-scope.js'
import { errorMessage } from '../format.js'
import { personalCoreDir } from '../paths.js'
import { buildSendText, MAX_SEND_TEXT_CHARS, readDialogConfig } from './dialog.js'

export const TOOL_NAME = 'assistant_session_new'
export const DEFAULT_ROOT_PRESET = 'standard'
export const EFFORT_LEVELS = Object.freeze(['off', 'low', 'high', 'max'])
/** 首条任务书正文上限，与 assistant_session_send 一致（来源标记行另加）。 */
export const MAX_TASK_CHARS = MAX_SEND_TEXT_CHARS

export class RootSessionError extends Error {
  constructor(code, message, hint, sessionId) {
    super(`${code}: ${message}${hint ? `（${hint}）` : ''}`)
    this.name = 'RootSessionError'
    this.code = code
    this.hint = hint
    if (typeof sessionId === 'string' && sessionId !== '') this.sessionId = sessionId
  }
}

function fail(code, message, hint, sessionId) {
  throw new RootSessionError(code, message, hint, sessionId)
}

function cleanString(value) {
  return typeof value === 'string' ? value.trim() : ''
}

function recordOf(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : undefined
}

function serviceOf(ctx, name) {
  try {
    const direct = recordOf(ctx?.[name])
    if (direct) return direct
  } catch { /* 可选服务读取失败时继续走 ctx.get */ }
  try {
    return recordOf(typeof ctx?.get === 'function' ? ctx.get(name) : undefined)
  } catch {
    return undefined
  }
}

function signalOf(exec, timeoutMs = 15_000) {
  const signal = exec?.signal
  if (signal) return signal
  try {
    return AbortSignal.timeout(timeoutMs)
  } catch {
    return undefined
  }
}

function auditFileOf(homeDir) {
  return path.join(personalCoreDir(homeDir), 'audit', 'session-new.jsonl')
}

function writeAudit(homeDir, entry) {
  if (typeof homeDir !== 'string' || homeDir === '') return { ok: false, error: 'homeDir 不可用' }
  try {
    const file = auditFileOf(homeDir)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.appendFileSync(file, `${JSON.stringify(entry)}\n`, 'utf8')
    return { ok: true, file }
  } catch (error) {
    return { ok: false, error: errorMessage(error) }
  }
}

function assertChiefRoot(exec) {
  const agent = exec?.agent
  if (!agent) {
    fail('E_FORBIDDEN', '缺少调用方会话上下文（exec.agent 缺失），无法确认参谋长身份', '工具必须在参谋长会话内调用')
  }
  if (!isChiefPresetAgent(agent)) {
    fail('E_FORBIDDEN', 'assistant_session_new 仅参谋长（chief preset）会话可调用', '普通项目根会话不可新建根会话')
  }
  if (!isRootAgent(agent)) {
    fail('E_FORBIDDEN', '子会话不能创建项目根会话', '只允许参谋长第一层（root）会话调用')
  }
  return agent
}

function hostFor(ctx, needModel) {
  const sc = serviceOf(ctx, 'sessionController')
  if (!sc || typeof sc.create !== 'function') {
    fail('E_HOST', '宿主 sessionController.create 不可用，无法新建项目根会话', '当前 DSH 版本不支持；需 0.4.0+')
  }
  if (typeof sc.prompt !== 'function') {
    fail('E_HOST', '宿主 sessionController.prompt 不可用，无法发出首条任务书', '未创建会话；请检查宿主会话服务')
  }
  if (needModel) {
    if (typeof sc.resolveAgent !== 'function') {
      fail('E_HOST', '宿主 sessionController.resolveAgent 不可用，无法应用指定的 provider/model', '请省略 provider/model 使用宿主默认模型')
    }
    const llm = serviceOf(ctx, 'llm')
    if (!llm || typeof llm.resolveCallConfig !== 'function') {
      fail('E_HOST', '宿主 llm.resolveCallConfig 不可用，无法校验指定的 provider/model', '请省略 provider/model 使用宿主默认模型')
    }
    return { sc, llm }
  }
  return { sc, llm: undefined }
}

async function resolveWorkspace(ctx, project) {
  const registry = serviceOf(ctx, 'workspaceRegistry')
  if (!registry) {
    return {
      workspaceId: null,
      workspaceTitle: null,
      workspaceNote: 'workspaceRegistry 不可用；按项目 cwd 创建（DSH 侧栏工作区分组可能缺失）',
    }
  }
  if (typeof registry.resolveByPath !== 'function') {
    return {
      workspaceId: null,
      workspaceTitle: null,
      workspaceNote: 'workspaceRegistry.resolveByPath 不可用；按项目 cwd 创建（侧栏工作区分组可能缺失）',
    }
  }

  let workspace
  try {
    workspace = await registry.resolveByPath(project.path)
  } catch (error) {
    fail('E_WORKSPACE', `无法解析项目工作区：${project.path}`, errorMessage(error))
  }
  if (!workspace && typeof registry.create === 'function') {
    try {
      workspace = await registry.create(project.path, project.title || undefined)
    } catch (error) {
      fail('E_WORKSPACE', `无法在 DSH 中登记项目工作区：${project.path}`, errorMessage(error))
    }
  }
  const workspaceId = cleanString(workspace?.id)
  if (workspaceId === '') {
    return {
      workspaceId: null,
      workspaceTitle: null,
      workspaceNote: '项目尚未登记为 DSH 工作区；按项目 cwd 创建（侧栏工作区分组可能缺失）',
    }
  }
  return {
    workspaceId,
    workspaceTitle: cleanString(workspace?.title) || project.title || null,
    workspaceNote: null,
  }
}

/**
 * 工厂：返回 assistant_session_new 工具定义。
 * @param {{ctx?: object, config?: object, projects?: object|null, homeDir?: string, receipts?: object}} deps
 */
export function createSessionNewTool({ ctx, config, projects, homeDir, receipts } = {}) {
  return {
    name: TOOL_NAME,
    description:
      '在项目册已登记项目的目标工作区新建一个顶层根会话（无 parentSession），并把首条任务书作为消息发出。' +
      '仅参谋长（chief preset）的第一层（root）会话可调用；子会话与其他预设会话不可见/会被拒绝。' +
      '有真实副作用：会创建会话并启动一轮对话、消耗模型额度；不是 dry-run。' +
      '默认 agentPreset=standard（项目根不能用 chief）；可选 provider+model（成对）与 reasoning_effort 指定模型（创建前经宿主 llm 校验，只作用于本会话，不改宿主默认模型）。' +
      '项目尚未登记为 DSH 工作区时会自动登记（workspaceRegistry.create）。' +
      '受设置 session_send_enabled=false 约束（该开关关闭时拒绝执行）；首条消息成功后登记自动回执，根会话回合结束会通知参谋长。' +
      '默认不改项目册；bind=true 时在首条消息被接受后把项目册当前根会话换绑到新会话（旧根标 handed_off，历史保留）。' +
      '返回新 session_id；后续用 assistant_session_send/read 跟踪。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        project: {
          type: 'string',
          description: '项目册中已登记项目的 id 或绝对路径；未知/未登记项目会被拒绝（先用 assistant_project list 核对）',
        },
        task: {
          type: 'string',
          description: '首条任务书正文（非空，≤8000 字；会像 assistant_session_send 一样带「来自参谋长会话…非用户本人输入」来源标记）',
        },
        title: {
          type: 'string',
          description: '可选：新会话标题；缺省为「<项目标题> · 根会话」',
        },
        preset: {
          type: 'string',
          description: '可选：新会话的 agentPreset，缺省 standard（项目根会话建议 standard）；非法 preset 由宿主拒绝',
        },
        provider: {
          type: 'string',
          description: '可选：模型 provider；必须与 model 一起提供，缺省沿用宿主默认模型',
        },
        model: {
          type: 'string',
          description: '可选：模型 id；必须与 provider 一起提供',
        },
        reasoning_effort: {
          type: 'string',
          enum: [...EFFORT_LEVELS],
          description: '可选：思考等级 off|low|high|max；仅在指定 provider/model 时生效',
        },
        bind: {
          type: 'boolean',
          description: '可选，默认 false：首条消息接受后把项目册当前根会话换绑到新会话（旧根 handed_off；追加历史，不删除旧记录）',
        },
        handoff_from: {
          type: 'string',
          description: '可选，仅 bind=true 时可用：期望的当前 active 根会话 id，用作换绑前的防手滑校验',
        },
      },
      required: ['project', 'task'],
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }],
    },
    async execute(args, exec) {
      // 1) 权限：先于参数校验，避免向非参谋长泄露项目册/宿主细节。
      const agent = assertChiefRoot(exec)
      if (!readDialogConfig(config).enabled) {
        fail('E_DISABLED', '跨会话投递已在设置里关闭，assistant_session_new 也被禁用', '设置 → 参谋长 → 跨会话 → 允许投递会话')
      }
      const sourceSessionId = agentSessionId(agent)
      if (!sourceSessionId) {
        fail('E_PARAM', '缺少参谋长来源会话 id，无法写入来源标记', '工具必须在参谋长会话内调用')
      }
      if (!projects || typeof projects.get !== 'function') {
        fail('E_STORE', '项目册不可用（加载失败，见插件日志）', '修复 projects.json 后重载插件')
      }

      // 2) 参数校验（全部在创建前完成，避免留下半成品会话）。
      const projectKey = cleanString(args?.project)
      if (projectKey === '') fail('E_PARAM', 'project 不能为空', '传项目册项目 id 或绝对路径')
      const rawTask = args?.task
      if (typeof rawTask !== 'string' || rawTask.trim() === '') fail('E_PARAM', 'task 不能为空（首条任务书）')
      const taskText = rawTask.trim()
      if (Array.from(taskText).length > MAX_TASK_CHARS) {
        fail('E_PARAM', `task 超过 ${MAX_TASK_CHARS} 字上限`, '请精简或写文件后把路径放进任务书')
      }
      const provider = cleanString(args?.provider)
      const model = cleanString(args?.model)
      const effort = cleanString(args?.reasoning_effort)
      if ((provider !== '') !== (model !== '')) {
        fail('E_PARAM', 'provider 与 model 必须成对提供', '都不传则使用宿主默认模型')
      }
      if (effort !== '' && provider === '') {
        fail('E_PARAM', 'reasoning_effort 只能在指定 provider+model 时使用')
      }
      if (effort !== '' && !EFFORT_LEVELS.includes(effort)) {
        fail('E_PARAM', `reasoning_effort 非法：${effort}`, `只允许 ${EFFORT_LEVELS.join('|')}`)
      }
      const bind = args?.bind === true
      const handoffFrom = cleanString(args?.handoff_from)
      if (handoffFrom !== '' && !bind) {
        fail('E_PARAM', 'handoff_from 需要同时传 bind=true')
      }

      const project = projects.get(projectKey)
      if (!project) {
        fail('E_NOT_FOUND', `找不到项目：${projectKey}`, '先用 assistant_project list 核对 id/path；项目必须已登记')
      }
      let projectStat
      try {
        projectStat = fs.statSync(project.path)
      } catch (error) {
        fail('E_PROJECT_PATH', `项目目录不可访问：${project.path}`, errorMessage(error))
      }
      if (!projectStat.isDirectory()) {
        fail('E_PROJECT_PATH', `项目路径不是目录：${project.path}`, '请修正项目册路径')
      }
      const activeRootId = cleanString(project.active_root_session_id)
      if (handoffFrom !== '') {
        if (activeRootId === '') {
          fail('E_PARAM', '项目当前没有活跃根会话，handoff_from 无效', '直接传 bind=true 即可首次绑定')
        }
        if (handoffFrom !== activeRootId) {
          fail('E_PARAM', `handoff_from 必须是当前活跃根会话 ${activeRootId}`, '先用 assistant_project list 核对当前根会话')
        }
      }

      // 3) 宿主能力预检：缺 prompt 时不创建空会话；指定模型时还要有 Agent 解析与 LLM 校验。
      const { sc, llm } = hostFor(ctx, provider !== '')
      const preset = cleanString(args?.preset) || DEFAULT_ROOT_PRESET
      if (preset === 'chief') {
        fail('E_PARAM', 'preset=chief 不允许用于项目根会话', '项目根会话请用 standard（chief 只给参谋长根会话，避免在项目里递归创建参谋长）')
      }
      const defaultTitle = `${project.title || path.basename(project.path)} · 根会话`
      const title = cleanString(args?.title) || defaultTitle
      const finalText = buildSendText(sourceSessionId, taskText, '参谋长会话')
      const finalTextHash = createHash('sha256').update(finalText, 'utf8').digest('hex')
      const finalTextLen = Array.from(finalText).length
      const requestedModel = provider !== ''
        ? { provider, model, ...(effort !== '' ? { reasoningEffort: effort } : {}) }
        : null
      if (requestedModel) {
        try {
          await llm.resolveCallConfig(requestedModel, signalOf(exec))
          // 宿主 resolveCallConfig 对未编目 model id 可能不报错；当前 0.4.0-rc.1 的 catalog
          // 校验（sessionController.selectModel 的 requireModel）口径是 isModelInCatalog。
          if (typeof llm.isModelInCatalog === 'function') {
            const known = await llm.isModelInCatalog(provider, model)
            if (!known) throw new Error('模型目录中不存在该 provider/model')
          }
        } catch (error) {
          fail('E_MODEL', `模型不可用：${provider}/${model}${effort !== '' ? `（effort=${effort}）` : ''}`, errorMessage(error))
        }
      }
      const workspace = await resolveWorkspace(ctx, project)

      // 4) 创建会话（普通 agent root；不指定 sessionId，不传 parentSession）。
      const createRequest = {
        ...(workspace.workspaceId ? { workspaceId: workspace.workspaceId } : { cwd: project.path }),
        agentPreset: preset,
      }
      let created
      try {
        created = await sc.create(createRequest)
      } catch (error) {
        fail('E_CREATE', '宿主创建会话失败', errorMessage(error))
      }
      const sessionId = cleanString(created?.sessionId)
      if (sessionId === '') {
        fail('E_CREATE', '宿主 sessionController.create 未返回 sessionId', '未发起首条任务；请检查宿主会话服务')
      }
      const auditBase = {
        source_session_id: sourceSessionId,
        project_id: project.id,
        project_path: project.path,
        workspace_id: workspace.workspaceId,
        session_id: sessionId,
        title,
        preset: cleanString(created?.agentPreset) || preset,
        provider: provider || null,
        model: model || null,
        reasoning_effort: effort || null,
        text_sha256: finalTextHash,
        text_len: finalTextLen,
      }
      const writeOutcomeAudit = (extra = {}) =>
        writeAudit(homeDir, { created_at: new Date().toISOString(), ...auditBase, ...extra })

      // 5) 可选切模型：只写这个新 Agent 的会话选择，不改宿主默认模型。
      //    显式请求了模型却切失败时，不投首条任务（由参谋长决定补发或归档）。
      let selectedModel = null
      if (requestedModel) {
        try {
          const resolved = await sc.resolveAgent(sessionId)
          if (resolved?.error) throw resolved.error
          const agent = resolved?.agent ?? resolved
          if (!agent || typeof agent?.model?.select !== 'function') {
            throw new Error('宿主未返回可用的 Agent 句柄（缺少 model.select）')
          }
          agent.model.select(requestedModel)
          selectedModel = requestedModel
        } catch (error) {
          writeOutcomeAudit({ status: 'created_unsent', stage: 'model_select', error: errorMessage(error) })
          fail(
            'E_MODEL_SELECT',
            `新会话已创建但模型选择失败：${errorMessage(error)}`,
            `会话 id=${sessionId}；首条任务尚未发送，可用 assistant_session_send 补发或归档该空会话；不要重复调用 assistant_session_new 重建`,
            sessionId,
          )
        }
      }

      // 6) 标题仅便利；失败不阻断投递。
      let renamed = false
      let renameError = ''
      if (typeof sc.rename === 'function') {
        try {
          await sc.rename({ sessionId, title })
          renamed = true
        } catch (error) {
          renameError = errorMessage(error)
        }
      } else {
        renameError = '宿主 sessionController.rename 不可用'
      }

      // 7) 首条消息：普通 prompt（queue），带来源标记；不绕过宿主权限与工具面。
      const requestId = randomUUID()
      let clientTimeZone
      try {
        clientTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone
      } catch {
        clientTimeZone = undefined
      }
      try {
        const result = await sc.prompt(
          {
            requestId,
            sessionId,
            mode: 'queue',
            content: [{ type: 'text', text: finalText }],
            ...(clientTimeZone ? { clientTimeZone } : {}),
          },
          signalOf(exec),
        )
        if (result && typeof result === 'object' && result.accepted === false) {
          writeOutcomeAudit({ status: 'created_unsent', stage: 'prompt', error: '宿主返回 accepted=false' })
          fail(
            'E_PROMPT',
            '宿主拒绝了首条任务书（accepted=false）',
            `会话 id=${sessionId} 已创建；可用 assistant_session_send 补发，确认空会话可归档；不要重复调用 assistant_session_new 重建`,
            sessionId,
          )
        }
      } catch (error) {
        if (error instanceof RootSessionError) throw error
        writeOutcomeAudit({ status: 'created_unsent', stage: 'prompt', error: errorMessage(error) })
        fail(
          'E_PROMPT',
          `首条任务书投递失败：${errorMessage(error)}`,
          `会话 id=${sessionId} 已创建；可用 assistant_session_send 补发，确认空会话可归档；不要重复调用 assistant_session_new 重建`,
          sessionId,
        )
      }

      // 首条任务已接受：登记 target←source 待回执，由 receipts.js 在目标回合结束时自动回执参谋长。
      // 与 assistant_session_send 走同一 pending 表；显式回报（assistant_session_send 发回来源）仍会 clearPair。
      try {
        if (receipts && typeof receipts.record === 'function') {
          receipts.record({
            sourceSessionId,
            targetSessionId: sessionId,
            requestId,
            sourceLabel: '参谋长会话',
          })
        }
      } catch { /* 回执登记失败不能影响已成功的创建与投递 */ }

      // 8) 可选换绑：只有首条消息被接受后才写项目册。
      let bound = false
      let bindError = ''
      let boundProject
      if (bind) {
        try {
          boundProject = projects.bindRootSession(project.id, {
            root_session_id: sessionId,
            root_session_title: title,
            ...(handoffFrom !== '' ? { handoff_from: handoffFrom } : {}),
          })
          bound = true
        } catch (error) {
          bindError = errorMessage(error)
        }
      }

      const audit = writeOutcomeAudit({
        status: bind ? (bound ? 'completed_bound' : 'completed_bind_failed') : 'completed_unbound',
        bound,
        ...(bindError !== '' ? { bind_error: bindError } : {}),
      })

      return {
        ok: true,
        created: true,
        session_id: sessionId,
        project: { id: project.id, title: project.title, path: project.path },
        workspace: {
          id: workspace.workspaceId,
          title: workspace.workspaceTitle,
          attached: workspace.workspaceId !== null,
          ...(workspace.workspaceNote ? { note: workspace.workspaceNote } : {}),
        },
        preset: cleanString(created?.agentPreset) || preset,
        title,
        renamed,
        ...(renameError !== '' ? { rename_error: renameError } : {}),
        model: selectedModel,
        delivery: {
          mode: 'queue',
          request_id: requestId,
          marker: finalText.split('\n')[0],
          text_len: Array.from(finalText).length,
          note: '首条任务书已作为普通用户消息投递；后续由新根会话按自己的权限与工具面执行',
        },
        binding: {
          requested: bind,
          bound,
          active_root_session_id: bound ? boundProject?.active_root_session_id ?? sessionId : activeRootId || null,
          ...(bound ? { root_sessions_count: boundProject?.root_sessions?.length ?? null } : {}),
          ...(bindError !== '' ? { error: bindError } : {}),
          note: bind
            ? (bound
                ? '项目册当前根会话已换绑到新会话；旧根会话标 handed_off，历史保留'
                : '会话已创建且首条任务已发出，但项目册换绑失败；请用 assistant_project update 手动换绑或重试')
            : (activeRootId
                ? '未改项目册；如需换绑当前根会话，用 bind=true 重新创建或 assistant_project update'
                : '未改项目册；首次绑定可用 assistant_project update id=... root_session_id=...'),
        },
        next_step: '用 assistant_session_read 或 assistant_session_send 跟踪新根会话；不要把它当作参谋长自己的子会话。',
        audit: audit.ok ? { file: audit.file, ok: true } : { ok: false, error: audit.error },
      }
    },
  }
}
