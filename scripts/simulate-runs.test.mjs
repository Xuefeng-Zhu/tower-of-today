import assert from 'node:assert/strict'
import {test} from 'node:test'
import {simulateRuns, summarizeRuns} from './simulate-runs.mjs'

test('average ranked runs land 6–8 blocks, with slightly harder weather days', () => {
  const days = simulateRuns({dayCount: 14, traffic: [20, 40], replicates: 1})
  const {all, calm, wind, ice, quake} = summarizeRuns(days)
  assert.ok(all.median >= 6 && all.median <= 8, `Overall median: ${all.median}`)
  for (const [weather, {median}] of Object.entries({wind, ice, quake})) {
    assert.ok(
      median >= 5 && median < calm.median,
      `${weather} median: ${median}, calm: ${calm.median}`,
    )
  }
})
