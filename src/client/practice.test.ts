import assert from 'node:assert/strict'
import {test} from 'node:test'
import {
  dailyShapeSet,
  dailyWeather,
  landingWindow,
  resolveDrop,
  towerHeight,
} from '../shared/tower.ts'
import {practiceBase, practiceDrop, practiceSwing} from './practice.ts'

const v1Date = '2026-12-07'

test('practice deals random pieces against a fresh two-block foundation', () => {
  const first = practiceSwing(v1Date, () => 0)
  const last = practiceSwing(v1Date, () => 0.99)
  assert.equal(first.block.shape, 'keystone')
  assert.equal(last.block.shape, 'notch')
  assert.equal(practiceBase.tower.length, 2)

  const landed = practiceDrop(v1Date, first.block, 0)
  assert.equal(landed.stack.tower.length, 3)
  assert.equal(landed.stack.height, practiceBase.height + first.block.height)
  assert.equal(practiceBase.tower.length, 2)
  assert.deepEqual(
    practiceSwing(v1Date, () => 0),
    first,
  )
  assert.deepEqual(last.target, landingWindow(practiceBase.tower, last.block))
})

test('practice uses the shared bracket, grades, offsets and physics', () => {
  const {block, target} = practiceSwing(v1Date, () => 0)
  assert.deepEqual(target, [-41, 39])
  const cases = [
    {x: -1, grade: 'PERFECT', offsetPercent: 0},
    {x: 10, grade: 'GOOD', offsetPercent: 28},
    {x: 21, grade: 'CLOSE', offsetPercent: 55},
    {x: 40, grade: 'MISS', offsetPercent: 103},
    {x: 102, grade: 'MISS', offsetPercent: 258},
  ]

  for (const {x, grade, offsetPercent} of cases) {
    const {tower, ...result} = resolveDrop(practiceBase.tower, block, x)
    const height = towerHeight(tower)
    const drop = practiceDrop(v1Date, block, x)
    assert.deepEqual(drop.stack, {tower, height})
    assert.deepEqual(drop.result, {
      ...result,
      x,
      delta: height - practiceBase.height,
    })
    assert.deepEqual(drop.result.precision, {grade, offsetPercent})
  }
})

test('Warm-up can deal every shape from the post’s daily set', () => {
  const sunday = '2026-12-13'
  const shapes = dailyShapeSet(sunday)
  assert.ok(shapes)
  assert.ok(shapes.includes('sliver'))
  for (const [index, shape] of shapes.entries()) {
    const {block, target} = practiceSwing(
      sunday,
      () => (index + 0.5) / shapes.length,
    )
    assert.equal(block.shape, shape)
    assert.ok(target)
    const x = Math.round((target[0] + target[1]) / 2)
    assert.equal(
      practiceDrop(sunday, block, x).result.precision.grade,
      'PERFECT',
    )
  }
})

test('Warm-up uses the post weather for aiming and landing', () => {
  for (const date of ['2026-12-10', '2026-12-12', '2026-12-15']) {
    const {block, target} = practiceSwing(date, () => 0)
    const weather = dailyWeather(date)
    assert.deepEqual(target, landingWindow(practiceBase.tower, block, weather))
    assert.ok(target)
    const x = Math.round((target[0] + target[1]) / 2)
    const {tower, ...result} = resolveDrop(
      practiceBase.tower,
      block,
      x,
      weather,
    )
    const practice = practiceDrop(date, block, x)
    assert.deepEqual(practice.stack.tower, tower)
    assert.deepEqual(practice.result, {...result, x, delta: block.height})
  }
})
