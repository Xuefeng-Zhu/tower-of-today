import assert from 'node:assert/strict'
import {test} from 'node:test'
import {crossedMilestone, milestoneProgress} from './milestones.ts'

test('milestones trigger at their threshold and only on the first crossing', () => {
  assert.equal(crossedMilestone(99, 100), 100)
  assert.equal(crossedMilestone(99, 99), undefined)
  assert.equal(crossedMilestone(99, 101, 100), undefined)
  assert.equal(crossedMilestone(249, 260, 100), 250)
  assert.equal(crossedMilestone(499, 500, 250), 500)
  assert.equal(crossedMilestone(750, 749, 750), undefined)
})

test('progress uses live height and remembers the highest milestone', () => {
  assert.deepEqual(milestoneProgress(380, 250), {
    reached: 'Rooftops',
    next: 'Clouds',
    distance: 120,
    value: 130,
    max: 250,
  })
  assert.deepEqual(milestoneProgress(380, 500), {
    reached: 'Clouds',
    next: 'Stratosphere',
    distance: 370,
    value: 0,
    max: 250,
  })
  assert.deepEqual(milestoneProgress(380, 750), {
    reached: 'Stratosphere',
    next: undefined,
    distance: 0,
    value: 0,
    max: 0,
  })
})
