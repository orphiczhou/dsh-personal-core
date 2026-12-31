/**
 * assistant_project 工具：项目册登记/聚焦/更新/移除 + DSH 工作区合并展示。
 */
import { line, errorMessage, formatActivitySummary, formatProjectProgressLines } from '../format.js'
import { canonical } from '../paths.js'
import { readConfigValue } from '../config-value.js'
import { refreshProjectActivities } from '../activity.js'
import { workspacePathOf } from '../workspace-path.js'

export const TOOL_NAME = 'assistant_project'

function resolveTarget(projects, args) {
  if (typeof args.id === 'string' && args.id !== '') return projects.get(args.id)
  if (typeof args.path === 'string' && args.path !== '') return projects.get(args.path)
  return undefined
}

export function createProjectTool({ ctx, config, projects }) {
  return {
    name: TOOL_NAME,
    description:
      '参谋长项目册：登记多工作区项目（list/add/focus/update/remove/purge_empty/presets/preset_detail/refresh_activity）。' +
      'list 合并展示 DSH 工作区（未在册的标 [未登记]），每项目 3 行聚合状态/目标/下一步/当前根会话与接棒链/活跃子会话/动态缓存（不现场扫描）；' +
      '项目可绑定多条根会话：update 传 root_session_id 绑定/换绑，可选 handoff_from=当前根会话 id；旧根会话标 handed_off 并保留历史（可附 root_session_title/root_session_note）；' +
      'update 可写 short_goal（短期目标/当前焦点，≤200 字，自动记 short_goal_updated_at；传空串清除）；list/brief 在第 2 行显示，超过 24 小时未更新标 stale 提醒重填；' +
      'refresh_activity 手动刷新动态缓存（缺省整个项目册，可传 id/path 只刷一个）；' +
      'add 会创建目录并注册 DSH 工作区；' +
      'purge_empty 删除没有任何会话的空 DSH 工作区登记（不删目录/会话）；' +
      'presets 只读列出宿主 agentPresets 注册表（诊断用）；preset_detail 查看单个预设的解析结果；' +
      'focus 设激活项目（仅在参谋长工作区的新会话系统提示出现聚焦段）。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: {
          type: 'string',
          enum: ['list', 'add', 'focus', 'update', 'remove', 'purge_empty', 'presets', 'preset_detail', 'refresh_activity'],
          description: '操作',
        },
        path: { type: 'string', description: '项目绝对路径（add/focus/update/remove 可用）' },
        id: { type: 'string', description: '项目 id（focus/update/remove/refresh_activity 可用；与 path 二选一）' },
        title: { type: 'string', description: '项目标题（add/update）' },
        goal: { type: 'string', description: '项目目标（update）' },
        next: { type: 'string', description: '下一步（update）' },
        status: { type: 'string', enum: ['active', 'paused', 'done', 'blocked'], description: '项目状态（update）' },
        root_session_id: { type: 'string', description: '根会话 id（add/update 绑定；update 传新 id 即换绑并追加历史，旧当前根会话标 handed_off）' },
        handoff_from: { type: 'string', description: '可选（仅 update 换绑）：必须等于当前 active_root_session_id，防换错；缺省自动对旧当前根会话标 handed_off' },
        root_session_title: { type: 'string', description: '可选（add/update 绑定根会话时）：根会话标题，缺省留空并按 id 显示' },
        root_session_note: { type: 'string', description: '可选（add/update 绑定根会话时）：备注，如「50% 接棒」；传空串可清除' },
        short_goal: { type: 'string', description: '可选（仅 update）：项目短期目标/当前焦点，≤200 字；自动写 short_goal_updated_at；传空串清除；>24h 未更新在 list/brief 标 stale' },
        include_workspaces: { type: 'boolean', description: 'list 是否合并 DSH 工作区（缺省 true）' },
        dry_run: { type: 'boolean', description: 'purge_empty 只列出将被删除的空工作区，不实际删除' },
      },
      required: ['action'],
    },
    output: {
      schema: { type: 'string' },
      render: (_args, text) => [{ type: 'text', text: String(text) }],
    },
    async execute(args, exec) {
      const action = args?.action
      if (action === 'presets') {
        const svc = (typeof ctx.get === 'function' ? ctx.get('agentPresets') : undefined) ?? ctx.agentPresets
        if (!svc || typeof svc.list !== 'function') throw new Error('agentPresets 服务不可用')
        const list = await svc.list()
        return line(
          `agentPresets（${list.length} 个）：`,
          ...list.map((p) => `- ${p.id} | ${p.name ?? ''} | order=${p.order ?? ''}`),
        )
      }
      if (action === 'preset_detail') {
        const id = typeof args.id === 'string' && args.id !== '' ? args.id : 'chief'
        const svc = (typeof ctx.get === 'function' ? ctx.get('agentPresets') : undefined) ?? ctx.agentPresets
        if (!svc || typeof svc.resolve !== 'function') throw new Error('agentPresets.resolve 不可用')
        const resolved = await svc.resolve(id)
        let text
        try {
          text = JSON.stringify(resolved, (k, v) => (typeof v === 'function' ? `[Function ${v.name || 'anonymous'}]` : v), 2)
        } catch {
          text = String(resolved)
        }
        return line(`预设 ${id} 解析：`, text.length > 6000 ? text.slice(0, 6000) + '\n…(截断)' : text)
      }
      if (action === 'list') {
        const includeWs = args.include_workspaces !== false
        let workspaces = []
        if (includeWs && typeof ctx.workspaceRegistry?.list === 'function') {
          try {
            workspaces = await ctx.workspaceRegistry.list()
          } catch (error) {
            ctx.logger?.warn?.(`[personal-core] workspaceRegistry.list 失败（按空处理）: ${errorMessage(error)}`)
          }
        }
        const rows = projects.mergeWorkspaces(workspaces, ctx.workspaceRegistry)
        const active = projects.active()
        const body = rows.map((row) => {
          if (row.workspace && !row.registered) {
            const ws = row.workspace
            return `- [未登记] ${ws.title || '(未命名工作区)'}（${workspacePathOf(ctx.workspaceRegistry, ws)}）`
          }
          const prefix = active && row.project && row.project.id === active.id ? '★ ' : '  '
          // 只读项目册里的 activity 缓存与 P0 聚合字段；绝不在 list 调用里扫描目录/会话/git。
          const activeRow = active && row.project && row.project.id === active.id
          return formatProjectProgressLines(row.project, { active: activeRow }).join('\n')
        })
        return line(
          `项目册（${rows.length} 项；★=激活；每项目 3 行：概要/目标与下一步/接棒链与动态）`,
          ...(body.length > 0 ? body : ['（空）先用 assistant_project add <绝对路径> 登记项目']),
          active ? `激活项目：${active.title}（${active.path}）` : '当前没有激活项目；用 assistant_project focus <id|path> 设定',
        )
      }

      if (action === 'refresh_activity') {
        // 手动刷新是显式动作：只统计传入的 id/path 对应项目；未传则统计整个项目册。
        let targets
        if (args.id !== undefined || args.path !== undefined) {
          const target = resolveTarget(projects, args)
          if (!target) throw new Error('找不到要刷新动态的项目：请传正确的 id 或 path（先用 assistant_project list 核对）')
          targets = [target]
        }
        const result = await refreshProjectActivities({ ctx, projects, targets })
        const rows = result.items.map((item) => {
          if (item.status === 'failed') return `- ${item.title || item.id}（${item.path}）刷新失败：${item.error}`
          if (item.status === 'skipped') return `- ${item.title || item.id}（${item.path}）已不在项目册，跳过写入`
          return `- ${item.title || item.id}（${item.path}）${formatActivitySummary(item.activity)}`
        })
        const failedRows = result.errors
          .filter((entry) => !result.items.some((item) => item.status === 'failed' && item.id === entry.id))
          .map((entry) => `- ${entry.path || '(项目册)'}：${entry.error}`)
        return line(
          result.total === 0
            ? '项目册为空，没有可刷新的项目动态。'
            : `项目动态刷新完成：成功 ${result.succeeded}，跳过 ${result.skipped}，失败 ${result.failed}（用时 ${result.duration_ms}ms）`,
          ...rows,
          ...failedRows,
          result.failed > 0 ? '失败项保持原缓存不变；可稍后重试 refresh_activity。' : '',
        )
      }

      if (action === 'add') {
        const p = args?.path
        if (typeof p !== 'string' || p === '') throw new Error('add 需要 path（项目绝对路径）')
        let created = false
        try {
          const fs = await import('node:fs')
          fs.mkdirSync(p, { recursive: true })
        } catch (error) {
          throw new Error(`创建项目目录失败：${p}（${errorMessage(error)}）`)
        }
        let wsNote = ''
        if (typeof ctx.workspaceRegistry?.create === 'function') {
          try {
            await ctx.workspaceRegistry.create(p, typeof args.title === 'string' && args.title !== '' ? args.title : undefined)
            wsNote = '；DSH 工作区已注册'
          } catch (error) {
            ctx.logger?.warn?.(`[personal-core] workspaceRegistry.create 失败（项目册继续）: ${errorMessage(error)}`)
            wsNote = '；DSH 工作区注册失败（项目册不受影响）'
          }
        } else {
          wsNote = '；workspaceRegistry 不可用，只建目录'
        }
        const result = projects.add({ path: p, title: args.title, goal: args.goal, next: args.next, status: args.status })
        if (typeof args.root_session_id === 'string' && args.root_session_id.trim() !== '') {
          projects.bindRootSession(result.project.id, {
            root_session_id: args.root_session_id,
            ...(args.handoff_from !== undefined ? { handoff_from: args.handoff_from } : {}),
            ...(args.root_session_title !== undefined ? { root_session_title: args.root_session_title } : {}),
            ...(args.root_session_note !== undefined ? { root_session_note: args.root_session_note } : {}),
          })
        }
        return result.created
          ? `已登记项目 ${result.project.id}：${result.project.title}（${result.project.path}）${wsNote}`
          : `项目已存在：${result.project.title}（${result.project.path}）id=${result.project.id}`
      }

      if (action === 'focus') {
        const target = resolveTarget(projects, args) ?? projects.active()
        if (!target) throw new Error('找不到要聚焦的项目：请传 id 或 path（可先 assistant_project list 核对）')
        const project = projects.setActive(target.id)
        return line(
          `已聚焦项目：${project.title}（${project.path}）`,
          `目标：${project.goal || '未设定'}`,
          `下一步：${project.next || '未设定'}`,
          `状态：${project.status}`,
          `聚焦段只注入参谋长工作区（${readConfigValue(config?.assistant_workspace) ?? 'D:\\DSH助理'}）的新会话；普通项目会话不注入。`,
        )
      }

      if (action === 'update') {
        const target = resolveTarget(projects, args)
        if (!target) throw new Error('找不到要更新的项目：请传 id 或 path')
        const patch = {}
        for (const k of ['title', 'goal', 'next', 'status', 'short_goal']) {
          if (args[k] !== undefined) patch[k] = args[k]
        }
        const bindsRoot = typeof args.root_session_id === 'string' && args.root_session_id.trim() !== ''
        if (typeof args.handoff_from === 'string' && args.handoff_from.trim() !== '' && !bindsRoot) {
          throw new Error('handoff_from 需要同时提供 root_session_id（新根会话 id）')
        }
        if (!bindsRoot && (args.root_session_title !== undefined || args.root_session_note !== undefined)) {
          throw new Error('root_session_title / root_session_note 需要同时提供 root_session_id')
        }
        if (!bindsRoot && Object.keys(patch).length === 0) {
          throw new Error('update 至少提供一个要更新的字段（title/goal/next/status/short_goal/root_session_id）')
        }
        let project = target
        if (Object.keys(patch).length > 0) project = projects.update(target.id, patch)
        if (bindsRoot) {
          project = projects.bindRootSession(target.id, {
            root_session_id: args.root_session_id,
            ...(args.handoff_from !== undefined ? { handoff_from: args.handoff_from } : {}),
            ...(args.root_session_title !== undefined ? { root_session_title: args.root_session_title } : {}),
            ...(args.root_session_note !== undefined ? { root_session_note: args.root_session_note } : {}),
          })
        }
        const progress = formatProjectProgressLines(project)
        const summaryParts = progress[0].split('｜').slice(1)
        return line(
          `已更新项目：${project.title}（${project.path}）`,
          ...summaryParts,
          ...progress.slice(1),
        )
      }

      if (action === 'purge_empty') {
        const registry = ctx.workspaceRegistry
        if (typeof registry?.list !== 'function' || typeof registry?.delete !== 'function') {
          throw new Error('workspaceRegistry 不可用（list/delete 缺失），不能清理空工作区')
        }
        const workspaces = await registry.list()
        const empties = workspaces.filter((ws) => Array.isArray(ws.sessionIds) && ws.sessionIds.length === 0)
        const rows = empties.map((ws) => `- ${ws.title || '(未命名)'}（${workspacePathOf(registry, ws)}）id=${ws.id}`)
        if (args?.dry_run === true) {
          return line(
            `空工作区（${empties.length} 个，dry-run 未删除）：`,
            ...(rows.length > 0 ? rows : ['（无）']),
          )
        }
        const deleted = []
        const failed = []
        for (const ws of empties) {
          try {
            await registry.delete(ws.id)
            deleted.push(`${ws.title || ws.id}（${workspacePathOf(registry, ws)}）`)
          } catch (error) {
            failed.push(`${ws.title || ws.id}: ${errorMessage(error)}`)
          }
        }
        return line(
          `已删除空工作区登记 ${deleted.length} 个（目录和会话未动）`,
          ...(deleted.length > 0 ? deleted.map((x) => `- ${x}`) : ['（没有可删除项）']),
          ...(failed.length > 0 ? ['失败：', ...failed.map((x) => `- ${x}`)] : []),
        )
      }

      if (action === 'remove') {
        const target = resolveTarget(projects, args)
        if (!target) throw new Error('找不到要移除的项目：请传 id 或 path')
        const removed = projects.remove(target.id)
        return line(
          `已从项目册移除：${removed.title}（${removed.path}）`,
          '注意：只移除册内记录——不删目录、不删 DSH 工作区、不删会话。',
        )
      }

      throw new Error(`action 非法：${String(action)}（允许 list|add|focus|update|remove|purge_empty|presets|preset_detail|refresh_activity）`)
    },
  }
}
