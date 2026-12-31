/**
 * assistant_brief 工具：无参完整简报（时间/激活项目/目标/下一步/项目清单/记忆统计/资源提示）。
 * 只读本插件文件，不调任何 HTTP 或其他插件工具。
 */
import { line, errorMessage, formatProjectProgressLines } from '../format.js'
import { verifyPersona } from '../persona.js'
import { isAssistantSession } from '../assistant-scope.js'

function pendingCandidatesLine(memory, stats) {
  let rows = []
  try {
    if (typeof memory?.pendingCandidates === 'function') {
      rows = memory.pendingCandidates({ limit: 5 })
    } else if (typeof memory?.all === 'function') {
      rows = memory.all()
        .filter((entry) => entry?.status === 'candidate')
        .sort((a, b) => String(b.updated_at ?? b.created_at ?? '').localeCompare(String(a.updated_at ?? a.created_at ?? '')))
        .slice(0, 5)
    }
  } catch {
    rows = []
  }
  rows = Array.isArray(rows) ? rows : []
  const count = Number.isFinite(stats?.candidate) ? stats.candidate : rows.length
  let out = `待确认记忆：${count} 条`
  if (count > 0 && rows.length > 0) {
    const items = rows.slice(0, 5).map((entry) => {
      const clean = String(entry?.text ?? '').replace(/\s+/g, ' ').trim()
      const chars = Array.from(clean)
      const summary = chars.length > 36 ? chars.slice(0, 36).join('') + '…' : clean
      return `${entry?.id || '(无id)'}「${summary}」`
    })
    out += `（最近 ${items.length} 条：${items.join('；')}）`
  }
  return out
}

export function createBriefTool({ config, projects, memory, homeDir, workingDirectory }) {
  return {
    name: 'assistant_brief',
    description:
      '拿一份参谋长状态简报：本地时间、激活项目（目标/下一步/根会话/子会话）、全部项目清单（每项目 3 行：状态/目标/下一步/当前根会话与接棒链/活跃子会话数/最近动态缓存，只读不现场扫描）、记忆统计、资源提示。无参数。' +
      '每次会话开场后建议先看一眼。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {},
    },
    output: {
      schema: { type: 'string' },
      render: (_args, text) => [{ type: 'text', text: String(text) }],
    },
    async execute(_args, exec) {
      try {
        const now = new Date()
        const local = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
        const active = projects.active()
        // 直接读项目册的静态聚合字段；brief 不触发项目动态扫描。
        const rows = projects.list().map((p) => formatProjectProgressLines(p, {
          active: Boolean(active && p.id === active.id),
          now,
        }).join('\n'))
        let stats
        try {
          stats = memory.stats()
        } catch {
          stats = { total: 0, verified: 0, candidate: 0, user: 0, project: 0, bad_lines: 0 }
        }
        // 待确认候选提示只在参谋长工作区会话显示；工具被其它工作区 chief 调用时不泄露共享记忆候选。
        const agent = exec?.agent
        const showCandidates = !agent || isAssistantSession({ agent }, config, workingDirectory)
        const pendingLine = showCandidates ? pendingCandidatesLine(memory, stats) : ''
        // P4-F 接线：人设漂移只读一行（不重写、不阻断）。
        let personaLine = '人设文件：未核验'
        try {
          if (typeof homeDir === 'string' && homeDir !== '') {
            const state = verifyPersona(homeDir)
            if (state.drift) personaLine = `人设文件：已改动（${state.changed_files?.length ?? 0} 处）`
            else if (state.baseline_missing) personaLine = '人设文件：未建立基线'
            else if (state.missing_files?.length) personaLine = `人设文件：缺失（${state.missing_files.length} 个）`
            else personaLine = '人设文件：正常'
          }
        } catch {
          /* 保持「未核验」 */
        }
        return line(
          `（assistant_brief · ${local}）`,
          ...(pendingLine !== '' ? [pendingLine] : []),
          '',
          active
            ? [
                '当前聚焦：',
                `项目：${active.title}（${active.path}）`,
                `目标：${active.goal || '未设定'}`,
                `下一步：${active.next || '未设定'}`,
                `状态：${active.status}`,
                ...formatProjectProgressLines(active, { now }).slice(2),
              ].join('\n')
            : '当前聚焦：没有激活项目；先 assistant_project list / focus。',
          '',
          `项目清单（${rows.length} 个）：`,
          ...(rows.length ? rows : ['（还没有登记任何项目）']),
          '',
          `记忆：共 ${stats.total} 条（已确认 ${stats.verified} · 候选 ${stats.candidate}；用户级 ${stats.user} · 项目级 ${stats.project}）` +
            (stats.bad_lines ? `；坏行 ${stats.bad_lines} 条已跳过` : ''),
          personaLine,
          '',
          '资源提示：派发前可查 mroute_dispatch_plan；额度可查 quota_refresh；LAN 用 lan_status 面板/工具。',
        )
      } catch (error) {
        throw new Error(`brief 生成失败：${errorMessage(error)}`)
      }
    },
  }
}
