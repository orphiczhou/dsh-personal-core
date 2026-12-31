/**
 * assistant_run / assistant_continue 工具：项目子会话派发与续聊。
 *
 * 关键纪律（任务书 §4.3）：
 * - startActivation 返回的 result 是 Promise——绝不 await（否则工具挂到任务结束）；
 *   挂 .catch(() => {}) 防 unhandled，完成通知自动回父会话。
 * - 同树走 sendMessage；跨树报 UNAUTHORIZED 时降级为 ctx.agents.resume/get + agent.followup，
 *   恢复持久化会话继续（换参谋长会话后仍能接上），同样只投递不等待。
 */
import { existsSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { line, nowIso, randomName, errorMessage } from '../format.js'
import { startChild, validateDispatchArgs, DispatchError } from './dispatch.js'
import { isRootAgent, agentSessionId } from '../assistant-scope.js'

/** 中文错误转译：可辨识的宿主错误码给可操作建议，否则原样透传。 */
function friendlySubagentError(error, action) {
  const code = error?.code || ''
  const msg = errorMessage(error)
  if (code === 'ACTIVATION_LIMIT_REACHED') {
    return `子会话容量已满（默认 8 个）：等现有子会话完成，或用 assistant_continue 续用已有子会话。原始错误：${msg}`
  }
  if (code === 'PROVIDER_NOT_FOUND' || code === 'PROVIDER_CHANGED') {
    return `子会话后端 spawn 不可用（${msg}）：检查 dsh-subagent-spawn-in-process 是否已装载。`
  }
  if (code === 'DEPTH_EXCEEDED') {
    return `超出子会话深度限制（${msg}）：请回到父会话/根会话执行 assistant_${action}。`
  }
  if (code === 'UNAUTHORIZED' || code === 'AGENT_NOT_FOUND' || code === 'NOT_RESUMABLE' || code === 'CONTINUATION_UNAVAILABLE') {
    return `无法继续该子会话：会话不存在、已归档/删除，或不可恢复。请在当前会话重新 assistant_run；` +
      `若子会话仍存在，也可回到创建它的那个参谋长会话继续。原始错误：${msg}`
  }
  return `assistant_${action} 失败：${msg}`
}

/** 跨树授权类错误：命中则走恢复会话降级（不同宿主 build 的码值/文案可能不同）。 */
function isCrossTreeError(error) {
  const code = String(error?.code || '')
  if (code === 'UNAUTHORIZED' || /unauthori[sz]ed/i.test(code)) return true
  const msg = errorMessage(error)
  return /unauthori[sz]ed/i.test(msg) ||
    /membership in the active tree/i.test(msg) ||
    /not allowed for this session/i.test(msg)
}

/** 取 ctx.agents：本插件未 inject agents，优先走宿主同进程服务目录 ctx.get('agents')。 */
function resolveAgentsService(ctx) {
  if (!ctx) return undefined
  try {
    if (typeof ctx.get === 'function') {
      const agents = ctx.get('agents')
      if (agents) return agents
    }
  } catch {
    // 忽略：继续尝试直接属性
  }
  try {
    return ctx.agents
  } catch {
    return undefined
  }
}

/** 恢复出的 Agent 按 UserMessage 投递：followup/steer 直接把消息对象放进 inbox。 */
function createContinuationMessage(text) {
  return {
    id: randomUUID(),
    role: 'user',
    content: [{ type: 'text', text }],
    source: { kind: 'user' },
  }
}

/** 向恢复出的 Agent 投递一条用户消息；只投递，不等待对方处理完。 */
function deliverToAgent(target, text) {
  const message = createContinuationMessage(text)
  if (typeof target?.followup === 'function') {
    target.followup(message)
    return 'followup'
  }
  if (typeof target?.steer === 'function') {
    target.steer(message)
    return 'steer'
  }
  throw new Error('恢复出的子会话不支持 followup/steer')
}

/**
 * 跨树授权的降级路径：恢复持久化会话（或取活 Agent），再用 followup/steer 投递。
 * 不 await 子会话完成，只投递消息并立即返回。
 */
async function continueViaResume(ctx, project, targetSession, text, exec) {
  const sessionId = targetSession.id
  const agents = resolveAgentsService(ctx)
  if (!agents || (typeof agents.resume !== 'function' && typeof agents.get !== 'function')) {
    throw new Error('无法继续该子会话：当前进程取不到 ctx.agents，无法恢复跨参谋长会话的会话；请在本会话重新 assistant_run。')
  }
  let target
  let resumeError
  if (typeof agents.resume === 'function') {
    try {
      const handle = await agents.resume({ resumeSessionId: sessionId, signal: exec?.signal })
      target = handle?.agent ?? handle
    } catch (error) {
      resumeError = error
    }
  }
  if (!target && typeof agents.get === 'function') {
    try {
      target = agents.get(sessionId)
    } catch (error) {
      resumeError = resumeError ?? error
    }
  }
  if (!target) {
    const reason = resumeError ? errorMessage(resumeError) : '会话未在恢复列表中找到'
    throw new Error(
      `无法继续该子会话：跨参谋长会话投递被拒后，恢复会话也失败（${reason}）。` +
      '请确认子会话未被归档/删除、宿主已启用 dsh-session-persistence，或在当前会话重新 assistant_run。',
    )
  }
  // P0-2 复核：跨树恢复只用于项目册登记过的子会话；未登记 UUID 必须是调用者直接下级
  // （防止任意 UUID 借 agents.resume 注入别的会话）。恢复后先校验，再投递。
  if (targetSession.unregistered) {
    const callerId = agentSessionId(exec?.agent)
    const parentId = target?.session?.header?.parentSession
    if (typeof callerId !== 'string' || callerId === '' || typeof parentId !== 'string' || parentId !== callerId) {
      throw new Error(
        '无法继续该子会话：未登记 UUID 只允许续聊当前参谋长会话直接派出的 assistant_dispatch 子会话；' +
        '跨参谋长会话请续聊项目册已登记（projects.sessions[]）的会话。',
      )
    }
  }
  const callerSessionId = agentSessionId(exec?.agent)
  const deliveryText = callerSessionId
    ? `【来自参谋长会话 ${callerSessionId}，代用户转达，非用户本人输入】\n${text}`
    : text
  let via
  try {
    via = deliverToAgent(target, deliveryText)
  } catch (error) {
    throw new Error(`无法继续该子会话：会话已恢复，但投递消息失败（${errorMessage(error)}）。请在本会话重新 assistant_run。`)
  }
  return `已通过恢复会话继续（跨参谋长会话）：消息已投递给子会话 ${targetSession.name || sessionId}（mode=${via}）；对方会在下一步处理。`
}

function resolveProject(projects, ref) {
  const project = ref ? projects.get(ref) : projects.active()
  if (!project) {
    throw new Error('当前没有激活项目，且未找到指定项目：先 assistant_project list / focus，或传 project 参数')
  }
  return project
}

/**
 * P0-2：解析要续聊的子会话。
 * sessions[] 存在时可指定 id 或唯一 name；缺省取最新登记（兼容旧 last_session_id 单槽）。
 * 旧数据无 sessions[] 时直接使用 last_session_id/last_child_name。
 */
function resolveContinueSession(project, selector) {
  const listed = Array.isArray(project.sessions)
    ? project.sessions.filter((item) => item && typeof item === 'object' && typeof item.id === 'string' && item.id !== '')
    : []
  const sessions = listed.length > 0
    ? listed
    : (typeof project.last_session_id === 'string' && project.last_session_id !== ''
        ? [{ id: project.last_session_id, name: project.last_child_name || null }]
        : [])
  const wanted = typeof selector === 'string' ? selector.trim() : ''
  if (wanted !== '') {
    const byId = sessions.filter((item) => item.id === wanted)
    if (byId.length === 1) return byId[0]
    const byName = sessions.filter((item) => typeof item.name === 'string' && item.name === wanted)
    if (byName.length === 1) return byName[0]
    if (byName.length > 1) {
      throw new Error(`子会话名 ${wanted} 对应多个会话（${byName.map((item) => item.id).join(', ')}）；请传 session 的完整 id。`)
    }
    const available = sessions.map((item) => item.name ? `${item.name}=${item.id}` : item.id).join('、')
    throw new Error(`项目「${project.title}」找不到指定子会话：${wanted}${available ? `（可用：${available}）` : ''}。先用 assistant_run 派发或核对 session。`)
  }
  const lastId = typeof project.last_session_id === 'string' && project.last_session_id !== '' ? project.last_session_id : ''
  if (lastId !== '') {
    const latest = sessions.find((item) => item.id === lastId)
    if (latest) return latest
    // 兼容旧 store/mock：sessions 未包含 last_session_id 时仍以旧单槽为目标。
    return { id: lastId, name: project.last_child_name || null }
  }
  if (sessions.length > 0) return sessions[sessions.length - 1]
  throw new Error(`项目「${project.title}」还没有执行子会话：先用 assistant_run 派发一次。`)
}

export function createRunTool({ ctx, config, projects }) {
  return {
    name: 'assistant_run',
    description:
      '参谋长派活：在项目目录里起一个执行子会话跑任务（spawn，cwd=项目路径），任务书自带项目目标/下一步与工作纪律。' +
      '项目内实现/修复/调研一律归该项目工作区根会话（用 assistant_session_send 派给根会话），不要用本工具绕过；本工具只服务一次性只读/红队/简报（传 purpose=readonly|audit|redteam|briefing）。' +
      '完成通知自动回本会话；后续用 assistant_continue 续聊。project 缺省=激活项目。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        project: { type: 'string', description: '项目 id 或路径（缺省=激活项目）' },
        task: { type: 'string', description: '任务描述（自包含：做什么、验收标准）' },
        name: { type: 'string', description: '子会话名（可选，1-32 位小写字母/数字/连字符，字母开头，不能是 lead）' },
        purpose: { type: 'string', description: '路由目的（可选）：assistant_run 从参谋长工作区调用时，项目内任务默认拒绝；确为一次性只读/红队/简报时显式传 readonly|audit|redteam|briefing；project_work 会被拒绝并指回项目根会话。' },
        description: { type: 'string', description: '子会话短标签（可选，≤200 字符）' },
        provider: { type: 'string', description: '模型 provider（可选；与 model 成对；不传继承父会话）' },
        model: { type: 'string', description: '模型 id（可选；与 provider 成对；不传继承父会话）' },
        reasoning_effort: { type: 'string', description: '思考等级 off|low|high|max（可选；仅指定模型时生效）' },
        cwd: { type: 'string', description: '工作目录（可选，缺省=项目路径；须存在且在允许根内）' },
        output_schema: { type: 'object', description: '可选 JSON schema，根必须是 object' },
      },
      required: ['task'],
    },
    output: {
      schema: { type: 'string' },
      render: (_args, text) => [{ type: 'text', text: String(text) }],
    },
    async execute(args, exec) {
      const agent = exec?.agent
      if (!agent) throw new Error('assistant_run 需要会话上下文（exec.agent 缺失）：请在模型会话中调用')
      const subagents = ctx?.subagents
      if (!subagents || typeof subagents.startActivation !== 'function') {
        throw new Error('ctx.subagents 服务不可用：assistant_run 需要装载 dsh-subagent（+ spawn provider）。')
      }
      const project = resolveProject(projects, args?.project)
      if (!existsSync(project.path)) {
        throw new Error(`项目目录不存在：${project.path}。先 assistant_project add <路径> 重新登记（add 会创建目录）。`)
      }
      const task = typeof args?.task === 'string' ? args.task.trim() : ''
      if (task === '') throw new Error('task 不能为空')
      // 与 assistant_dispatch 共用参数校验；applyDefaults=false 保留“不传继承父路由”的旧行为。
      const spec = validateDispatchArgs({ ...args, prompt: task })
      const prompt = [
        `你是项目「${project.title}」的执行子会话，不是参谋长本人。`,
        `项目路径：${project.path}`,
        `项目目标：${project.goal || '未设定'}`,
        `下一步：${project.next || '未设定'}`,
        `任务：${task}`,
        '',
        '工作纪律：',
        '1. 先读项目里与任务相关的文件，再动手；不要跨出项目目录。',
        '2. 完成后用一段话汇报：做了什么、证据（文件路径/命令输出）、剩余风险。',
        '3. 收到任务直接开工，不要只回「收到/好的/我先确认」就结束回合；先实际调用工具或执行任务，再汇报。',
        '4. 需要用户决策的，明确列出选项与代价，不要擅自做不可逆操作。',
      ].join('\n')
      let result
      try {
        result = await startChild({
          ctx,
          config,
          projects,
          exec,
          spec,
          prompt,
          label: spec.description || `project:${project.title}`,
          name: spec.name || randomName(),
          applyDefaults: false,
          fallbackCwd: project.path,
          extraRoots: [project.path],
          toolName: 'assistant_run',
        })
      } catch (error) {
        if (error instanceof DispatchError) throw error
        throw new Error(friendlySubagentError(error, 'run'))
      }
      const activation = result.activation
      const now = nowIso()
      if (typeof projects.recordRunSession === 'function') {
        projects.recordRunSession(project.id, {
          id: activation.childId,
          name: activation.name,
          createdAt: now,
          lastRunAt: now,
        })
      } else {
        projects.update(project.id, {
          last_session_id: activation.childId,
          last_child_name: activation.name,
          last_run_at: now,
        })
      }
      const routeLine = result.route
        ? `模型路由：${result.route.provider}/${result.route.model}（effort=${result.route.effort}）`
        : ''
      return line(
        `已派发到项目「${project.title}」子会话 ${activation.name}（${activation.childId}）`,
        routeLine,
        '完成通知会自动回到本会话；可用 assistant_continue 续聊。',
      )
    },
  }
}

export function createContinueTool({ ctx, config, projects }) {
  return {
    name: 'assistant_continue',
    description:
      '参谋长续聊（仅参谋长第一层 root 会话可调；子会话不注入且会被拒绝）：向该项目上一个执行子会话（assistant_run 创建）追加消息继续推进；' +
      '若指定 session 为当前参谋长直接派出的 assistant_dispatch 子会话完整 UUID（未登记在项目 sessions[] 也可，可带 session- 前缀），也直接投递。' +
      '同一棵 subagent 树内直接投递；换参谋长会话（跨树）时仅对项目册 sessions[] 登记的旧会话自动恢复后投递并带来源标记，不等待对方完成；未登记 UUID 只允许当前参谋长的直接下级。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        project: { type: 'string', description: '项目 id 或路径（缺省=激活项目）' },
        message: { type: 'string', description: '要发给子会话的消息' },
        session: { type: 'string', description: '可选：指定项目内已登记的子会话 id/唯一名称；或直接给当前参谋长直接派出的 assistant_dispatch 子会话完整 UUID（可带 session- 前缀）；未登记 UUID 仅限当前参谋长直接下级；缺省取最新派发的子会话（兼容旧行为）' },
      },
      required: ['message'],
    },
    output: {
      schema: { type: 'string' },
      render: (_args, text) => [{ type: 'text', text: String(text) }],
    },
    async execute(args, exec) {
      const agent = exec?.agent
      if (!agent) throw new Error('assistant_continue 需要会话上下文（exec.agent 缺失）：请在模型会话中调用')
      if (!isRootAgent(agent)) {
        throw new Error('assistant_continue 仅参谋长第一层（root）会话可调用；子会话不能续聊其它会话')
      }
      const subagents = ctx?.subagents
      if (!subagents || typeof subagents.sendMessage !== 'function') {
        throw new Error('ctx.subagents 服务不可用：assistant_continue 需要装载 dsh-subagent。')
      }
      const project = resolveProject(projects, args?.project)
      const message = typeof args?.message === 'string' ? args.message.trim() : ''
      if (message === '') throw new Error('message 不能为空')
      let targetSession
      let registered = true
      try {
        targetSession = resolveContinueSession(project, args?.session)
      } catch (error) {
        // P0-2：assistant_dispatch 子会话不在 projects.sessions[]；允许直接用完整 UUID 续聊。
        const rawId = typeof args?.session === 'string' ? args.session.trim() : ''
        const looksLikeSessionId = /^(?:session-)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawId)
        if (!looksLikeSessionId) throw error
        const normalizedId = rawId.startsWith('session-') ? rawId.slice('session-'.length) : rawId
        if (normalizedId !== rawId) {
          // 先去前缀再按已登记子会话解析；旧登记仍走项目册授权路径。
          try {
            targetSession = resolveContinueSession(project, normalizedId)
          } catch { /* 继续按未登记 UUID 处理 */ }
        }
        if (!targetSession) {
          targetSession = { id: normalizedId, name: rawId, unregistered: true }
          registered = false
        }
      }
      const markTouched = () => {
        if (!registered) return
        if (typeof projects.touchSession === 'function') projects.touchSession(project.id, targetSession.id)
        else projects.update(project.id, { last_run_at: nowIso() })
      }
      let messageId
      try {
        messageId = await subagents.sendMessage(agent, targetSession.id, [{ type: 'text', text: message }], { signal: exec?.signal })
      } catch (error) {
        // 跨树授权失败：恢复该项目保留的持久化会话，用 followup/steer 继续投递。
        if (!isCrossTreeError(error)) throw new Error(friendlySubagentError(error, 'continue'))
        const resumed = await continueViaResume(ctx, project, targetSession, message, exec)
        markTouched()
        return resumed
      }
      markTouched()
      return `已发送给子会话 ${targetSession.name || targetSession.id}（messageId=${messageId}）；对方会在下一步处理。`
    },
  }
}
