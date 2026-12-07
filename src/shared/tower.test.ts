import assert from 'node:assert/strict'
import {test} from 'node:test'
import {
  type Block,
  CRANE_PERIOD,
  craneX,
  firstUnstable,
  generateFoundation,
  landingWindow,
  playerBlock,
  resolveDrop,
  TRAVEL,
  towerHeight,
} from './tower.ts'

const date = '2026-12-07'
const builder = {id: 't2_alice', name: 'Alice'}
const foundation = generateFoundation(date)
const piece = playerBlock(date, builder)

test('piece geometry and the stone foundation are seeded by date', () => {
  assert.deepEqual(piece, {
    shape: 'chamfer',
    width: 55,
    height: 15,
    tone: 5,
    id: builder.id,
    owner: builder.name,
  })
  assert.notDeepEqual(playerBlock('2026-12-08', builder), piece)
  assert.deepEqual(generateFoundation(date), foundation)
  assert.equal(towerHeight(foundation), 16)
  assert.equal(firstUnstable(foundation), null)
  assert.equal(craneX(0), -TRAVEL)
  assert.equal(craneX(CRANE_PERIOD / 2), TRAVEL)
  assert.equal(craneX(CRANE_PERIOD), -TRAVEL)
})

test('aim window contains stable positions and the first drop can place, slip or miss', () => {
  const window = landingWindow(foundation, piece)
  assert.ok(window)
  const outcomes = new Set<string>()
  for (let x = -TRAVEL; x <= TRAVEL; x += 1) {
    const result = resolveDrop(foundation, piece, x)
    outcomes.add(result.outcome)
    assert.equal(result.outcome === 'placed', x >= window[0] && x <= window[1])
    assert.equal(result.precision.grade === 'MISS', result.outcome !== 'placed')
    assert.deepEqual(result.tower.slice(0, foundation.length), foundation)
  }
  assert.deepEqual(outcomes, new Set(['placed', 'slipped', 'missed']))
})

test('precision measures from the bracket center and grades both sides', () => {
  const tower = foundation.map(block => ({...block, x: 13}))
  assert.deepEqual(landingWindow(tower, piece), [-27, 53])
  const cases = [
    {x: 13, grade: 'PERFECT', offsetPercent: 0},
    {x: 9, grade: 'PERFECT', offsetPercent: 10},
    {x: 18, grade: 'GOOD', offsetPercent: 13},
    {x: -7, grade: 'GOOD', offsetPercent: 50},
    {x: 34, grade: 'CLOSE', offsetPercent: 53},
    {x: 53, grade: 'CLOSE', offsetPercent: 100},
    {x: -28, grade: 'MISS', offsetPercent: 103},
  ]
  for (const {x, grade, offsetPercent} of cases) {
    const result = resolveDrop(tower, piece, x)
    assert.deepEqual(result.precision, {grade, offsetPercent})
    assert.equal(
      result.tower.at(-1)?.grade,
      grade === 'MISS' ? undefined : grade,
    )
  }
})

test('a drop with no stable bracket has no center offset', () => {
  const tower = foundation.map(block => ({...block, x: 300}))
  assert.equal(landingWindow(tower, piece), null)
  assert.deepEqual(resolveDrop(tower, piece, 0).precision, {
    grade: 'MISS',
    offsetPercent: null,
  })
})

test('the bracket tightens evenly with height and stops at the mobile floor', () => {
  const centered: Block = {
    ...piece,
    shape: 'keystone',
    x: 0,
    width: 76,
    height: 16,
  }
  const stack = (count: number) => [
    ...foundation,
    ...Array.from({length: count}, (_, index) => ({
      ...centered,
      id: `crew-${index}`,
    })),
  ]
  assert.deepEqual(landingWindow(stack(1), piece), [-36, 35])
  assert.deepEqual(landingWindow(stack(2), piece), [-34, 33])
  assert.deepEqual(landingWindow(stack(4), piece), [-31, 30])

  const tall = stack(20)
  const window = landingWindow(tall, piece)
  assert.deepEqual(window, [-15, 14])
  assert.deepEqual(landingWindow(stack(35), piece), window)
  for (const edge of window) {
    const placed = resolveDrop(tall, piece, edge)
    assert.equal(placed.outcome, 'placed')
    assert.deepEqual(placed.precision, {grade: 'CLOSE', offsetPercent: 100})

    const direction = Math.sign(edge)
    const outside = edge + direction
    assert.equal(resolveDrop(stack(1), piece, outside).outcome, 'placed')
    const slipped = resolveDrop(tall, piece, outside)
    assert.equal(slipped.outcome, 'slipped')
    assert.equal(slipped.precision.grade, 'MISS')
    assert.equal(slipped.direction, direction)
    assert.deepEqual(slipped.tower, tall)
    assert.deepEqual(slipped.fallen, [])
  }
})

test('the floor preserves an existing tower with a narrower safe bracket', () => {
  const block: Block = {
    ...piece,
    shape: 'keystone',
    x: 21,
    width: 76,
    height: 16,
  }
  const tower = [...foundation, block, {...block, id: 't2_bob', x: 56}]
  assert.equal(firstUnstable(tower), null)
  assert.deepEqual(landingWindow(tower, piece), [19, 41])
  assert.equal(resolveDrop(tower, piece, 19).outcome, 'placed')
  assert.equal(resolveDrop(tower, piece, 41).outcome, 'placed')
})

test('an overloaded joint drops real builders while preserving the anchored foundation', () => {
  const crown: Block = {
    shape: 'keystone',
    id: 't2_bob',
    owner: 'Bob',
    x: 38,
    width: 62,
    height: 13,
    tone: 0,
  }
  const tower = resolveDrop(foundation, crown, crown.x).tower
  assert.equal(tower.length, 3)
  const heavy = {...piece, shape: 'keystone' as const, width: 76, height: 16}
  const result = resolveDrop(tower, heavy, 61)
  assert.equal(result.outcome, 'toppled')
  assert.equal(result.precision.grade, 'MISS')
  assert.deepEqual(result.fallen, [{...crown, grade: 'CLOSE'}])
  assert.deepEqual(result.tower, foundation)
})
