/**
 * 跨会话派活的自动回执（P0-2 / docs/55）。
 *
 * 现状（docs/55 根因）：
 * - 宿主 subagent 完成通知只送达 resident direct parent；普通 root 会话的
 *   `assistant_session_send` 只是 queue/steer 一条 user 消息，不产生回到来源
 *   会话的完成回执。
 * - 本模块在 assistant_session_send 成功投递时记下 (target ← source) 待回执；
 *   目标会话在 `agent/turn-stopping`（回合结束前）时，自动把本轮最后一段
 *   assistant 文本压成一行回执，经 sessionController.prompt 发回来源会话。
 * - 来源会话若被显式回报（目标自己调用 assistant_session_send 发回来源），
 *   dialog.js 会 clearPair，避免重复回执。
 * - 由 index.js 传入 storageFile 时落盘到 personal-core/session-receipts.json（仅元数据与回执 hash，不存正文）；
 *   插件热重载/DSH 重启后仍保留 pending；未配置 storageFile 时为纯内存。
 * - 正常回合走 turn-stopping；错误回合（如 429，无 turn-stopping）由 session/event 的 turn/end 兜底。
 * - 与 assistant_session_send 共用限流器并写同一封审计（session-send.jsonl），
 *   避免系统回执绕过同目标 60s/3 条与审计红线。
 * - 回执在每次 target 的 turn 结束且待回执仍在时发送；若目标回合只是
 *   “已派子会话，等回报”，来源会先收到一条回合结束回执；子会话返回、目标
 *   完成后的回合再收到新回执。这样既覆盖中段静默，也覆盖最终结果。
 * - P7.28（2026-12-31 自动回执误投复盘，docs/66）：
 *   · 显式回报不再删除 pending，而是标记 repliedAt（TTL 内保留）：同一来源的第二次/
 *     多次回报仍被识别为回复，不会反向登记；来源再次派活时重新等待回执。
 *   · 回执只在「本回合确实消费了来源的跨会话消息」时发出；消费后的尾窗
 *     （RECEIPT_TAIL_MS）内的后续回合结束仍可回执，超过尾窗或条数上限则丢弃 pending。
 *     目标会话处理用户输入/第三方消息的回合不再把收尾文本发给无关来源。
 *   · 无法判定回合范围（没有 turn 标注、快照没有 user/message）时 fail-closed 不发；
 *     实测 live snapshotEvents() 含 user/message 与 data.turn，正常路径不会落到该分支。
 */
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID, createHash } from 'node:crypto'
import { agentSessionId } from '../assistant-scope.js'
import { personalCoreDir } from '../paths.js'

/** 待回执最长保留时间；超过则自清理（避免数月后旧任务误发回执）。 */
export const RECEIPT_TTL_MS = 120 * 60_000
/** 消费来源消息后的尾窗：此后的回合结束仍可回执（覆盖「先派子会话、稍后才有结果」）；超过则丢弃。 */
export const RECEIPT_TAIL_MS = 30 * 60_000
/** 同一 pending 最多发出的自动回执条数（噪声上限：消费回合 + 中段 + 最终 + 1 条余量）。 */
export const RECEIPT_MAX_PER_ENTRY = 4
/** 回执正文摘要上限（单行）。 */
export const RECEIPT_SNIPPET_CHARS = 300
/** 判定“纯确认/进行中”类回复的最大长度（超过则按正常文本回执）。 */
export const ACK_ONLY_MAX_CHARS = 400

const ACK_PREFIX_RE = /^(?:收到|已收到|收到任务|好的|好|明白了?|了解了?|知道了|已阅|我(?:先|来|马上|这就)(?:确认|看|查|开始|处理|安排|准备)|稍等|请稍等|正在(?:处理|确认|查看)|ok(?:ay)?|got it|sure|noted)(?=[\s，,。.!！?？、:：;；]|$)/i
const RESULT_HINT_RE = /(已完成|已修复|已通过|已交付|已写入|已创建|结论|证据|根因|结果如下|输出如下|测试通过|测试失败|PASS|FAIL|diff\s|commit|提交|文件已|路径[:：])/i

/** 是否“像纯确认/进行中”的短回复（且没有已完成/证据类结果词）。 */
export function isAcknowledgementOnlyText(text) {
  const normalized = String(text ?? '').replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/\s+/g, ' ').trim()
  if (normalized === '') return false
  if (Array.from(normalized).length > ACK_ONLY_MAX_CHARS) return false
  if (!ACK_PREFIX_RE.test(normalized)) return false
  if (RESULT_HINT_RE.test(normalized)) return false
  return true
}

/** 统计本轮 tool/call 数量（confidence 保守：无 turn 标注的旧事件也算，避免误判未开工）。 */
export function countTurnToolCalls(events, turn) {
  let count = 0
  for (const event of Array.isArray(events) ? events : []) {
    if (!event || (event.type !== 'tool/call' && event.type !== 'tool_call')) continue
    const data = event.data && typeof event.data === 'object' ? event.data : {}
    if (turn !== undefined && data.turn !== undefined && Number(data.turn) !== Number(turn)) continue
    count += 1
  }
  return count
}

/**
 * 回合结束定性：无任何工具调用且无文本 / 只回了“收到/好的/我先确认…”类确认文字 →
 * needsFollowUp=true，回执必须标“未开工/未完成（需继续跟进）”，不能当完成。
 */
export function classifyTurnProgress({ events, turn, text } = {}) {
  const value = typeof text === 'string' ? text.trim() : ''
  const toolCalls = countTurnToolCalls(events, turn)
  if (toolCalls > 0) return { toolCalls, needsFollowUp: false, reason: '' }
  if (value === '') return { toolCalls: 0, needsFollowUp: true, reason: 'no_text_no_tools' }
  if (isAcknowledgementOnlyText(value)) return { toolCalls: 0, needsFollowUp: true, reason: 'ack_only_no_tools' }
  return { toolCalls: 0, needsFollowUp: false, reason: '' }
}

function clean(value) {
  return typeof value === 'string' ? value.trim() : ''
}

function textOfContent(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  const parts = []
  for (const block of content) {
    if (block && block.type === 'text' && typeof block.text === 'string') parts.push(block.text)
  }
  return parts.join('\n')
}

function oneLine(value, max = RECEIPT_SNIPPET_CHARS) {
  const line = String(value ?? '').replace(/\s+/g, ' ').trim()
  if (line.length <= max) return line
  return `${line.slice(0, max - 1)}…`
}

function writeReceiptAudit(homeDir, entry) {
  try {
    const file = path.join(personalCoreDir(homeDir), 'audit', 'session-send.jsonl')
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.appendFileSync(file, `${JSON.stringify(entry)}\n`, 'utf8')
    return { ok: true, file }
  } catch (error) {
    return { ok: false, error: String(error?.message || error) }
  }
}

/** 内存态待回执表：target sessionId -> Map<source sessionId, entry>。 */
function textHash(value) {
  return createHash('sha256').update(String(value ?? ''), 'utf8').digest('hex')
}

export function createReceiptTracker({ now = () => Date.now(), ttlMs = RECEIPT_TTL_MS, tailMs = RECEIPT_TAIL_MS, storageFile = '' } = {}) {
  const byTarget = new Map()
  const persistFile = typeof storageFile === 'string' && storageFile !== '' ? storageFile : ''

  const save = () => {
    if (!persistFile) return
    try {
      fs.mkdirSync(path.dirname(persistFile), { recursive: true })
      const entries = []
      for (const bucket of byTarget.values()) {
        for (const entry of bucket.values()) {
          const { lastReceiptText, ...rest } = entry
          entries.push({
            ...rest,
            lastReceiptHash: entry.lastReceiptHash || (lastReceiptText ? textHash(lastReceiptText) : ''),
          })
        }
      }
      const tmp = `${persistFile}.tmp-${process.pid}-${Date.now()}`
      fs.writeFileSync(tmp, JSON.stringify({ version: 1, entries }, null, 2), 'utf8')
      fs.renameSync(tmp, persistFile)
    } catch { /* 持久化失败不阻断回执主流程 */ }
  }

  if (persistFile) {
    try {
      const parsed = JSON.parse(fs.readFileSync(persistFile, 'utf8'))
      const list = Array.isArray(parsed?.entries) ? parsed.entries : []
      const current = now()
      for (const raw of list) {
        if (!raw || typeof raw !== 'object') continue
        const target = clean(raw.targetSessionId)
        const source = clean(raw.sourceSessionId)
        if (!target || !source || target === source) continue
        const updatedAt = Number.isFinite(Number(raw.updatedAt)) ? Number(raw.updatedAt) : current
        if (current - updatedAt > ttlMs) continue
        let bucket = byTarget.get(target)
        if (!bucket) {
          bucket = new Map()
          byTarget.set(target, bucket)
        }
        bucket.set(source, {
          sourceSessionId: source,
          targetSessionId: target,
          requestId: clean(raw.requestId),
          sourceLabel: clean(raw.sourceLabel),
          createdAt: Number.isFinite(Number(raw.createdAt)) ? Number(raw.createdAt) : current,
          updatedAt,
          count: Number.isFinite(Number(raw.count)) ? Math.max(1, Number(raw.count)) : 1,
          targetTitle: typeof raw.targetTitle === 'string' ? raw.targetTitle : '',
          repliedAt: typeof raw.repliedAt === 'number' && Number.isFinite(raw.repliedAt) ? raw.repliedAt : 0,
          consumedTurn: typeof raw.consumedTurn === 'number' && Number.isFinite(raw.consumedTurn) ? raw.consumedTurn : null,
          consumedAt: typeof raw.consumedAt === 'number' && Number.isFinite(raw.consumedAt) ? raw.consumedAt : 0,
          receiptCount: typeof raw.receiptCount === 'number' && Number.isFinite(raw.receiptCount) ? raw.receiptCount : 0,
          lastReceiptText: '',
          lastReceiptHash: typeof raw.lastReceiptHash === 'string' ? raw.lastReceiptHash : '',
        })
      }
    } catch { /* 缺失/损坏的文件按空表处理 */ }
  }

  const pruneTarget = (targetSessionId) => {
    const bucket = byTarget.get(targetSessionId)
    if (!bucket) return undefined
    const current = now()
    for (const [sourceId, entry] of bucket) {
      if (current - entry.updatedAt > ttlMs) bucket.delete(sourceId)
    }
    if (bucket.size === 0) {
      byTarget.delete(targetSessionId)
      return undefined
    }
    return bucket
  }

  const noteReply = ({ targetSessionId, sourceSessionId }) => {
    const target = clean(targetSessionId)
    const source = clean(sourceSessionId)
    if (!target || !source) return false
    const bucket = pruneTarget(target)
    const entry = bucket?.get(source)
    if (!entry) return false
    entry.repliedAt = now()
    entry.consumedTurn = null
    entry.consumedAt = 0
    save()
    return true
  }

  return {
    /** 投递成功后登记待回执（同 target/source 覆盖为最新 requestId 并计数；新派活重新等待回执）。 */
    record({ sourceSessionId, targetSessionId, requestId = '', sourceLabel = '', targetTitle = '' }) {
      const target = clean(targetSessionId)
      const source = clean(sourceSessionId)
      if (!target || !source || target === source) return
      let bucket = byTarget.get(target)
      if (!bucket) {
        bucket = new Map()
        byTarget.set(target, bucket)
      }
      const current = now()
      const previous = bucket.get(source)
      bucket.set(source, {
        sourceSessionId: source,
        targetSessionId: target,
        requestId: clean(requestId) || previous?.requestId || '',
        sourceLabel: clean(sourceLabel) || previous?.sourceLabel || '',
        targetTitle: clean(targetTitle) || previous?.targetTitle || '',
        createdAt: previous?.createdAt ?? current,
        updatedAt: current,
        count: (previous?.count ?? 0) + 1,
        repliedAt: 0,
        consumedTurn: null,
        consumedAt: 0,
        receiptCount: 0,
        // 新派活重置去重基线：否则新任务的首条回执若与上个任务最后一条同文会被吞掉。
        lastReceiptText: '',
        lastReceiptHash: '',
        lastReceiptAt: 0,
      })
      save()
    },

    /**
     * 目标显式回报给来源：标记「已回复」而非删除（P7.28）。TTL 内条目保留，
     * 同一来源的第二次/多次回报仍能被识别为回复（dialog.js 据此不反向登记）；
     * pendingForTarget 不再返回它，所以不会再自动回执。返回是否存在过这对 pending。
     */
    noteReply,

    /** 旧名保留（语义同 noteReply：不再自动回执，但保留回复识别）。 */
    clearPair({ targetSessionId, sourceSessionId }) {
      return noteReply({ targetSessionId, sourceSessionId })
    },

    /** 记录「本回合消费了来源的消息」（回合级回执范围的起点）。 */
    markConsumed(targetSessionId, sourceSessionId, turn) {
      const entry = byTarget.get(clean(targetSessionId))?.get(clean(sourceSessionId))
      if (!entry) return false
      entry.consumedTurn = turn === undefined || turn === null ? null : Number(turn)
      entry.consumedAt = now()
      save()
      return true
    },

    /** 尾窗已过或回执条数到上限：该 pending 不再有意义，应丢弃。 */
    isExhausted(targetSessionId, sourceSessionId) {
      const entry = byTarget.get(clean(targetSessionId))?.get(clean(sourceSessionId))
      if (!entry) return true
      if ((entry.receiptCount ?? 0) >= RECEIPT_MAX_PER_ENTRY) return true
      return entry.consumedAt > 0 && now() - entry.consumedAt > tailMs
    },

    /** 彻底丢弃一对 pending（尾窗过期/条数上限）。 */
    drop(targetSessionId, sourceSessionId) {
      const target = clean(targetSessionId)
      const source = clean(sourceSessionId)
      if (!target || !source) return false
      const bucket = byTarget.get(target)
      if (!bucket) return false
      const removed = bucket.delete(source)
      if (bucket.size === 0) byTarget.delete(target)
      if (removed) save()
      return removed
    },

    /** 读取某目标尚未过期、且未被显式回复的待回执（不含 lastReceiptText 以避免误用）。 */
    pendingForTarget(targetSessionId) {
      const bucket = pruneTarget(clean(targetSessionId))
      if (!bucket) return []
      return [...bucket.values()].filter((entry) => !entry.repliedAt).map((entry) => ({ ...entry }))
    },

    /**
     * 某来源（通常是当前参谋长会话）尚未被回复、未过期的在途派活，按派活时间升序。
     * 供聚焦块「在途派活」行使用：让参谋长每轮看见自己在等谁（P7.28 聚焦块治理）。
     */
    pendingFromSource(sourceSessionId) {
      const source = clean(sourceSessionId)
      if (!source) return []
      const out = []
      for (const target of [...byTarget.keys()]) {
        const bucket = pruneTarget(target)
        const entry = bucket?.get(source)
        if (entry && !entry.repliedAt) out.push({ ...entry })
      }
      return out.sort((left, right) => left.createdAt - right.createdAt)
    },

    /** 记录一次已发送回执（同文去重；发送失败不调用，下一回合会重试）。 */
    markReceipt(targetSessionId, sourceSessionId, receiptText) {
      const bucket = pruneTarget(clean(targetSessionId))
      const entry = bucket?.get(clean(sourceSessionId))
      if (!entry) return false
      entry.lastReceiptText = String(receiptText ?? '')
      entry.lastReceiptHash = textHash(entry.lastReceiptText)
      entry.lastReceiptAt = now()
      entry.receiptCount = (entry.receiptCount ?? 0) + 1
      save()
      return true
    },

    size() {
      let total = 0
      for (const target of [...byTarget.keys()]) {
        const bucket = pruneTarget(target)
        if (!bucket) continue
        for (const entry of bucket.values()) if (!entry.repliedAt) total += 1
      }
      return total
    },
  }
}

/** 取指定 turn 最后一条非空 assistant 文本（事件为 session snapshot 的原始事件）。 */
export function lastAssistantTextForTurn(events, turn) {
  let last = ''
  for (const event of Array.isArray(events) ? events : []) {
    if (!event || event.type !== 'assistant/message') continue
    const data = event.data && typeof event.data === 'object' ? event.data : {}
    if (turn !== undefined && data.turn !== undefined && Number(data.turn) !== Number(turn)) continue
    const text = textOfContent(data.message?.content ?? data.content)
    if (text.trim() !== '') last = text
  }
  return last
}

/** 自动回执文本（单行；明确标为系统通知，不冒充用户消息）。 */
export function formatReceiptText({ targetSessionId, targetTitle = '', text = '', needsFollowUp = false, reason = '' }) {
  const id = clean(targetSessionId)
  const title = clean(targetTitle)
  const label = title && title !== id ? `${title}（${id}）` : id
  const body = oneLine(text)
  if (needsFollowUp) {
    const detail = reason === 'no_text_no_tools' || body === ''
      ? '本轮没有任何工具调用，也没有文本回复'
      : '本轮没有任何工具调用，只回复了确认/进行中类文字'
    return `【自动回执 · 回合结束 · 未开工/未完成（需继续跟进） · 非用户本人输入】任务会话 ${label} ${detail}，可能尚未开工或尚未完成（不要当作完成；请来源会话继续跟进）：${body || '（本轮没有文本回复）'}（这是系统自动回执，无需回复本通知）。`
  }
  return `【自动回执 · 回合结束 · 非用户本人输入】任务会话 ${label} 已结束本轮：${body || '（本轮没有文本回复）'}（系统自动回执：仅表示本回合结束，不代表任务完成或验收通过；无需回复本通知；如目标仍在等后续回合，会有新回执）。`
}

/**
 * 给来源会话发一条自动回执消息。返回 { ok, mode?, error? }，永不抛。
 * 使用与 assistant_session_send 相同的宿主 sessionController.prompt 通道，但**只走 queue**
 * （P7.28）：回执是低优先级通知，目标空闲时即时唤醒、忙时排到回合边界，不再以 steer
 * 插进目标正在运行的回合（事故中 23:41:12Z 的回执曾打断 mroute 的 turn 11）。
 */
export async function deliverReceiptToSession(ctx, sessionId, text, { signal, limiter, homeDir, originSessionId } = {}) {
  const target = clean(sessionId)
  if (!target) return { ok: false, error: '缺少来源会话 id' }
  let svc
  try {
    svc = ctx?.sessionController
    if (!svc) svc = typeof ctx?.get === 'function' ? ctx.get('sessionController') : undefined
  } catch {
    svc = undefined
  }
  if (!svc || typeof svc.prompt !== 'function') return { ok: false, error: '宿主 sessionController.prompt 不可用' }
  if (limiter && typeof limiter.check === 'function') {
    const gate = limiter.check(target)
    if (!gate?.ok) {
      return {
        ok: false,
        rateLimited: true,
        error: `自动回执被限流（目标 ${target} 已用 ${gate?.used ?? '?'}/${gate?.max ?? '?'}，约 ${gate?.retry_after_sec ?? '?'} 秒后重试）`,
      }
    }
  }
  let targetState = null
  try {
    if (typeof svc.state === 'function') targetState = await svc.state({ sessionId: target }, signal)
  } catch {
    targetState = null
  }
  const pendingInput = Array.isArray(targetState?.pendingInput) ? targetState.pendingInput : []
  // 回执只 queue：目标忙时宿主把它排到回合边界，不会打断运行中的回合。
  const mode = 'queue'
  try {
    const result = await svc.prompt({
      requestId: randomUUID(),
      sessionId: target,
      mode,
      content: [{ type: 'text', text }],
    }, signal)
    if (result && typeof result === 'object' && result.accepted === false) {
      return { ok: false, error: '宿主拒绝接收自动回执（accepted=false）' }
    }
    if (limiter && typeof limiter.record === 'function') limiter.record(target)
    if (typeof homeDir === 'string' && homeDir !== '') {
      const audit = writeReceiptAudit(homeDir, {
        created_at: new Date().toISOString(),
        source_session: originSessionId ?? null,
        target_session: target,
        target_cwd: null,
        delivery_mode: 'auto-receipt',
        target_running: targetState?.running === true,
        target_pending_input: pendingInput,
        text_sha256: createHash('sha256').update(text, 'utf8').digest('hex'),
        text_len: Array.from(text).length,
        auto_receipt: true,
      })
      return audit.ok ? { ok: true, mode, audit_file: audit.file } : { ok: true, mode, audit_error: audit.error }
    }
    return { ok: true, mode }
  } catch (error) {
    return { ok: false, error: String(error?.message || error) }
  }
}

/**
 * 结束回合的事件切片（P7.28）：从最后一个「更早回合」边界（data.turn < turn 的事件，或
 * 不带 turn 的 turn/end）之后起，到快照末尾。user/message 事件不带 turn 标注，只能按
 * 位置归属。返回 null 表示无法判定（没有 turn 或快照里没有任何 turn 标注）→ 调用方
 * fail-closed 不发（宁缺勿错；来源可用 assistant_session_read 主动查）。
 */
export function turnEventSlice(events, turn) {
  const list = Array.isArray(events) ? events : []
  if (turn === undefined || turn === null || list.length === 0) return null
  const current = Number(turn)
  let boundary = -1
  let tagged = false
  for (let index = 0; index < list.length; index += 1) {
    const event = list[index]
    const data = event?.data && typeof event.data === 'object' ? event.data : {}
    const eventTurn = data.turn
    if (eventTurn !== undefined) {
      tagged = true
      if (Number(eventTurn) < current) boundary = index
    } else if (event?.type === 'turn/end') {
      boundary = index
    }
  }
  if (!tagged) return null
  return list.slice(boundary + 1)
}

/**
 * 本回合是否消费了来源会话的跨会话消息：只认首行带「【来自…代用户转达，非用户本人输入】」
 * 标记且含来源会话 id 的 user/message（assistant_session_send / session_new 都经 buildSendText）。
 * 自动回执通知（【自动回执…】）明确排除；仅在正文里「提到」某会话 id 的人类输入不算消费，
 * 避免引用回流的 id 误开回执链。
 */
export function turnConsumedFrom(turnEvents, sourceSessionId) {
  const id = clean(sourceSessionId)
  if (!id || !Array.isArray(turnEvents)) return false
  for (const event of turnEvents) {
    if (!event || event.type !== 'user/message') continue
    const data = event.data && typeof event.data === 'object' ? event.data : {}
    const kind = data.source?.kind
    if (typeof kind === 'string' && kind !== 'user') continue
    const text = textOfContent(data.content).trim()
    if (!text.startsWith('【来自')) continue
    if (text.includes(id)) return true
  }
  return false
}

/**
 * 本回合是否被「用户接管」：出现人类直接输入（source.kind=user 且文本没有跨会话标记——
 * 既不是「【来自…代用户转达】」也不是「【自动回执】」）。用户亲自接手的会话，其回合收尾
 * 是对用户说的，与任何来源的派活无关：应丢弃 pending，而不是在尾窗内继续回执。
 */
export function turnTakenOverByUser(turnEvents) {
  if (!Array.isArray(turnEvents)) return false
  for (const event of turnEvents) {
    if (!event || event.type !== 'user/message') continue
    const data = event.data && typeof event.data === 'object' ? event.data : {}
    if (data.source?.kind !== 'user') continue
    const text = textOfContent(data.content).trim()
    if (text === '' || text.startsWith('【来自') || text.startsWith('【自动回执')) continue
    return true
  }
  return false
}

/** 同一 (target, turn) 的 in-flight 守卫：turn-stopping 与 turn/end 兜底若重叠执行，只让第一个发。 */
const inflightTurns = new Map()

/**
 * turn-stopping 时扫描并发送待回执。会 await 发送（prompt 本身只做入队/接收）。
 * 返回 { targetSessionId, sent, skipped, errors, not_consumed?, dropped?, unscoped? }；永不抛给 agent loop。
 */
export async function notifyPendingReceipts({ ctx, receipts, agent, turn, logger, limiter, homeDir } = {}) {
  const targetSessionId = agentSessionId(agent)
  const summary = { targetSessionId, sent: 0, skipped: 0, errors: 0 }
  if (!targetSessionId || !receipts) return summary
  const entries = receipts.pendingForTarget(targetSessionId)
  if (entries.length === 0) return summary
  const inflightKey = `${targetSessionId}:${turn ?? '?'}`
  if (inflightTurns.has(inflightKey)) {
    summary.skipped = entries.filter((entry) => entry.sourceSessionId !== targetSessionId).length
    summary.inflight = summary.skipped
    return summary
  }
  inflightTurns.set(inflightKey, Date.now())
  try {
    return await dispatchPendingReceipts({ ctx, receipts, agent, turn, logger, limiter, homeDir, entries, summary })
  } finally {
    inflightTurns.delete(inflightKey)
    // 兜底清理：异常路径下残留的旧键（>10 分钟）不应永久阻塞。
    const cutoff = Date.now() - 10 * 60_000
    for (const [key, at] of inflightTurns) if (at < cutoff) inflightTurns.delete(key)
  }
}

async function dispatchPendingReceipts({ ctx, receipts, agent, turn, logger, limiter, homeDir, entries, summary }) {
  const targetSessionId = summary.targetSessionId
  let events = []
  try {
    events = agent?.session?.snapshotEvents?.()
      ?? ctx?.sessions?.get?.(targetSessionId)?.snapshotEvents?.()
      ?? []
  } catch {
    events = []
  }
  const text = lastAssistantTextForTurn(events, turn)
  const title = clean(agent?.session?.header?.title)
  const progress = classifyTurnProgress({ events, turn, text })
  // P7.28 回合级范围（fail-closed）：没有 turn 标注、或快照里没有 user/message 时无法判定
  // 本回合是否处理过来源消息 → 不发（宁缺勿错；来源可用 assistant_session_read 主动查）。
  // 实测 live snapshotEvents() 含 user/message 与 data.turn，正常路径不会落到这里。
  const turnEvents = events.some((event) => event?.type === 'user/message') ? turnEventSlice(events, turn) : null
  if (turnEvents === null) {
    summary.skipped = entries.filter((entry) => entry.sourceSessionId !== targetSessionId).length
    summary.unscoped = summary.skipped
    try { logger?.debug?.(`[personal-core] 自动回执无法判定回合范围，本次不发 target=${targetSessionId} turn=${turn}`) } catch { /* ignore */ }
    return summary
  }
  for (const entry of entries) {
    if (entry.sourceSessionId === targetSessionId) continue
    if (turnConsumedFrom(turnEvents, entry.sourceSessionId)) {
      receipts.markConsumed?.(targetSessionId, entry.sourceSessionId, turn)
      if (turnTakenOverByUser(turnEvents)) {
        // 混合回合（异族评审）：既处理了来源消息、又有用户直接输入——收尾文本可能是对用户说的，
        // fail-closed 本回合不发；已记 consumedAt，尾窗内后续非用户回合仍可回执，用户接管回合照旧丢弃。
        summary.skipped += 1
        summary.mixed = (summary.mixed ?? 0) + 1
        continue
      }
    } else if (!entry.consumedAt) {
      // 来源的消息还没被这个会话处理（排队中/目标未开工）：保留 pending，本回合不回执。
      summary.skipped += 1
      summary.not_consumed = (summary.not_consumed ?? 0) + 1
      continue
    } else if (turnTakenOverByUser(turnEvents)) {
      // 用户亲自接管了这个会话（人类直接输入）：回合收尾是对用户说的，与来源无关 → 丢弃 pending。
      receipts.drop?.(targetSessionId, entry.sourceSessionId)
      summary.dropped = (summary.dropped ?? 0) + 1
      summary.user_takeover = (summary.user_takeover ?? 0) + 1
      continue
    } else if (typeof receipts.isExhausted === 'function' && receipts.isExhausted(targetSessionId, entry.sourceSessionId)) {
      // 消费过来源消息，但尾窗已过/回执已到上限：后续回合与来源无关，丢弃 pending。
      receipts.drop?.(targetSessionId, entry.sourceSessionId)
      summary.dropped = (summary.dropped ?? 0) + 1
      continue
    }
    const body = formatReceiptText({
      targetSessionId,
      targetTitle: title,
      text,
      needsFollowUp: progress.needsFollowUp,
      reason: progress.reason,
    })
    if (entry.lastReceiptHash ? entry.lastReceiptHash === textHash(body) : entry.lastReceiptText === body) {
      summary.skipped += 1
      continue
    }
    const timeout = typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
      ? AbortSignal.timeout(5000)
      : undefined
    const delivered = await deliverReceiptToSession(ctx, entry.sourceSessionId, body, {
      signal: timeout,
      limiter,
      homeDir,
      originSessionId: targetSessionId,
    })
    if (delivered.ok) {
      receipts.markReceipt(targetSessionId, entry.sourceSessionId, body)
      summary.sent += 1
    } else if (delivered.rateLimited) {
      summary.skipped += 1
      try {
        logger?.debug?.(`[personal-core] ${delivered.error}`)
      } catch { /* ignore */ }
    } else {
      summary.errors += 1
      try {
        logger?.warn?.(`[personal-core] 自动回执投递失败 target=${targetSessionId} source=${entry.sourceSessionId}: ${delivered.error}`)
      } catch { /* ignore */ }
    }
  }
  return summary
}

/** 注册全局 agent/turn-stopping 回执钩子。返回 disposer（调用方用 ctx.effect 托管）。 */
export function registerTurnReceiptHook({ ctx, receipts, logger, limiter, homeDir } = {}) {
  if (typeof ctx?.on !== 'function') return undefined
  const off = ctx.on('agent/turn-stopping', async (payload) => {
    try {
      const agent = payload?.agent
      if (!agent) return
      await notifyPendingReceipts({
        ctx,
        receipts,
        agent,
        turn: payload?.turn,
        logger: logger ?? ctx?.logger,
        limiter,
        homeDir,
      })
    } catch (error) {
      try { (logger ?? ctx?.logger)?.warn?.(`[personal-core] 自动回执钩子异常（已忽略）: ${String(error?.message || error)}`) } catch { /* ignore */ }
    }
  })
  // agent/turn-stopping 只在“正常完成”的回合触发；模型 429 等错误回合只有 turn/end。
  // 用全局 session/event 的 turn/end 兜底；正常回合已发的同文回执由 lastReceiptHash 去重。
  const offTurnEnd = ctx.on('session/event', async (session, event) => {
    try {
      if (!session || !event || event.type !== 'turn/end') return
      const targetSessionId = typeof session.id === 'string' && session.id !== ''
        ? session.id
        : (typeof session.header?.id === 'string' ? session.header.id : '')
      if (!targetSessionId || !receipts) return
      if (receipts.pendingForTarget(targetSessionId).length === 0) return
      await notifyPendingReceipts({
        ctx,
        receipts,
        agent: { session },
        turn: event.data?.turn,
        logger: logger ?? ctx?.logger,
        limiter,
        homeDir,
      })
    } catch (error) {
      try { (logger ?? ctx?.logger)?.warn?.(`[personal-core] 自动回执 turn/end 兜底异常（已忽略）: ${String(error?.message || error)}`) } catch { /* ignore */ }
    }
  }, { global: true })
  return () => {
    try { off?.() } catch { /* ignore */ }
    try { offTurnEnd?.() } catch { /* ignore */ }
  }
}
