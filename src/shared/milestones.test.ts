import assert from 'node:assert/strict'
import {test} from 'node:test'
import {crossedMilestone, milestoneProgress} from './milestones.ts'

test('milestones trigger at their threshold and only on the first crossing', () => {
  assert.equal(crossedMilestone(149, 150), 150)
  assert.equal(crossedMilestone(149, 149), undefined)
  assert.equal(crossedMilestone(149, 151, 150), undefined)
  assert.equal(crossedMilestone(399, 410, 150), 400)
  assert.equal(crossedMilestone(799, 800, 400), 800)
  assert.equal(crossedMilestone(1500, 1499, 1500), undefined)
})

test('progress uses live height and remembers the highest milestone', () => {
  assert.deepEqual(milestoneProgress(580, 400), {
    reached: 'Rooftops',
    next: 'Clouds',
    distance: 220,
    value: 180,
    max: 400,
  })
  assert.deepEqual(milestoneProgress(580, 800), {
    reached: 'Clouds',
    next: 'Stratosphere',
    distance: 920,
    value: 0,
    max: 700,
  })
  assert.deepEqual(milestoneProgress(580, 1500), {
    reached: 'Stratosphere',
    next: undefined,
    distance: 0,
    value: 0,
    max: 0,
  })
})
