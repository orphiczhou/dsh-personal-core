import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { DEFAULT_OPERATING } from '../lib/persona.js'

// 2026-12-27 ctx-100 incident follow-up: the chief preset must carry the DSH
// built-in compaction safety net (compaction-basic + command-compact +
// tool-result-pruner), and the persona operating rules must teach the
// context-water discipline. Guards both the main tree and the bundle-v2 mirror.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (...p) => fs.readFileSync(path.join(root, ...p), 'utf8')

/** Slice of cordis.patch.yml from the preset-chief row to the next top-level row (orb-host). */
function presetChiefBlock(yml) {
  const start = yml.indexOf('- id: preset-chief')
  assert.ok(start >= 0, 'cordis.patch.yml 必须声明 preset-chief')
  const end = yml.indexOf('- id: orb-host', start)
  assert.ok(end > start, 'preset-chief 块应以 orb-host 行结束')
  return yml.slice(start, end)
}

test('chief-context-safety: chief preset 挂载 compaction 安全网（主树 + bundle-v2）', () => {
  for (const ymlPath of ['cordis.patch.yml', path.join('bundle-v2', 'cordis.patch.yml')]) {
    const block = presetChiefBlock(read(ymlPath))
    assert.ok(block.includes('id: compaction'), 'preset-chief.plugins 应含 compaction group')
    assert.ok(block.includes('name: cordis:group'), 'compaction 应为 cordis:group')
    assert.ok(block.includes("'@deepseek-ai/dsh-compaction-basic'"), '应挂 compaction-basic')
    assert.ok(block.includes("'@deepseek-ai/dsh-command-compact'"), '应挂 command-compact')
    assert.ok(block.includes("'@deepseek-ai/dsh-compaction-tool-result-pruner'"), '应挂 tool-result-pruner')
    assert.ok(block.includes('thresholdRatio: 0.7'), 'compaction-basic thresholdRatio 应为 0.7')
    assert.ok(block.includes('headroomTokens: 65536'), 'headroomTokens 应显式为 65536（1M 窗口摘要预算）')
    assert.ok(block.includes('thresholdChars: 8192'), 'pruner thresholdChars 应为 8192')
    assert.ok(block.includes('headChars: 4096'), 'pruner headChars 应为 4096')
    assert.ok(block.includes('tailChars: 1024'), 'pruner tailChars 应为 1024')
  }
})

test('chief-context-safety: 主树与 bundle-v2 的 cordis.patch.yml / persona 字节一致', () => {
  assert.equal(read('cordis.patch.yml'), read(path.join('bundle-v2', 'cordis.patch.yml')))
  assert.equal(read(path.join('persona', 'OPERATING.md')), read(path.join('bundle-v2', 'persona', 'OPERATING.md')))
  assert.equal(read(path.join('lib', 'persona.js')), read(path.join('bundle-v2', 'lib', 'persona.js')))
})

test('chief-context-safety: persona/OPERATING.md 含上下文水位纪律节', () => {
  const text = read(path.join('persona', 'OPERATING.md'))
  const start = text.indexOf('## 上下文水位纪律')
  assert.ok(start > 0, 'OPERATING.md 应有「上下文水位纪律」节')
  const section = text.slice(start)
  assert.ok(section.includes('session_handoff {action:"status"}'), '应要求开工先查水位')
  assert.ok(section.includes('offset/limit'), 'read 应带 offset/limit')
  assert.ok(section.includes('65% 强制 handoff'), '65% 应强制交棒')
  assert.ok(section.includes('>2 次 read/grep'), '重复读取/搜索应派给子会话')
  // 节长约束：从节标题到下一个 ## 之间 ≤12 行（含标题）。
  const next = section.indexOf('\n## ', 1)
  const body = next > 0 ? section.slice(0, next) : section
  const lineCount = body.replace(/\r?\n$/, '').split(/\r?\n/).length
  assert.ok(lineCount <= 12, `水位纪律节应 ≤12 行，实际 ${lineCount}`)
})

test('chief-context-safety: DEFAULT_OPERATING 回落默认也含水位纪律', () => {
  assert.ok(DEFAULT_OPERATING.includes('## 上下文水位纪律'), '缺省 OPERATING 应含水位纪律')
  assert.ok(DEFAULT_OPERATING.includes('session_handoff status'), '缺省应含查水位动作')
  assert.ok(DEFAULT_OPERATING.includes('65% 强制 handoff'), '缺省应含强制交棒线')
})

test('chief-context-safety: bundle-v2/lib/persona.js 与主树 DEFAULT_OPERATING 同步', async () => {
  const mod = await import(pathToFileURL(path.join(root, 'bundle-v2', 'lib', 'persona.js')).href)
  assert.equal(mod.DEFAULT_OPERATING, DEFAULT_OPERATING)
})
