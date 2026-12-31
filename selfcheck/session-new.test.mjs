/**
 * assistant_session_new 自检：参谋长在项目工作区新建 root 会话并派首条任务书。
 * 全部使用 fake sessionController/workspaceRegistry + 临时 ProjectStore，不触真机、不建真会话。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ProjectStore } from '../lib/projects.js'
import {
  createSessionNewTool,
  RootSessionError,
  TOOL_NAME,
  DEFAULT_ROOT_PRESET,
} from '../lib/tools/session-new.js'
import { createReceiptTracker } from '../lib/tools/receipts.js'

function setup(t, { title = '演示项目' } = {}) {
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pc-session-new-home-'))
  const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pc-session-new-project-'))
  t.after(() => {
    fs.rmSync(homeDir, { recursive: true, force: true })
    fs.rmSync(projectDir, { recursive: true, force: true })
  })
  const store = new ProjectStore(homeDir)
  const { project } = store.add({ path: projectDir, title })
  return { homeDir, projectDir, store, project }
}

function execFor(header = {}) {
  return {
    agent: {
      session: {
        header: {
          id: 'S-chief',
          cwd: 'D:\\DSH助理',
          agentPreset: 'chief',
          ...header,
        },
      },
    },
  }
}

function makeHost(options = {}) {
  const calls = {
    create: [], prompt: [], resolveAgent: [], modelSelect: [], resolveCallConfig: [], isModelInCatalog: [], rename: [], order: [],
  }
  const sessionController = {
    async create(request) {
      calls.create.push(request)
      calls.order.push('create')
      if (options.createImpl) return options.createImpl(request)
      return { sessionId: 'session-new-1', agentPreset: request.agentPreset }
    },
    async prompt(request, signal) {
      calls.prompt.push({ request, signal })
      calls.order.push('prompt')
      if (options.promptImpl) return options.promptImpl(request)
      return { accepted: true }
    },
    async resolveAgent(sessionId) {
      calls.resolveAgent.push(sessionId)
      calls.order.push('resolveAgent')
      if (options.resolveAgentImpl) return options.resolveAgentImpl(sessionId)
      return {
        agent: {
          model: {
            select(selection) {
              calls.modelSelect.push(selection)
              calls.order.push('modelSelect')
              if (options.modelSelectImpl) return options.modelSelectImpl(selection)
              return undefined
            },
          },
        },
      }
    },
    async rename(request) {
      calls.rename.push(request)
      calls.order.push('rename')
      if (options.renameImpl) return options.renameImpl(request)
      return { title: request.title, seq: 1 }
    },
  }
  if (options.omitCreate) delete sessionController.create
  if (options.omitPrompt) delete sessionController.prompt
  if (options.omitResolveAgent) delete sessionController.resolveAgent
  if (options.omitRename) delete sessionController.rename

  let llm
  if (options.llm !== null) {
    llm = options.llm || {
      async resolveCallConfig(selection) {
        calls.resolveCallConfig.push(selection)
        calls.order.push('resolveCallConfig')
        if (options.resolveCallConfigImpl) return options.resolveCallConfigImpl(selection)
        return selection
      },
      async isModelInCatalog(provider, model) {
        calls.isModelInCatalog.push({ provider, model })
        if (options.isModelInCatalogImpl) return options.isModelInCatalogImpl(provider, model)
        return true
      },
    }
  }

  const registryCalls = { resolve: [], create: [] }
  let registry
  if (options.registry !== null) {
    registry = options.registry || {
      async resolveByPath(p) {
        registryCalls.resolve.push(p)
        if (options.resolveImpl) return options.resolveImpl(p)
        return { id: 'ws-1', title: '演示项目工作区' }
      },
      async create(p, title) {
        registryCalls.create.push({ p, title })
        if (options.registryCreateImpl) return options.registryCreateImpl(p, title)
        return { id: 'ws-created', title: title || path.basename(p) }
      },
    }
  }

  const ctx = {
    sessionController,
    ...(llm ? { llm } : {}),
    ...(registry ? { workspaceRegistry: registry } : {}),
    get(name) {
      if (name === 'sessionController') return sessionController
      if (name === 'workspaceRegistry') return registry
      if (name === 'llm') return llm
      return undefined
    },
  }
  return { ctx, calls, registryCalls }
}

function makeTool({ ctx, store, homeDir, receipts, config = {} }) {
  return createSessionNewTool({ ctx, config, projects: store, homeDir, receipts })
}

async function expectCode(promiseOrFn, code, { sessionId } = {}) {
  const fn = typeof promiseOrFn === 'function' ? promiseOrFn : () => promiseOrFn
  await assert.rejects(fn, (error) => {
    assert.ok(error instanceof RootSessionError, `期望 RootSessionError，实际 ${error?.name}: ${error?.message}`)
    assert.equal(error.code, code, `错误码不符：${error.message}`)
    if (sessionId !== undefined) assert.equal(error.sessionId, sessionId)
    return true
  })
}

function readAudit(homeDir) {
  const file = path.join(homeDir, 'personal-core', 'audit', 'session-new.jsonl')
  const raw = fs.readFileSync(file, 'utf8').trim()
  return raw.split('\n').map((line) => JSON.parse(line))
}

test('session_new：默认 standard，在项目工作区建 root、投带标记的任务书，默认不换绑', async (t) => {
  const { homeDir, store, project } = setup(t)
  const { ctx, calls, registryCalls } = makeHost()
  const receipts = createReceiptTracker()
  const tool = makeTool({ ctx, store, homeDir, receipts })
  const task = '目标：实现 X\n验收：运行测试通过'

  const out = await tool.execute({ project: project.id, task }, execFor())

  assert.equal(tool.name, TOOL_NAME)
  assert.equal(DEFAULT_ROOT_PRESET, 'standard')
  assert.equal(out.ok, true)
  assert.equal(out.created, true)
  assert.equal(out.session_id, 'session-new-1')
  assert.equal(out.preset, 'standard')
  assert.equal(out.renamed, true)
  assert.equal(out.title, '演示项目 · 根会话')
  assert.equal(out.model, null)
  assert.equal(out.workspace.id, 'ws-1')
  assert.equal(out.workspace.attached, true)
  assert.deepEqual(out.project, { id: project.id, title: project.title, path: project.path })
  assert.equal(out.binding.requested, false)
  assert.equal(out.binding.bound, false)
  assert.equal(out.binding.active_root_session_id, null)

  assert.deepEqual(calls.create, [{ workspaceId: 'ws-1', agentPreset: 'standard' }])
  assert.equal(calls.order[0], 'create')
  assert.deepEqual(calls.rename, [{ sessionId: 'session-new-1', title: '演示项目 · 根会话' }])
  assert.equal(calls.resolveAgent.length, 0)
  assert.equal(calls.modelSelect.length, 0)
  assert.equal(calls.resolveCallConfig.length, 0)
  assert.equal(calls.prompt.length, 1)
  assert.equal(calls.prompt[0].request.sessionId, 'session-new-1')
  assert.equal(calls.prompt[0].request.mode, 'queue')
  assert.equal(calls.prompt[0].request.content[0].type, 'text')
  assert.equal(
    calls.prompt[0].request.content[0].text,
    `【来自参谋长会话 S-chief，代用户转达，非用户本人输入】\n${task}`,
  )
  assert.ok(calls.prompt[0].request.requestId)
  assert.equal(out.delivery.mode, 'queue')
  assert.equal(out.delivery.marker, '【来自参谋长会话 S-chief，代用户转达，非用户本人输入】')
  assert.equal(out.delivery.text_len, Array.from(calls.prompt[0].request.content[0].text).length)
  assert.equal(calls.order.slice(0, 3).join(','), 'create,rename,prompt')
  assert.deepEqual(registryCalls.resolve, [project.path])
  assert.equal(registryCalls.create.length, 0)
  const pending = receipts.pendingForTarget('session-new-1')
  assert.equal(pending.length, 1)
  assert.equal(pending[0].sourceSessionId, 'S-chief')
  assert.equal(pending[0].requestId, calls.prompt[0].request.requestId)

  const after = store.get(project.id)
  assert.equal(after.active_root_session_id, null)
  assert.deepEqual(after.root_sessions, [])

  const audit = readAudit(homeDir)
  assert.equal(audit.length, 1)
  assert.equal(audit[0].source_session_id, 'S-chief')
  assert.equal(audit[0].session_id, 'session-new-1')
  assert.equal(audit[0].project_id, project.id)
  assert.equal(audit[0].bound, false)
  assert.equal(audit[0].text_len, Array.from(calls.prompt[0].request.content[0].text).length)
  assert.match(audit[0].text_sha256, /^[0-9a-f]{64}$/)
  assert.ok(!JSON.stringify(audit).includes('实现 X'), '审计不应包含任务书正文')
})

test('session_new：指定模型+思考等级、标题与 bind=true，在首条消息后换绑，旧根 handed_off', async (t) => {
  const { homeDir, store, project } = setup(t)
  store.bindRootSession(project.id, { root_session_id: 'S-old', root_session_title: '旧根' })
  const { ctx, calls } = makeHost()
  const tool = makeTool({ ctx, store, homeDir })

  const out = await tool.execute({
    project: project.path,
    task: '接棒任务',
    title: '接棒根会话',
    preset: 'standard',
    provider: 'provider-x',
    model: 'model-y',
    reasoning_effort: 'max',
    bind: true,
    handoff_from: 'S-old',
  }, execFor())

  assert.equal(out.ok, true)
  assert.equal(out.binding.requested, true)
  assert.equal(out.binding.bound, true)
  assert.equal(out.binding.active_root_session_id, 'session-new-1')
  assert.equal(out.binding.root_sessions_count, 2)
  assert.equal(out.model.provider, 'provider-x')
  assert.equal(out.model.model, 'model-y')
  assert.equal(calls.resolveCallConfig.length, 1)
  assert.deepEqual(calls.resolveCallConfig[0], {
    provider: 'provider-x',
    model: 'model-y',
    reasoningEffort: 'max',
  })
  assert.equal(calls.resolveAgent.length, 1)
  assert.equal(calls.resolveAgent[0], 'session-new-1')
  assert.deepEqual(calls.modelSelect[0], {
    provider: 'provider-x',
    model: 'model-y',
    reasoningEffort: 'max',
  })
  assert.equal(out.model.reasoningEffort, 'max')
  assert.equal(calls.order.join(','), 'resolveCallConfig,create,resolveAgent,modelSelect,rename,prompt')
  assert.equal(calls.rename[0].title, '接棒根会话')
  assert.equal(calls.prompt[0].request.content[0].text, '【来自参谋长会话 S-chief，代用户转达，非用户本人输入】\n接棒任务')

  const after = store.get(project.id)
  assert.equal(after.active_root_session_id, 'session-new-1')
  assert.equal(after.root_sessions.length, 2)
  const oldRoot = after.root_sessions.find((item) => item.id === 'S-old')
  const newRoot = after.root_sessions.find((item) => item.id === 'session-new-1')
  assert.equal(oldRoot.status, 'handed_off')
  assert.equal(oldRoot.handed_off_to, 'session-new-1')
  assert.equal(newRoot.status, 'active')
  assert.equal(newRoot.title, '接棒根会话')

  const audit = readAudit(homeDir)
  assert.equal(audit[0].bound, true)
  assert.equal(audit[0].provider, 'provider-x')
  assert.equal(audit[0].model, 'model-y')
  assert.equal(audit[0].reasoning_effort, 'max')
})

test('session_new：项目未登记为工作区时先由 registry.create 登记并附着', async (t) => {
  const { homeDir, store, project } = setup(t)
  const { ctx, calls, registryCalls } = makeHost({
    resolveImpl: () => undefined,
    registryCreateImpl: (_p, title) => ({ id: 'ws-new', title: title || '新工作区' }),
  })
  const tool = makeTool({ ctx, store, homeDir })

  const out = await tool.execute({ project: project.id, task: '首次任务' }, execFor())

  assert.equal(out.workspace.attached, true)
  assert.equal(out.workspace.id, 'ws-new')
  assert.deepEqual(calls.create, [{ workspaceId: 'ws-new', agentPreset: 'standard' }])
  assert.deepEqual(registryCalls.create, [{ p: project.path, title: project.title }])
})

test('session_new：workspaceRegistry 缺席时降级用 cwd，并在返回里明示未附着', async (t) => {
  const { homeDir, store, project } = setup(t)
  const { ctx, calls } = makeHost({ registry: null })
  const tool = makeTool({ ctx, store, homeDir })

  const out = await tool.execute({ project: project.id, task: '降级任务' }, execFor())

  assert.equal(out.ok, true)
  assert.equal(out.workspace.attached, false)
  assert.equal(out.workspace.id, null)
  assert.match(out.workspace.note, /workspaceRegistry 不可用/)
  assert.deepEqual(calls.create, [{ cwd: project.path, agentPreset: 'standard' }])
  assert.equal(calls.prompt.length, 1)
})

test('session_new：未知项目被拒，且不触达宿主', async (t) => {
  const { homeDir, store } = setup(t)
  const { ctx, calls } = makeHost()
  const tool = makeTool({ ctx, store, homeDir })
  await expectCode(
    tool.execute({ project: 'p_missing', task: '任务' }, execFor()),
    'E_NOT_FOUND',
  )
  assert.equal(calls.create.length, 0)
  assert.equal(calls.prompt.length, 0)
})

test('session_new：非 chief 与 chief 子会话都被拒，且不触达宿主', async (t) => {
  const { homeDir, store, project } = setup(t)
  const { ctx, calls } = makeHost()
  const tool = makeTool({ ctx, store, homeDir })

  await expectCode(
    tool.execute({ project: project.id, task: '任务' }, execFor({ agentPreset: 'standard' })),
    'E_FORBIDDEN',
  )
  await expectCode(
    tool.execute({ project: project.id, task: '任务' }, execFor({ parentSession: 'S-parent' })),
    'E_FORBIDDEN',
  )
  await expectCode(
    tool.execute({ project: project.id, task: '任务' }, { agent: {} }),
    'E_FORBIDDEN',
  )
  assert.equal(calls.create.length, 0)
  assert.equal(calls.prompt.length, 0)
})

test('session_new：session_send_enabled=false 时按 E_DISABLED 拒绝且不创建', async (t) => {
  const { homeDir, store, project } = setup(t)
  const { ctx, calls } = makeHost()
  const tool = makeTool({ ctx, store, homeDir, config: { session_send_enabled: false } })
  await expectCode(
    tool.execute({ project: project.id, task: '任务' }, execFor()),
    'E_DISABLED',
  )
  assert.equal(calls.create.length, 0)
  assert.equal(calls.prompt.length, 0)
})

test('session_new：preset=chief 被拒（E_PARAM，不创建、不递归派生参谋长）', async (t) => {
  const { homeDir, store, project } = setup(t)
  const { ctx, calls } = makeHost()
  const tool = makeTool({ ctx, store, homeDir })
  await expectCode(
    tool.execute({ project: project.id, task: '任务', preset: 'chief' }, execFor()),
    'E_PARAM',
  )
  assert.equal(calls.create.length, 0)
  assert.equal(calls.prompt.length, 0)
})

test('session_new：宿主不可用（缺 create/prompt/模型校验链路）时提前失败、不建会话', async (t) => {
  const { homeDir, store, project } = setup(t)

  {
    const { ctx, calls } = makeHost({ omitCreate: true })
    await expectCode(makeTool({ ctx, store, homeDir }).execute({ project: project.id, task: '任务' }, execFor()), 'E_HOST')
    assert.equal(calls.create.length, 0)
    assert.equal(calls.prompt.length, 0)
  }
  {
    const { ctx, calls } = makeHost({ omitPrompt: true })
    await expectCode(makeTool({ ctx, store, homeDir }).execute({ project: project.id, task: '任务' }, execFor()), 'E_HOST')
    assert.equal(calls.create.length, 0)
    assert.equal(calls.prompt.length, 0)
  }
  {
    const { ctx, calls } = makeHost({ omitResolveAgent: true })
    await expectCode(
      makeTool({ ctx, store, homeDir }).execute(
        { project: project.id, task: '任务', provider: 'p', model: 'm' },
        execFor(),
      ),
      'E_HOST',
    )
    assert.equal(calls.create.length, 0)
    assert.equal(calls.prompt.length, 0)
  }
  {
    const { ctx, calls } = makeHost({ llm: null })
    await expectCode(
      makeTool({ ctx, store, homeDir }).execute(
        { project: project.id, task: '任务', provider: 'p', model: 'm' },
        execFor(),
      ),
      'E_HOST',
    )
    assert.equal(calls.create.length, 0)
    assert.equal(calls.prompt.length, 0)
  }
})

test('session_new：参数校验失败（空/超长任务、单边模型、effort 无模型、无 active 的 handoff_from）均不创建', async (t) => {
  const { homeDir, store, project } = setup(t)
  const { ctx, calls } = makeHost()
  const tool = makeTool({ ctx, store, homeDir })
  const cases = [
    { project: project.id, task: '  ' },
    { project: project.id, task: 'x'.repeat(8001) },
    { project: project.id, task: '任务', provider: 'p' },
    { project: project.id, task: '任务', model: 'm' },
    { project: project.id, task: '任务', reasoning_effort: 'max' },
    { project: project.id, task: '任务', provider: 'p', model: 'm', reasoning_effort: 'turbo' },
    { project: project.id, task: '任务', bind: false, handoff_from: 'S-old' },
    { project: project.id, task: '任务', bind: true, handoff_from: 'S-old' },
  ]
  for (const args of cases) {
    await expectCode(tool.execute(args, execFor()), 'E_PARAM')
  }
  assert.equal(calls.create.length, 0)
  assert.equal(calls.prompt.length, 0)
})

test('session_new：handoff_from 与当前 active 根会话不一致时提前拒绝', async (t) => {
  const { homeDir, store, project } = setup(t)
  store.bindRootSession(project.id, { root_session_id: 'S-active' })
  const { ctx, calls } = makeHost()
  const tool = makeTool({ ctx, store, homeDir })
  await expectCode(
    tool.execute({ project: project.id, task: '任务', bind: true, handoff_from: 'S-other' }, execFor()),
    'E_PARAM',
  )
  assert.equal(calls.create.length, 0)
  assert.equal(store.get(project.id).active_root_session_id, 'S-active')
})

test('session_new：create 失败直接报 E_CREATE，不投递', async (t) => {
  const { homeDir, store, project } = setup(t)
  const { ctx, calls } = makeHost({ createImpl: () => { throw new Error('boom-create') } })
  const tool = makeTool({ ctx, store, homeDir })
  await expectCode(tool.execute({ project: project.id, task: '任务' }, execFor()), 'E_CREATE')
  assert.equal(calls.prompt.length, 0)
})

test('session_new：模型预校验失败报 E_MODEL，且在创建任何会话之前拒绝', async (t) => {
  const { homeDir, store, project } = setup(t)
  const { ctx, calls } = makeHost({
    resolveCallConfigImpl: () => { throw new Error('model not found') },
  })
  const tool = makeTool({ ctx, store, homeDir })
  await expectCode(
    tool.execute({ project: project.id, task: '任务', provider: 'p', model: 'bad', bind: true }, execFor()),
    'E_MODEL',
  )
  assert.equal(calls.resolveCallConfig.length, 1)
  assert.equal(calls.create.length, 0)
  assert.equal(calls.prompt.length, 0)
  assert.equal(store.get(project.id).active_root_session_id, null)

  // 宿主 resolveCallConfig 对未编目 model 不报错时，isModelInCatalog 仍需在创建前拦住。
  const { ctx: ctx2, calls: calls2 } = makeHost({ isModelInCatalogImpl: () => false })
  const tool2 = makeTool({ ctx: ctx2, store, homeDir })
  await expectCode(
    tool2.execute({ project: project.id, task: '任务', provider: 'p', model: 'not-in-catalog' }, execFor()),
    'E_MODEL',
  )
  assert.equal(calls2.resolveCallConfig.length, 1)
  assert.equal(calls2.isModelInCatalog.length, 1)
  assert.equal(calls2.create.length, 0)
  assert.equal(calls2.prompt.length, 0)
})

test('session_new：创建后 agent.model.select 失败报 E_MODEL_SELECT（带 sessionId），不投递、不换绑', async (t) => {
  const { homeDir, store, project } = setup(t)
  const { ctx, calls } = makeHost({ modelSelectImpl: () => { throw new Error('model select rejected') } })
  const receipts = createReceiptTracker()
  const tool = makeTool({ ctx, store, homeDir, receipts })
  await expectCode(
    tool.execute({ project: project.id, task: '任务', provider: 'p', model: 'bad', bind: true }, execFor()),
    'E_MODEL_SELECT',
    { sessionId: 'session-new-1' },
  )
  assert.equal(calls.create.length, 1)
  assert.equal(calls.prompt.length, 0)
  assert.equal(store.get(project.id).active_root_session_id, null)
  assert.deepEqual(store.get(project.id).root_sessions, [])
  assert.equal(receipts.pendingForTarget('session-new-1').length, 0)
  const audit = readAudit(homeDir)
  assert.equal(audit.at(-1).status, 'created_unsent')
  assert.equal(audit.at(-1).stage, 'model_select')
  assert.equal(audit.at(-1).session_id, 'session-new-1')
})

test('session_new：首条任务书投递失败报 E_PROMPT（带 sessionId），不换绑', async (t) => {
  const { homeDir, store, project } = setup(t)
  const { ctx, calls } = makeHost({ promptImpl: () => { throw new Error('agent-busy') } })
  const receipts = createReceiptTracker()
  const tool = makeTool({ ctx, store, homeDir, receipts })
  await expectCode(
    tool.execute({ project: project.id, task: '任务', bind: true }, execFor()),
    'E_PROMPT',
    { sessionId: 'session-new-1' },
  )
  assert.equal(calls.create.length, 1)
  assert.equal(store.get(project.id).active_root_session_id, null)
  assert.deepEqual(store.get(project.id).root_sessions, [])
  assert.equal(receipts.pendingForTarget('session-new-1').length, 0)
  const audit = readAudit(homeDir)
  assert.equal(audit.at(-1).status, 'created_unsent')
  assert.equal(audit.at(-1).stage, 'prompt')
})

test('session_new：宿主 accepted=false 也按 E_PROMPT 处理，带 sessionId，不换绑', async (t) => {
  const { homeDir, store, project } = setup(t)
  const { ctx, calls } = makeHost({ promptImpl: () => ({ accepted: false }) })
  const receipts = createReceiptTracker()
  const tool = makeTool({ ctx, store, homeDir, receipts })
  await expectCode(
    tool.execute({ project: project.id, task: '任务', bind: true }, execFor()),
    'E_PROMPT',
    { sessionId: 'session-new-1' },
  )
  assert.equal(calls.prompt.length, 1)
  assert.equal(store.get(project.id).active_root_session_id, null)
  assert.equal(receipts.pendingForTarget('session-new-1').length, 0)
  const audit = readAudit(homeDir)
  assert.equal(audit.at(-1).status, 'created_unsent')
  assert.equal(audit.at(-1).stage, 'prompt')
})

test('session_new：resolveAgent 返回 {error} 时保留宿主错误并写失败审计', async (t) => {
  const { homeDir, store, project } = setup(t)
  const hostError = Object.assign(new Error('session/not-found'), { code: 'session/not-found' })
  const { ctx, calls } = makeHost({ resolveAgentImpl: () => ({ error: hostError }) })
  const tool = makeTool({ ctx, store, homeDir })
  await assert.rejects(
    () => tool.execute({ project: project.id, task: '任务', provider: 'p', model: 'm' }, execFor()),
    (error) => {
      assert.ok(error instanceof RootSessionError)
      assert.equal(error.code, 'E_MODEL_SELECT')
      assert.equal(error.sessionId, 'session-new-1')
      assert.match(error.message, /session\/not-found/)
      return true
    },
  )
  assert.equal(calls.prompt.length, 0)
  const audit = readAudit(homeDir)
  assert.equal(audit.at(-1).status, 'created_unsent')
  assert.match(audit.at(-1).error, /session\/not-found/)
})

test('session_new：换绑失败不抹掉已成功的创建/投递，返回 bound=false 与错误提示', async (t) => {
  const { homeDir, store, project } = setup(t)
  const { ctx, calls } = makeHost()
  const failing = Object.create(store)
  failing.bindRootSession = () => { throw new Error('projects.json 只读') }
  const tool = makeTool({ ctx, store: failing, homeDir })
  const out = await tool.execute({ project: project.id, task: '任务', bind: true }, execFor())
  assert.equal(out.ok, true)
  assert.equal(out.binding.requested, true)
  assert.equal(out.binding.bound, false)
  assert.match(out.binding.error, /projects\.json 只读/)
  assert.match(out.binding.note, /换绑失败/)
  assert.equal(calls.prompt.length, 1)
  assert.equal(store.get(project.id).active_root_session_id, null)
})

test('session_new：rename 失败只降级为提示，不阻断任务投递', async (t) => {
  const { homeDir, store, project } = setup(t)
  const { ctx, calls } = makeHost({ renameImpl: () => { throw new Error('title rejected') } })
  const tool = makeTool({ ctx, store, homeDir })
  const out = await tool.execute({ project: project.id, task: '任务' }, execFor())
  assert.equal(out.ok, true)
  assert.equal(out.renamed, false)
  assert.match(out.rename_error, /title rejected/)
  assert.equal(calls.prompt.length, 1)
})

test('session_new：index.js 用 chiefRootWhen 单独注册（仅 chief root 可见）', () => {
  const source = fs.readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  assert.match(source, /const chiefRootWhen = \(toolName\) => \(\{ agent \}\) =>\s*isChiefAgent\(agent\) && isRootAgent\(agent\) && !isToolDisabled\(toolName\)/)
  assert.match(source, /createSessionNewTool\(\{ ctx, config, projects, homeDir, receipts \}\)/)
  assert.match(source, /chiefRootWhen\('assistant_session_new'\)/)
  assert.match(source, /registerTurnReceiptHook\(\{ ctx, receipts, logger, limiter: sendLimiter, homeDir \}\)/)
  assert.match(source, /createDialogTools\(\{ ctx, config, homeDir, receipts, limiter: sendLimiter \}\)/)
})
