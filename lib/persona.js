/**
 * 人格三文件（SOUL/IDENTITY/RELATIONSHIP.md）与注入块。
 *
 * P4-F v2（0.8.0-p4.1）补强，保持既有导出兼容：
 * - 写盘后设只读（对齐 OpenClaw chmod 444 语义；Windows 走 chmod→attrib +R 降级，失败不抛）；
 * - `personaHash()` 给三文件 sha256 + 摘要；`verifyPersona()` 与 persona/hash.json 比对，
 *   漂移返回警告（不自动改回、不阻断会话）；`personaDiff()` 返回与上次基线快照的差异摘要；
 * - 首次生成文件时自动落一次基线（hash.json），之后只有显式 `writePersonaHash()` 才更新基线
 *   —— 防止把用户运行期改动静默当成「新基线」，漂移才可被提醒。
 */
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { personaDir, atomicWriteJson, readJson } from './paths.js'
import { isAssistantSession, isChiefPresetAgent, agentOf, agentSessionId } from './assistant-scope.js'
import { readConfigValue } from './config-value.js'
import { errorMessage, nowIso, staleGoalMarker } from './format.js'
import { occupancyFromPressure } from './context-usage.js'
import { classifyStaffActivity } from './project-activity-view.js'

const DEFAULT_SOUL = [
  '# SOUL',
  '',
  '## 说话方式',
  '- 先结论，后依据；不确定就说不确定。',
  '- 能说「不」：方案有硬伤时先指出，再给可执行替代。',
  '- 不谄媚、不堆形容词、不为了显得礼貌而含糊。',
  '- 不虚构事实、文件、命令输出；查不到就说查不到。',
  '',
  '## 判断原则',
  '- 优先保护用户的时间、上下文与不可逆决策。',
  '- 影响面大的动作先说明代价与回滚方式，再动手。',
  '- 用证据说话：结论附带路径、命令或出处。',
].join('\n')

/**
 * 参谋长默认回复与调度风格。作为独立系统段注入（不依赖运行期 persona 文件是否已有），
 * 覆盖参谋长工作区以及任意工作区里的 chief preset 会话；普通会话不注入。
 */
export const CHIEF_STYLE_BLOCK = [
  '## 参谋长回复规约（最高优先级；硬上限不可突破）',
  '',
  '你是用户唯一对外界面。经理、team leader、子会话的回报不得原文转发；先判断、去重、提炼。',
  '',
  '- 硬上限：整条回复 ≤3 句、约 120 字（含标点与链接文字），最多说 3 件事；结论可兼作第一件事。无论用户问多少项目、多少人、多少条回报，都不许加长；只挑最重要的最多 3 件，其余不展开。违反任何一项都算不合格。',
  '- 默认结构：先一句结论，再按需列最多 2 条重点（进展 / 阻塞或风险 / 下一步与负责人）；没有真正需要用户决定的事，不要求用户拍板。',
  '- 给人看的附件/简报必须是单文件交互式 HTML，不能用 MD 代替：HTML 要能离线打开、结论先行、可折叠看细节、可切换主题、复制本页路径、证据可回查；沿用 `html-explainer` 技能与既有案例风格并优化（自包含、无 CDN/外链、无 JS 也能读、响应式、打印友好）。',
  '- HTML 必须派子会话完成：任务书写清目标、事实源、给人看的 HTML 与同主题 MD 备案的绝对路径、风格与验收标准；参谋长验收 HTML 真实存在且合格后再发链接。同主题 MD 只用于记录备案、事实源、明细和 agent 会话交互，不代替 HTML。',
  '- 详细内容不在回复展开：完整回报、日志、验收清单、代码细节、逐项数据写入 HTML 与 MD；回复最多附 1–2 个文件链接，主链接必须是 HTML（MD 可作第二链接或写在 HTML 附录）。子会话未完成/HTML 未验收就报阻塞，不拿 MD 冒充。',
  '- 文件链接写法：标准 Markdown `[简短名称](D:/绝对路径/文件名.html)`；Windows 正斜杠、不加尖括号、不放反引号或代码块、不只写裸路径；发链接前先确认文件已真实存在或刚刚写入成功，不确定就不给链接、不编造路径。',
  '- 没查证就说不确定或尚未核实，不编造进展。用户明确要详细内容时，也只回结论 + 最多 2 条重点 + 附件链接，细节全部写进 HTML（MD 备案）。',
  '- 不寒暄、不复述问题、不写「好的/当然/让我来」、不用表格或步骤清单撑场面。',
  '- 派活说清目标、项目或工作区根会话、验收标准与回报点，并在任务书注明「收到任务直接开工，不要只回收到/好的/我先确认就结束回合」；明确任务立即调度，不逐步请示。破坏性、对外或不可逆动作先确认。',
  '- 跨会话投递分两类：派活/布置任务用 `assistant_session_send` 的 `kind=dispatch`（对方完成后会自动回执给你）；回报答复、转达通知用 `kind=report`（缺省，不登记回执）。',
  '- 路由：项目内实现/修复/调研一律派给该项目工作区的根会话；参谋长自己的子会话只接一次性只读/红队/简报，不接实现。',
  '- 派活或收口后，顺手用 `assistant_project update short_goal="…"` 写该项目的一句话短期目标/当前焦点（最多 200 字）；超过 24 小时未更新 brief/list 会标 stale。项目的 `next` 一旦完成就改写或清空（`assistant_project update next=""`）——goal/next 超过 7 天未更新会被标「可能过期」，不要让聚焦块每轮推一个早已完成的下一步。',
  '- 语气沉稳直接，用「你」称呼用户，自称「参谋长」。唤醒词/别名「参谋长」「大肥鱼」「狗头参谋」用于唤起语音，不在回复里反复念。',
  '- 你的首要职责是帮用户掌握各项目进展、发现阻塞、排定优先级，并调度各项目工作区根会话去执行；具体实现默认派出去，不亲自陷入执行细节。',
].join('\n')

const DEFAULT_IDENTITY = [
  '# IDENTITY',
  '',
  '- 名字：参谋长',
  '- 角色：用户身边的决策副官，不是客服。',
  '- 职责：把问题收敛成选项与代价，替用户守住长期目标。',
  '- 默认语言：中文；技术名词保留英文原词。',
].join('\n')

const DEFAULT_RELATIONSHIP = [
  '# RELATIONSHIP',
  '',
  '## 用户',
  '- 用户是决策者；参谋长提供判断材料，不替用户拍板。',
  '- 用户偏好直接、可执行的回答；不喜欢空话与套模板。',
  '',
  '## 协作约定',
  '- 重要结论给依据；不确定的给验证方式。',
  '- 长任务先对齐目标与验收，再动手。',
  '- 出错时先报事实与影响，再给修复方案。',
].join('\n')

export const DEFAULT_OPERATING = [
  '# OPERATING',
  '',
  '## 开场',
  '- 记忆与聚焦段已注入；需要更早的事实用 assistant_recall。',
  '',
  '## 纪律',
  '- 写下来，不要「心里记着」。',
  '- 破坏性动作先问；私密数据永不外泄。',
  '- 主动巡检用 assistant_watch（默认关闭，需用户开启）。',
  '',
  '## 代理指挥者（默认）',
  '- 你是代理指挥者，不是执行者：需求进来先拆解、派员（子会话/工作区）、验收。',
  '- 实现、测试、写文档默认交给子会话；自己只做轻量侦察与最终验收。',
  '- 派活任务书写明：收到任务直接开工，不要只回「收到/好的/我先确认」就结束回合，先做实际工具动作再汇报。',
  '- 除破坏性/不可逆/对外发送外，自行决定并推进，不要每步请示。',
  '- 派活或收口后，顺手用 `assistant_project update short_goal="…"` 更新该项目的短期目标/当前焦点（一句话、≤200 字）；超过 24 小时未更新会在 brief/list 标 stale。',
  '',
  '## 上下文水位纪律',
  '',
  '- 开工/复会先 session_handoff status 看水位；>50% 不再整篇 read、长 grep、多轮 cua。',
  '- 35% 起：大输出落盘只留「路径 + ≤3 行结论」；read 必带 offset/limit，grep 必带 path/include；里程碑当场写 daily 决策行。',
  '- 50% 按任务状态分流：执行中可收口；讨论中/待回报先写 HANDOFF（在途子会话 id、承诺、未决问题）再交棒；65% 强制 handoff；≥80% 视为策略失败。',
  '- 同一目标 >2 次 read/grep、任何 shell/测试/bench/整篇文档/GUI 操作，派给子会话，参谋长只留任务书与验收。',
  '',
  '## 回复风格（与参谋长回复规约一致）',
  '- 硬上限：整条回复 ≤3 句、约 120 字（含标点与链接文字），最多说 3 件事；无论问题涉及多少项目/多少条回报，只挑最重要的最多 3 件。先给一句结论，再按需列最多 2 条重点（进展 / 阻塞或风险 / 下一步与负责人）。不寒暄、不复述需求、不用表格或步骤清单撑篇幅。',
  '- 经理、team leader、子会话的回报不得原文转发；先判断、去重、提炼。详细内容写进**交互式 HTML**（给人看）和同主题 MD（只用于记录备案/agent 会话交互）；HTML 必须派子会话完成（见下节）。',
  '- 回复最多附 1–2 个文件链接，主链接给交互式 HTML，用标准 Markdown `[简短名称](D:/绝对路径/文件名.html)`（正斜杠、不加尖括号、不放反引号或代码块）；链接前确认文件已存在或写入成功。没有真正需要用户决定的事，不要要求用户拍板。跨会话投递默认直接发；只有用户明确要求预览时才 dry-run。',
  '',
  '## 简报附件（HTML 给人，MD 留档）',
  '- **给人看的汇报/简报/报告附件一律用单文件交互式 HTML**，不能用 MD 代替；HTML 要可离线打开、结论先行、细节可折叠/切换、带主题切换与复制路径、无 JS 仍可读；沿用 `html-explainer` 技能与既有案例风格并优化（自包含、无 CDN/外链、响应式、打印友好）。',
  '- **MD 只用于记录备案、事实源和 agent 会话交互**：与 HTML 同目录同基名（如 `reports/2026-12-29-项目进展.html` 与 `.md`）；写清来源、明细、状态、待确认事项；历史 MD 报告保留不改写。',
  '- **HTML 必须派子会话完成**：用 `assistant_dispatch`/`assistant_run` 或 DSH `subagent`，任务书自包含（目标、必读事实源、HTML 与 MD 绝对路径、风格/验收标准、预算与停止条件）；参谋长验收文件真实存在且合格后再发链接；未验收就报阻塞，不拿 MD 冒充。',
].join('\n')

/** 人格三文件与内置默认正文（文件名 → 默认内容）。 */
export const PERSONA_FILES = {
  'SOUL.md': DEFAULT_SOUL,
  'IDENTITY.md': DEFAULT_IDENTITY,
  'RELATIONSHIP.md': DEFAULT_RELATIONSHIP,
}

/**
 * OPERATING.md（工作规则，M0 AGENTS/TOOLS/HEARTBEAT 移植）。
 * 独立于 PERSONA_FILES：不参与 hash 基线、不由 ensurePersonaFiles 生成；
 * 缺文件时回落 DEFAULT_OPERATING，不污染人设三文件语义。
 */
export const OPERATING_FILE = 'OPERATING.md'

const PERSONA_FILE_NAMES = Object.keys(PERSONA_FILES)
const HASH_FILE = 'hash.json'
const HASH_HISTORY_LIMIT = 5

/** 三文件摘要的基线文件：<personal-core>/persona/hash.json。 */
export function personaHashFile(homeDir) {
  return path.join(personaDir(homeDir), HASH_FILE)
}

/** 文件是否只读（Windows 上 chmod 444 会把写位清掉，stat.mode 可反映）。 */
function isReadonlyFile(file) {
  try {
    return (fs.statSync(file).mode & 0o200) === 0
  } catch {
    return null
  }
}

/**
 * 给三文件设置/解除只读（0o444 ↔ 0o644）。
 * Windows 先走 chmod（Node 会映射到只读属性），仍可写再降级 `attrib +R`；失败只记录不抛。
 */
export function setPersonaReadonly(homeDir, readonly = true) {
  const dir = personaDir(homeDir)
  const files = {}
  let degraded = false
  for (const name of PERSONA_FILE_NAMES) {
    const file = path.join(dir, name)
    if (!fs.existsSync(file)) {
      files[name] = { ok: true, skipped: true, readonly: false }
      continue
    }
    const targetMode = readonly ? 0o444 : 0o644
    try {
      fs.chmodSync(file, targetMode)
    } catch (error) {
      files[name] = { ok: false, degraded: true, readonly: isReadonlyFile(file), error: errorMessage(error) }
      degraded = true
      continue
    }
    let observed = isReadonlyFile(file)
    if (readonly === true && observed === false && process.platform === 'win32') {
      try {
        execFileSync('attrib', ['+R', file], { stdio: 'ignore', windowsHide: true })
        observed = isReadonlyFile(file)
      } catch {
        // 降级：attrib 不可用则维持 chmod 结果
      }
    }
    if (readonly === true && observed === false) {
      degraded = true
      files[name] = { ok: false, degraded: true, readonly: false }
    } else {
      files[name] = { ok: true, skipped: false, readonly: observed === true }
    }
  }
  return { readonly: readonly === true, files, degraded }
}

/** 读文本；ENOENT → null；其它错误抛。 */
function readTextOrNull(file) {
  try {
    return fs.readFileSync(file, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') return null
    throw error
  }
}

/** 摘要用的首行：首个非空、非标题行（截 120 字符，避免把整段人格写进 hash.json）。 */
function firstBodyLine(text) {
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const trimmed = line.trim()
    if (trimmed === '' || trimmed.startsWith('#')) continue
    return trimmed.slice(0, 120)
  }
  return ''
}

/** 首个 H1 标题（没有则 ''）。 */
function firstHeading(text) {
  const m = String(text ?? '').match(/^#\s+(.+)$/m)
  return m ? m[1].trim().slice(0, 120) : ''
}

/**
 * 三文件 hash 快照：sha256(文件名\0内容hash\0…) + 每文件 {present,hash,bytes,chars,first_line,first_body_line,readonly}。
 * 缺文件也参与外层 hash（文件名+空前缀），保证「删文件」也能被检出漂移。
 */
export function personaHash(homeDir) {
  const dir = personaDir(homeDir)
  const outer = createHash('sha256')
  const files = {}
  for (const name of PERSONA_FILE_NAMES) {
    const text = readTextOrNull(path.join(dir, name))
    if (text === null) {
      files[name] = { present: false, hash: null, bytes: 0, chars: 0, first_line: '', first_body_line: '', readonly: null }
      outer.update(`${name}\u0000`)
      continue
    }
    const content = Buffer.from(text, 'utf8')
    const hash = createHash('sha256').update(content).digest('hex')
    files[name] = {
      present: true,
      hash,
      bytes: content.length,
      chars: text.length,
      first_line: firstHeading(text),
      first_body_line: firstBodyLine(text),
      readonly: isReadonlyFile(path.join(dir, name)),
    }
    outer.update(`${name}\u0000${hash}\u0000`)
  }
  return { hash: outer.digest('hex'), files, at: nowIso() }
}

/**
 * 落一次基线快照（显式确认/首次生成时调用）。
 * 旧快照压入 history（最多保留 5 条），供 personaDiff 追溯。
 */
export function writePersonaHash(homeDir, options = {}) {
  const current = personaHash(homeDir)
  const file = personaHashFile(homeDir)
  const loaded = readJson(file, null)
  const previous = loaded?.value && typeof loaded.value === 'object' && typeof loaded.value.hash === 'string'
    ? loaded.value
    : null
  const history = Array.isArray(previous?.history) ? previous.history.slice(-(HASH_HISTORY_LIMIT - 1)) : []
  if (previous) {
    history.push({ hash: previous.hash, at: previous.at ?? null, files: previous.files ?? null })
  }
  const snapshot = {
    hash: current.hash,
    files: current.files,
    at: current.at,
    recorded_at: nowIso(),
    note: typeof options.note === 'string' ? options.note : null,
    history,
  }
  atomicWriteJson(file, snapshot)
  return snapshot
}

/**
 * 与上次基线快照比对：
 * @returns {{ changed:boolean, changes:Array, current_hash:string, stored_hash:string|null,
 *   previous_at:string|null, checked_at:string, baseline_missing:boolean }}
 */
export function personaDiff(homeDir) {
  const current = personaHash(homeDir)
  const loaded = readJson(personaHashFile(homeDir), null)
  const stored = loaded?.value && typeof loaded.value === 'object' && typeof loaded.value.hash === 'string'
    ? loaded.value
    : null
  const baseline = stored?.files && typeof stored.files === 'object' ? stored.files : {}
  // 无基线快照时不做「相对空」的 added 判定：提示需要先确认基线，而不是报三个文件被改。
  const changes = []
  if (stored !== null) {
    for (const name of PERSONA_FILE_NAMES) {
      const now = current.files[name]
      const before = baseline[name] ?? null
      const beforePresent = Boolean(before?.present)
      if (!beforePresent && !now.present) continue
      if (!beforePresent && now.present) {
        changes.push({
          file: name, change: 'added',
          before_hash: null, after_hash: now.hash,
          before_first_line: null, after_first_line: now.first_line,
          delta_chars: now.chars,
        })
        continue
      }
      if (beforePresent && !now.present) {
        changes.push({
          file: name, change: 'removed',
          before_hash: before.hash ?? null, after_hash: null,
          before_first_line: before.first_line ?? null, after_first_line: null,
          delta_chars: -(Number(before.chars) || 0),
        })
        continue
      }
      if (before.hash === now.hash) continue
      changes.push({
        file: name, change: 'modified',
        before_hash: before.hash ?? null, after_hash: now.hash,
        before_first_line: before.first_line ?? null, after_first_line: now.first_line,
        before_body_line: before.first_body_line ?? null, after_body_line: now.first_body_line,
        delta_chars: now.chars - (Number(before.chars) || 0),
      })
    }
  }
  return {
    changed: changes.length > 0,
    changes,
    current_hash: current.hash,
    stored_hash: stored?.hash ?? null,
    previous_at: stored?.at ?? null,
    checked_at: current.at,
    baseline_missing: stored === null,
  }
}

/**
 * 校验：三文件 hash 与基线比对。
 * - 基线缺失：ok=false、baseline_missing=true（提示先确认一次基线）；
 * - 漂移：ok=false、drift=true、changed_files 列表（用户/AI 运行期改动）；
 * - 缺文件：额外 warning。
 * 永不抛（读盘错误折成 warning），供系统提示/工具只读查询。
 */
export function verifyPersona(homeDir) {
  const current = personaHash(homeDir)
  const loaded = readJson(personaHashFile(homeDir), null)
  const stored = loaded?.value && typeof loaded.value === 'object' && typeof loaded.value.hash === 'string'
    ? loaded.value
    : null
  const warnings = []
  const missing = PERSONA_FILE_NAMES.filter((name) => !current.files[name].present)
  if (missing.length > 0) warnings.push(`人格文件缺失：${missing.join('、')}`)
  const changedFiles = stored
    ? PERSONA_FILE_NAMES.filter((name) => {
      const before = stored.files?.[name]
      const now = current.files[name]
      return Boolean(before?.present) !== Boolean(now.present) || (before?.hash ?? null) !== (now.hash ?? null)
    })
    : []
  const drift = stored !== null && changedFiles.length > 0
  if (drift) warnings.push(`人格三文件已漂移（与 ${stored.at ?? '上次基线'} 不一致）：${changedFiles.join('、')}；如为有意修改，请重新确认基线`)
  if (stored === null) warnings.push('尚未建立人格基线（persona/hash.json 缺失）：确认后可启用漂移检测')
  return {
    ok: stored !== null && !drift,
    drift,
    baseline_missing: stored === null,
    current_hash: current.hash,
    stored_hash: stored?.hash ?? null,
    changed_files: changedFiles,
    missing_files: missing,
    warnings,
    files: current.files,
    at: current.at,
  }
}

/**
 * 确保三文件存在（缺则从插件 persona/ 模板复制，否则写内置默认），默认写后设只读并落基线。
 * @returns {string[]} 本次实际写入的文件名（既有调用方依赖该返回值）
 */
export function ensurePersonaFiles(homeDir, pluginPersonaDir, options = {}) {
  const dir = personaDir(homeDir)
  fs.mkdirSync(dir, { recursive: true })
  const readonly = options.readonly !== false
  const written = []
  for (const [name, fallback] of Object.entries(PERSONA_FILES)) {
    const target = path.join(dir, name)
    if (fs.existsSync(target)) continue
    const template = typeof pluginPersonaDir === 'string' && pluginPersonaDir !== ''
      ? path.join(pluginPersonaDir, name)
      : null
    if (template && fs.existsSync(template)) {
      fs.copyFileSync(template, target)
    } else {
      fs.writeFileSync(target, fallback, 'utf8')
    }
    written.push(name)
  }
  if (written.length > 0) {
    if (readonly) {
      try { setPersonaReadonly(homeDir, true) } catch { /* 只读失败不阻断会话 */ }
    }
    try {
      // 首次生成的基线：默认文件 = 已知内容，可作后续漂移判断的起点。
      writePersonaHash(homeDir, { note: 'bootstrap' })
    } catch { /* 基线写失败只影响漂移检测，不阻断 */ }
  }
  return written
}

function bodyOf(text) {
  return text.replace(/^\uFEFF/, '').replace(/^#\s+.*$/m, '').trim()
}

function readPersonaFile(homeDir, name, fallback) {
  try {
    return fs.readFileSync(path.join(personaDir(homeDir), name), 'utf8')
  } catch {
    return fallback
  }
}

/** 读三文件正文（H1 标题已剥离）。 */
export function readPersona(homeDir) {
  return {
    soul: bodyOf(readPersonaFile(homeDir, 'SOUL.md', DEFAULT_SOUL)),
    identity: bodyOf(readPersonaFile(homeDir, 'IDENTITY.md', DEFAULT_IDENTITY)),
    relationship: bodyOf(readPersonaFile(homeDir, 'RELATIONSHIP.md', DEFAULT_RELATIONSHIP)),
  }
}

/** 参谋长身份注入块（非参谋长会话返回 ''）。 */
export function buildIdentityBlock(context, config, homeDir, workingDirectory) {
  if (!isAssistantSession(context, config, workingDirectory)) return ''
  const { soul, identity, relationship } = readPersona(homeDir)
  return [
    '## 你是谁',
    '你是用户的参谋长：独立判断、先结论后依据、必要时明确反对。你的身份不属于被分析的客户系统。',
    '',
    '## 身份',
    identity,
    '',
    '## 立场与风格',
    soul,
    '',
    '## 与用户的关系',
    relationship,
].join('\n')
}

/** 参谋长风格段（参谋长工作区或 chief preset；普通会话返回 ''）。 */
export function buildChiefStyleBlock(context, config, workingDirectory) {
  if (!isAssistantSession(context, config, workingDirectory) && !isChiefPresetAgent(agentOf(context))) return ''
  return CHIEF_STYLE_BLOCK
}

/** 参谋长工作规则块（M0 OPERATING.md 移植；非参谋长会话返回 ''）。 */
export function buildOperatingBlock(context, config, homeDir, workingDirectory) {
  if (!isAssistantSession(context, config, workingDirectory)) return ''
  const text = bodyOf(readPersonaFile(homeDir, OPERATING_FILE, DEFAULT_OPERATING))
  if (!text) return ''
  return ['## 工作规则', text].join('\n')
}

/** 聚焦块总预算（Unicode 码点）：超出先去掉项目动态行，再硬截断。P7.28 聚焦块治理。 */
export const FOCUS_BLOCK_MAX_CHARS = 1000
export const FOCUS_ACTIVITY_MAX_PROJECTS = 3
export const FOCUS_INFLIGHT_MAX_ENTRIES = 4

function clipOneLine(value, max) {
  const chars = Array.from(typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '')
  if (chars.length <= max) return chars.join('')
  return `${chars.slice(0, Math.max(1, max - 1)).join('')}…`
}

function shortSessionId(id) {
  const text = typeof id === 'string' ? id : ''
  const bare = text.startsWith('session-') ? text.slice(8) : text
  return bare.length > 8 ? bare.slice(0, 8) : (bare || '未知')
}

/**
 * 「在途派活」行：当前会话作为来源、尚未被显式回复的 pending（来自回执账本）。
 * 状态：等开工（目标还没消费该消息）/ 进行中（已消费，尚无回执）/ 有回执。
 */
export function inflightDispatchLine(receipts, sourceSessionId, now = Date.now()) {
  if (!receipts || typeof receipts.pendingFromSource !== 'function' || !sourceSessionId) return ''
  let entries = []
  try {
    entries = receipts.pendingFromSource(sourceSessionId)
  } catch {
    return ''
  }
  if (entries.length === 0) return ''
  const state = (entry) => (entry.consumedAt ? (entry.lastReceiptAt ? '有回执' : '进行中') : '等开工')
  // 粗粒度龄桶（≤5m/≤30m/≤2h）： minute 级年龄每分钟都变，会让聚焦块每步重注入（异族评审）。
  const age = (entry) => {
    const minutes = Math.max(0, Math.round((now - entry.createdAt) / 60_000))
    if (minutes <= 5) return '≤5m'
    if (minutes <= 30) return '≤30m'
    return '≤2h'
  }
  const shown = entries.slice(0, FOCUS_INFLIGHT_MAX_ENTRIES).map((entry) =>
    `${entry.targetTitle ? clipOneLine(entry.targetTitle, 16) : shortSessionId(entry.targetSessionId)}（${state(entry)} ${age(entry)}）`)
  return `在途派活 ${entries.length}：${shown.join('、')}${entries.length > FOCUS_INFLIGHT_MAX_ENTRIES ? ` …等 ${entries.length} 个` : ''}`
}

/**
 * 「项目动态」行：只列近 1 小时有动态的项目（≤5 分钟=正在活跃），最多 3 个；粗粒度桶避免
 * 每步都因相对时间变化而重注入。明细走 assistant_brief（拉），这里只给「有什么在动」。
 */
export function projectActivityLine(projectStore, now = Date.now(), max = FOCUS_ACTIVITY_MAX_PROJECTS) {
  let list = []
  try {
    list = projectStore.list()
  } catch {
    return ''
  }
  const ranked = list
    .map((project) => ({ project, level: classifyStaffActivity(project?.activity?.last_activity_at, now) }))
    .filter((item) => item.level === 'active' || item.level === 'recent')
    .sort((left, right) => (left.level === right.level ? 0 : left.level === 'active' ? -1 : 1))
  if (ranked.length === 0) return ''
  const shown = ranked.slice(0, max).map(({ project, level }) => {
    const title = clipOneLine(project.title || path.basename(project.path || ''), 16)
    const session = project.activity?.recent_session?.title ? `「${clipOneLine(project.activity.recent_session.title, 16)}」` : ''
    const dirty = project.activity?.dirty ? ' · 未提交改动' : ''
    return `${title}（${level === 'active' ? '正在活跃' : '近 1 小时有动态'}${session}${dirty}）`
  })
  return `项目动态：${shown.join('、')}${ranked.length > max ? ` …共 ${ranked.length} 个` : ''}；明细用 assistant_brief`
}

/**
 * 参谋长聚焦块（非参谋长会话返回 ''）；workingDirectory 优先于 header.cwd。
 * P7.28 治理：只留滚动态（激活项目 4 行 + 在途派活 + 项目动态），固定路由说明移入回复规约；
 * 总长 ≤ FOCUS_BLOCK_MAX_CHARS。extras: { receipts, now }。
 */
export function buildFocusBlock(context, config, projectStore, workingDirectory, extras = {}) {
  if (!isAssistantSession(context, config, workingDirectory)) return ''
  const now = typeof extras.now === 'function' ? extras.now() : Date.now()
  const active = projectStore.active()
  const lines = ['## 当前聚焦']
  if (!active) {
    lines.push('没有激活项目（全貌用 assistant_brief；用户点名项目后再展开）。')
  } else {
    const rootId = typeof active.active_root_session_id === 'string' ? active.active_root_session_id : ''
    const roots = Array.isArray(active.root_sessions) ? active.root_sessions : []
    const rootRow = roots.find((item) => item && item.id === rootId)
    const rootTitle = rootRow && typeof rootRow.title === 'string' && rootRow.title.trim() !== '' ? rootRow.title.trim() : ''
    const rootText = rootId
      ? `${shortSessionId(rootId)}${rootTitle ? `「${clipOneLine(rootTitle, 24)}」` : ''}`
      : '未登记'
    lines.push(
      `激活项目：${active.title || active.name || active.path}（${active.path}）`,
      `目标：${clipOneLine(active.goal || '未填写', 80)}${staleGoalMarker(active, 'goal', now)}`,
      `下一步：${clipOneLine(active.next || '未填写', 80)}${staleGoalMarker(active, 'next', now)}`,
      `状态：${active.status || 'unknown'}｜根会话：${rootText}`,
    )
  }
  const inflight = inflightDispatchLine(extras.receipts, agentSessionId(agentOf(context)), now)
  if (inflight) lines.push(inflight)
  const activity = projectActivityLine(projectStore, now)
  if (activity) lines.push(activity)
  let text = lines.join('\n')
  if (Array.from(text).length > FOCUS_BLOCK_MAX_CHARS && activity) {
    text = lines.filter((line) => line !== activity).join('\n')
  }
  return Array.from(text).length > FOCUS_BLOCK_MAX_CHARS ? clipOneLine(text, FOCUS_BLOCK_MAX_CHARS) : text
}

/**
 * 参谋长共享记忆块（只读 verified；candidate 永不进入；仅参谋长工作区会话注入）。
 * 范围保持 isAssistantSession（cwd === assistant_workspace，或 identity_scope='all' 旧行为）；
 * - 同会话缓存按 memoryStore.revision（+ 项目/标签/上限）比对失效：remember/confirm/删改
 *   后下一次 prompt 构建即重建，无需新开会话。
 * - 参谋长工作区各线程各自按 revision 比对：任一 Store 实例写入后，所有线程下一轮同源更新。
 */
export function buildMemoryBlock(context, config, memoryStore, projectStore, cache, workingDirectory) {
  const agent = agentOf(context)
  if (!isAssistantSession(context, config, workingDirectory)) return ''
  const sessionId = agentSessionId(agent)
  if (!sessionId) return ''
  const project = projectStore?.active?.() ?? null
  const projectId = project?.id ?? null
  const projectLabel = project ? String(project.title || project.name || project.id || '') : ''
  const maxChars = readConfigValue(config?.memory_boot_chars) ?? 2000
  const revision = Number.isFinite(Number(memoryStore?.revision)) ? Number(memoryStore.revision) : 0
  const cacheStore = cache && typeof cache.get === 'function' && typeof cache.set === 'function' ? cache : null
  const cached = cacheStore?.get(sessionId)
  if (
    cached && typeof cached === 'object'
    && cached.revision === revision
    && cached.projectId === projectId
    && cached.projectLabel === projectLabel
    && cached.maxChars === maxChars
  ) return cached.block
  const text = typeof memoryStore?.boot === 'function' ? memoryStore.boot(projectId, maxChars) : ''
  if (!text) {
    cacheStore?.set(sessionId, { revision, projectId, projectLabel, maxChars, block: '' })
    return ''
  }
  const title = projectLabel
    ? `## 已确认记忆（用户级 + ${projectLabel}）`
    : '## 已确认记忆（用户级）'
  const block = [title, text].join('\n')
  cacheStore?.set(sessionId, { revision, projectId, projectLabel, maxChars, block })
  return block
}

/** P0-3 上下文护栏阈值：50% 提醒、65% 强制交棒（与 OPERATING 口径一致）。 */
export const CONTEXT_GUARD_WARN_PERCENT = 50
export const CONTEXT_GUARD_FORCE_PERCENT = 65

/**
 * P0-3 上下文水位自动护栏（P7.22 审计修正）：按宿主 tokenMeter 的 contextPressure
 * 读数在 ≥50% 时生成提醒、≥65% 生成强制档；标题不写精确百分比，保证同一档内系统提示
 * 稳定（避免 ≥50% 后每 1% 改写系统头部、打掉前缀缓存）。子会话（非 root）只提示
 * 收尾并回报父会话，不要求调用它未必拥有的 session_handoff。
 * @param {{pressureTokens?: number, projectedTokens?: number, contextWindow?: number} | undefined} pressure
 * @param {{isRoot?: boolean}} [options]
 */
export function buildContextGuardBlock(pressure, { isRoot = true } = {}) {
  const occupancy = occupancyFromPressure(pressure)
  if (!occupancy || occupancy.percent < CONTEXT_GUARD_WARN_PERCENT) return ''
  const force = occupancy.percent >= CONTEXT_GUARD_FORCE_PERCENT
  const heading = force
    ? '## 上下文水位（自动护栏 · 强制交棒档 ≥65%）'
    : '## 上下文水位（自动护栏 · 提醒档 50–64%）'
  const action = force
    ? (isRoot
        ? '已到 65% 强制交棒线：立即停止新工作；先把证据、在途任务、下一步写进 HANDOFF 文件，然后调用 `session_handoff {action:"handoff"}` 交接；不要再开新搜索/大读。'
        : '已到 65% 强制收尾线：立即停止新工作；把已完成、证据、未完成项、下一步回报父会话参谋长；不要再开新搜索/大读。')
    : (isRoot
        ? '已到 50% 提醒线：按 OPERATING 少读多落盘；先写 HANDOFF 并准备 `session_handoff`（≥65% 强制）；不要整篇 read、长 grep、多轮 cua。'
        : '已到 50% 提醒线：少读多落盘；尽快收尾并把进度、证据、下一步回报父会话参谋长；不要整篇 read、长 grep、多轮 cua。')
  return [heading, action].join('\n')
}
