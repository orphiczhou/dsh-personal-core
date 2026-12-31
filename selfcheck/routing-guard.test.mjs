import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  assertChiefProjectRoute,
  validateDispatchArgs,
  createDispatchTool,
  DispatchError,
} from '../lib/tools/dispatch.js'
import { createRunTool } from '../lib/tools/run.js'

test('P0-1：从参谋长工作区派项目实现任务到 project cwd 会被 E_ROUTE 拦截并指回根会话', async (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'pc-route-'))
  t.after(() => fs.rmSync(base, { recursive: true, force: true }))
  const assistantDir = path.join(base, 'assistant')
  const projectDir = path.join(base, 'project')
  fs.mkdirSync(assistantDir, { recursive: true })
  fs.mkdirSync(projectDir, { recursive: true })
  const config = {
    assistant_workspace: assistantDir,
    dispatch: {
      enabled: true, default_provider: '', default_model: '', default_reasoning_effort: 'high',
      allowed_models: [], max_depth: 2, timeout_sec: 60, allow_cwd_roots: [], require_description: false,
    },
  }
  const project = {
    id: 'p1', title: '测试项目', path: projectDir, active_root_session_id: 'session-root-1', root_sessions: [],
  }
  const projects = { list: () => [project], active: () => project }
  let started = false
  const ctx = {
    subagents: {
      async startActivation(spec) {
        started = true
        return { childId: 'child-1', name: spec.name, result: Promise.resolve('done'), dispose() {} }
      },
    },
  }
  const tool = createDispatchTool({ ctx, config, projects })
  const exec = { agent: { session: { header: { cwd: assistantDir } } } }
  await assert.rejects(
    () => tool.execute({ prompt: '请实现新功能并修复 bug', cwd: projectDir }, exec),
    (error) => {
      assert.ok(error instanceof DispatchError)
      assert.equal(error.code, 'E_ROUTE')
      assert.match(error.message, /路由错位/)
      assert.match(error.message, /session-root-1/)
      return true
    },
  )
  assert.equal(started, false, '拦截时不得启动子会话')
  // 显式声明一次性只读/简报目的才放行；项目根会话调用者不受限。
  await tool.execute({ prompt: '请实现新功能并修复 bug', cwd: projectDir, purpose: 'briefing' }, exec)
  assert.equal(started, true)
  assert.throws(() => validateDispatchArgs({ prompt: 'x', purpose: 'nope' }), (e) => e.code === 'E_PARAM')
  assertChiefProjectRoute({
    config, projects, agent: { session: { header: { cwd: projectDir } } }, cwd: projectDir,
    task: '实现新功能', toolName: 'assistant_run',
  })
  assert.throws(() => assertChiefProjectRoute({
    config, projects, agent: { session: { header: { cwd: assistantDir } } }, cwd: projectDir,
    task: '普通任务', toolName: 'assistant_run',
}), (e) => e.code === 'E_ROUTE')
})

test('P0-1 复核：无 cwd/无激活项目、cwd 改写、普通措辞都不能绕过显式 purpose', async (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'pc-route2-'))
  t.after(() => fs.rmSync(base, { recursive: true, force: true }))
  const assistantDir = path.join(base, 'assistant')
  const projectDir = path.join(base, 'project')
  fs.mkdirSync(assistantDir, { recursive: true })
  fs.mkdirSync(projectDir, { recursive: true })
  const config = {
    assistant_workspace: assistantDir,
    dispatch: {
      enabled: true, default_provider: '', default_model: '', default_reasoning_effort: 'high',
      allowed_models: [], max_depth: 2, timeout_sec: 60, allow_cwd_roots: [], require_description: false,
    },
  }
  const project = {
    id: 'p1', title: '测试项目', path: projectDir, active_root_session_id: 'session-root-1', root_sessions: [],
  }
  const projects = { list: () => [project], active: () => undefined, get: () => project }
  let started = 0
  let runStarted = 0
  const ctx = {
    subagents: {
      async startActivation(spec) {
        started += 1
        return { childId: 'child-1', name: spec.name, result: Promise.resolve('done'), dispose() {} }
      },
    },
  }
  const exec = { agent: { session: { header: { cwd: assistantDir } } } }

  // 无 cwd、无激活项目；但任务文本包含登记项目路径 → 仍须拦截。
  const dispatch = createDispatchTool({ ctx, config, projects })
  await assert.rejects(
    () => dispatch.execute({ prompt: `请修改 ${projectDir} 下的代码` }, exec),
    (error) => error.code === 'E_ROUTE',
  )
  assert.equal(started, 0)

  // 普通措辞（旧关键词表漏拦）也不能绕过：项目目标必须显式 purpose。
  await assert.rejects(
    () => dispatch.execute({ prompt: '写一个 README 脚本，顺便跑一下测试', cwd: projectDir }, exec),
    (error) => error.code === 'E_ROUTE',
  )
  assert.equal(started, 0)

  // 显式一次性用途放行（即使任务文本提到“修改”也不再用关键词误拦）。
  await dispatch.execute(
    { prompt: `只读 audit ${projectDir}，不要改文件`, purpose: 'briefing' },
    exec,
  )
  assert.equal(started, 1)

  // assistant_run 传 cwd=参谋长工作区，fallbackCwd=项目路径 → 仍拦截。
  const runCtx = {
    subagents: {
      async startActivation(spec) {
        runStarted += 1
        return { childId: 'child-2', name: spec.name, result: Promise.resolve('done'), dispose() {} }
      },
    },
  }
  const run = createRunTool({ ctx: runCtx, config, projects })
  await assert.rejects(
    () => run.execute({ project: project.id, task: '实现登录功能并修复 bug', cwd: assistantDir }, exec),
    (error) => error.code === 'E_ROUTE',
  )
  assert.equal(runStarted, 0)

  // fallbackCwd 也能识别项目；零宽字符/换措辞不会影响 purpose 规则。
  assert.throws(
    () => assertChiefProjectRoute({
      config, projects, agent: exec.agent, cwd: assistantDir, fallbackCwd: projectDir,
      task: '实\u200b现登录功能', purpose: undefined, toolName: 'assistant_run',
    }),
    (error) => error.code === 'E_ROUTE',
  )
  // 参谋长子会话不冒充项目指挥：E_ROUTE 且提示回报父会话，而不是叫它用 root-only 的 session_send。
  assert.throws(
    () => assertChiefProjectRoute({
      config, projects, agent: { session: { header: { cwd: assistantDir, parentSession: 'S-parent' } } },
      cwd: projectDir, task: '任意任务', toolName: 'assistant_dispatch',
    }),
    /父会话参谋长/,
  )
})
