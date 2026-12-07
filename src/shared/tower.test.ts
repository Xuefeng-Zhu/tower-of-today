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
  assert.deepEqual(playerBlock(date, builder), piece)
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
    assert.deepEqual(result.tower.slice(0, foundation.length), foundation)
  }
  assert.deepEqual(outcomes, new Set(['placed', 'slipped', 'missed']))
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
  assert.deepEqual(result.fallen, [crown])
  assert.deepEqual(result.tower, foundation)
})
