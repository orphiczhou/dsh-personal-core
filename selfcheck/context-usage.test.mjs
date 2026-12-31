import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { occupancyFromPressure, occupancyFromUsage, pressureUsageTokens } from '../lib/context-usage.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const read = (rel) => readFileSync(path.join(root, rel), 'utf8')

// Real numbers from the user's live chief session (session-9a7386f5, 2026-12-27,
// deepseek-v4.1-flash @ opencode, contextWindow 1000000): the last assistant
// usage reported inputTokens 1342 / cacheReadTokens 94720 / cacheWriteTokens 0,
// while the token-meter contextPressure projection served pressureTokens 96062
// and projectedTokens 96350. The main window showed 10%; the float showed 0.1%.
const REAL_USAGE = { inputTokens: 1342, outputTokens: 417, totalTokens: 96479, cacheReadTokens: 94720 }
const REAL_WINDOW = 1000000

test('pressureUsageTokens mirrors the token-meter pressureFrom: cache read is counted, output is not', () => {
  assert.equal(pressureUsageTokens(REAL_USAGE), 1342 + 94720)
  // outputTokens / totalTokens / reasoningTokens never join the prompt-side pressure.
  assert.equal(pressureUsageTokens({ inputTokens: 100, outputTokens: 5000, totalTokens: 5100 }), 100)
  // Missing cache buckets degrade to zero, never to undefined.
  assert.equal(pressureUsageTokens({ inputTokens: 100, outputTokens: 1 }), 100)
  assert.equal(pressureUsageTokens({ inputTokens: 100, outputTokens: 1, cacheWriteTokens: 40 }), 140)
  // The numerator requires a usable inputTokens.
  assert.equal(pressureUsageTokens(undefined), undefined)
  assert.equal(pressureUsageTokens(null), undefined)
  assert.equal(pressureUsageTokens({ outputTokens: 1 }), undefined)
  assert.equal(pressureUsageTokens({ inputTokens: Number.NaN }), undefined)
  assert.equal(pressureUsageTokens({ inputTokens: -1 }), undefined)
})

test('occupancyFromPressure: projectedTokens wins, integer percent clamped at 100 (main-window caliber)', () => {
  // The exact wire view the Web GUI ContextMeter read for the live session.
  const view = { contextWindow: REAL_WINDOW, pressureTokens: 96062, projectedTokens: 96350 }
  assert.deepEqual(occupancyFromPressure(view), { percent: 10, usedTokens: 96350, contextWindow: REAL_WINDOW })
  // Without the projection surface delta the pressure sample itself is used.
  assert.deepEqual(
    occupancyFromPressure({ contextWindow: REAL_WINDOW, pressureTokens: 96062 }),
    { percent: 10, usedTokens: 96062, contextWindow: REAL_WINDOW }
  )
  // Integer rounding, not one decimal: 9.48% rounds to 9, 9.6% to 10.
  assert.equal(occupancyFromPressure({ contextWindow: 1000000, pressureTokens: 94800 }).percent, 9)
  assert.equal(occupancyFromPressure({ contextWindow: 1000000, pressureTokens: 96062 }).percent, 10)
  // Clamped at 100 like contextOccupancy.
  assert.equal(occupancyFromPressure({ contextWindow: 1000, pressureTokens: 2500 }).percent, 100)
  assert.equal(occupancyFromPressure({ contextWindow: 1000, projectedTokens: 1234, pressureTokens: 2500 }).usedTokens, 1234)
  // Empty session: no usage sample yet → no occupancy.
  assert.equal(occupancyFromPressure({ contextWindow: REAL_WINDOW }), undefined)
  assert.equal(occupancyFromPressure(undefined), undefined)
  assert.equal(occupancyFromPressure(null), undefined)
  assert.equal(occupancyFromPressure({ pressureTokens: 100 }), undefined)
})

test('occupancyFromUsage: cache-read sessions no longer read an order of magnitude low', () => {
  // Old float caliber: (input + cacheWrite) / window → 1342/1000000 → 0.1%.
  const legacy = Math.round((REAL_USAGE.inputTokens + (REAL_USAGE.cacheWriteTokens ?? 0)) / REAL_WINDOW * 1e3) / 10
  assert.equal(legacy, 0.1)
  // Fixed degraded caliber: same numbers as the main window's pressure sample.
  const occupancy = occupancyFromUsage(REAL_USAGE, REAL_WINDOW)
  assert.deepEqual(occupancy, { percent: 10, usedTokens: 96062, contextWindow: REAL_WINDOW })
  assert.ok(occupancy.percent > legacy * 10, 'cache-read bucket dominates again')
  // Usage missing required fields degrades to "no occupancy" (meter hidden).
  assert.equal(occupancyFromUsage(undefined, REAL_WINDOW), undefined)
  assert.equal(occupancyFromUsage({ outputTokens: 5 }, REAL_WINDOW), undefined)
  assert.equal(occupancyFromUsage({ inputTokens: 100 }, undefined), undefined)
  assert.equal(occupancyFromUsage(REAL_USAGE, 0), undefined)
  assert.equal(occupancyFromUsage(REAL_USAGE, Number.NaN), undefined)
  // contextWindow fallback: the resolveModelInfo path supplies the window.
  assert.deepEqual(
    occupancyFromUsage(REAL_USAGE, 131072),
    { percent: 73, usedTokens: 96062, contextWindow: 131072 }
  )
})

test('orb host reads the contextPressure projection first and folds it through lib/context-usage', () => {
  const host = read('dist/host/index.js')
  // The projection read is the same wire view the main window subscribes to.
  assert.ok(host.includes('import { occupancyFromPressure, occupancyFromUsage } from "../../lib/context-usage.js"'))
  assert.ok(host.includes('projections.getProjections(session, ["contextPressure"]).values?.contextPressure'))
  assert.ok(host.includes('const occupancy = pressureOccupancy(ctx, session) ?? await transcriptOccupancy(ctx, session, context)'))
  // Degraded path keeps the transcript scan, now under the shared caliber.
  assert.ok(host.includes('return occupancyFromUsage(usage, contextWindow)'))
  // The legacy divergent formula is gone.
  assert.ok(!host.includes('usage.inputTokens + (usage.cacheWriteTokens ?? 0)'))
  assert.ok(!host.includes('Math.round(usedTokens / contextWindow * 1e3) / 10'))
  // bundle-v2 mirror stays byte-identical (verify-parity also asserts this).
  const mirrored = read('bundle-v2/dist/host/index.js')
  assert.equal(mirrored, host)
  const libMirror = read('bundle-v2/lib/context-usage.js')
  assert.equal(libMirror, read('lib/context-usage.js'))
})
