/**
 * 参谋长提示词链（docs/52）：
 * - 硬回复规约与 OPERATING.md/默认值同口径；
 * - chief 预设不再重复 {{personal_core_identity}}，身份只经 personal-core section 注入一次；
 * - chief 预设挂 dsh-agent-instructions，工作区 AGENTS.md 才有机会进入会话；
 * - 各 prompt 段的作用域没有扩散。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  CHIEF_STYLE_BLOCK, DEFAULT_OPERATING, buildIdentityBlock, buildChiefStyleBlock, buildOperatingBlock,
} from '../lib/persona.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8')
const CONFIG = { assistant_workspace: 'D:\\DSH助理', identity_scope: 'assistant' }

function contextWith(cwd, preset) {
  return { agent: { session: { header: { id: 'prompt-chain-session', cwd, ...(preset ? { agentPreset: preset } : {}) } } } }
}

function chiefPresetBlock(yml) {
  const start = yml.indexOf('- id: preset-chief')
  const end = yml.indexOf('- id: orb-host', start)
  assert.ok(start >= 0 && end > start, 'cordis.patch.yml must declare preset-chief before orb-host')
  return yml.slice(start, end)
}

function replyStyleSection(markdown) {
  const marker = '## 回复风格（与参谋长回复规约一致）'
  const start = markdown.indexOf(marker)
  assert.ok(start >= 0, 'missing aligned reply-style section')
  const rest = markdown.slice(start + marker.length)
  const next = rest.indexOf('\n## ')
  return next >= 0 ? rest.slice(0, next) : rest
}

test('提示词硬上限：≤3 句/约 120 字、最多 3 件事、HTML 给人/MD 留档、链接可点击；禁止原文转发', () => {
  assert.equal(CHIEF_STYLE_BLOCK.startsWith('## 参谋长回复规约（最高优先级；硬上限不可突破）'), true)
  for (const marker of [
    '用户唯一对外界面', '经理、team leader、子会话的回报不得原文转发', '先判断、去重、提炼',
    '硬上限：整条回复 ≤3 句、约 120 字（含标点与链接文字）', '最多说 3 件事', '结论可兼作第一件事',
    '无论用户问多少项目、多少人、多少条回报，都不许加长', '只挑最重要的最多 3 件', '违反任何一项都算不合格',
    '先一句结论，再按需列最多 2 条重点', '进展 / 阻塞或风险 / 下一步与负责人',
    '没有真正需要用户决定的事，不要求用户拍板', '给人看的附件/简报必须是单文件交互式 HTML', '不能用 MD 代替',
    'html-explainer', 'HTML 必须派子会话完成', '参谋长验收 HTML 真实存在且合格后再发链接',
    '同主题 MD 只用于记录备案、事实源、明细和 agent 会话交互', '主链接必须是 HTML',
    '回复最多附 1–2 个文件链接', '标准 Markdown `[简短名称](D:/绝对路径/文件名.html)`', '不加尖括号',
    '不放反引号或代码块', '不只写裸路径', '发链接前先确认文件已真实存在或刚刚写入成功', '不编造路径',
    '用户明确要详细内容时，也只回结论 + 最多 2 条重点 + 附件链接', '细节全部写进 HTML（MD 备案）', '不用表格或步骤清单撑场面',
  ]) assert.ok(CHIEF_STYLE_BLOCK.includes(marker), `missing hard rule: ${marker}`)
  // 旧的宽松口径不得留在硬规约里。
  assert.equal(CHIEF_STYLE_BLOCK.includes('一句结论 + 最多 3 条重点'), false)
  assert.equal(CHIEF_STYLE_BLOCK.includes('总长 ≤3 句、约 120 字以内'), false)
  assert.equal(CHIEF_STYLE_BLOCK.includes('≤6 行'), false)
  assert.equal(CHIEF_STYLE_BLOCK.includes('≤200 字'), false)
})

test('OPERATING.md 与 DEFAULT_OPERATING 的回复风格与硬规约同口径', () => {
  const operating = read(path.join('persona', 'OPERATING.md'))
  for (const text of [operating, DEFAULT_OPERATING]) {
    const section = replyStyleSection(text)
    for (const marker of [
      '硬上限：整条回复 ≤3 句、约 120 字（含标点与链接文字）', '最多说 3 件事', '最多 3 件',
      '经理、team leader、子会话的回报不得原文转发', '详细内容写进**交互式 HTML**（给人看）和同主题 MD（只用于记录备案/agent 会话交互）',
      'HTML 必须派子会话完成（见下节）', '回复最多附 1–2 个文件链接，主链接给交互式 HTML',
      '标准 Markdown `[简短名称](D:/绝对路径/文件名.html)`', '不加尖括号', '不放反引号或代码块',
      '链接前确认文件已存在或写入成功',
    ]) {
      assert.ok(section.includes(marker), `operating reply style missing: ${marker}`)
    }
    assert.equal(section.includes('一句结论 + 最多 3 条重点'), false)
    assert.equal(section.includes('总长 ≤3 句、约 120 字；语音回复 1–2 句'), false)
    assert.equal(section.includes('≤6 行'), false)
    assert.equal(section.includes('≤200 字'), false)
  }
})

test('简报附件规范：HTML 给人、MD 留档、HTML 必须派子会话完成', () => {
  const operating = read(path.join('persona', 'OPERATING.md'))
  for (const [label, text] of [['CHIEF_STYLE_BLOCK', CHIEF_STYLE_BLOCK], ['OPERATING.md', operating], ['DEFAULT_OPERATING', DEFAULT_OPERATING]]) {
    for (const marker of ['交互式 HTML', '不能用 MD 代替', 'html-explainer', 'HTML 必须派子会话完成', '记录备案', 'agent 会话交互']) {
      assert.ok(text.includes(marker), `${label} missing HTML briefing marker: ${marker}`)
    }
    assert.ok(text.includes('[简短名称](D:/绝对路径/文件名.html)'), `${label} missing .html link format`)
  }
})

test('身份块只注入一次：chief 预设前缀不再引用 personal_core_identity，身份仍由 personal-core section 提供', () => {
  for (const rel of ['cordis.patch.yml', path.join('bundle-v2', 'cordis.patch.yml')]) {
    const block = chiefPresetBlock(read(rel))
    assert.equal(block.includes('{{personal_core_identity}}'), false, `${rel}: preset-chief must not duplicate identity`)
    assert.ok(block.includes('## 指挥官会话补充'), `${rel}: chief supplement heading preserved`)
    assert.ok(block.includes('先给结论；证据只在必要时附，最多 1–2 个路径或链接'))
  }
  const index = read('index.js')
  assert.ok(index.includes("ctx.systemPrompt.variable('personal_core_identity'"))
  assert.ok(index.includes("text: '{{personal_core_identity}}'"))
  assert.equal(index.includes('buildIdentityBlock(context, config, homeDir, workingDirectory)'), true)
})

test('chief 预设接入 DSH 原生 agent-instructions：AGENTS.md 才会自动进入会话（预算 65536）', () => {
  for (const rel of ['cordis.patch.yml', path.join('bundle-v2', 'cordis.patch.yml')]) {
    const block = chiefPresetBlock(read(rel))
    assert.ok(block.includes("name: '@deepseek-ai/dsh-agent-instructions'"), `${rel}: missing agent-instructions row`)
    assert.match(block, /id: agent-instructions[\s\S]{0,120}maxBytes:\s*65536/)
  }
})

test('风格段移到 personal-core 各段最后（skills 之后、style 8995），提高硬上限的末尾权重', () => {
  const index = read('index.js')
  assert.match(index, /SECTION_ORDERS = \{ identity: 8900, focus: 8950, operating: 8960, memory: 8970, skills: 8990, style: 8995, context_guard: 8997 \}/)
  assert.ok(index.indexOf('style: 8995') > index.indexOf('skills: 8990'))
})

test('注入面不扩散：其他工作区的 chief 只有回复规约，无身份/工作规则；助理工作区会话三块都有', () => {
  const other = contextWith('D:\\Codes\\别的项目', 'chief')
  assert.equal(buildIdentityBlock(other, CONFIG, 'C:\\no-such-home'), '')
  assert.equal(buildOperatingBlock(other, CONFIG, 'C:\\no-such-home'), '')
  assert.equal(buildChiefStyleBlock(other, CONFIG), CHIEF_STYLE_BLOCK)
  const assistant = contextWith('d:\\dsh助理', 'chief')
  assert.ok(buildIdentityBlock(assistant, CONFIG, 'C:\\no-such-home').includes('## 你是谁'))
  assert.ok(buildOperatingBlock(assistant, CONFIG, 'C:\\no-such-home').includes('## 工作规则'))
  assert.equal(buildChiefStyleBlock(assistant, CONFIG), CHIEF_STYLE_BLOCK)
  const ordinaryOther = contextWith('D:\\Codes\\别的项目', 'default')
  assert.equal(buildChiefStyleBlock(ordinaryOther, CONFIG), '')
})
