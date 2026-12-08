import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {test} from 'node:test'
import {
  type Block,
  CRANE_PERIOD,
  craneX,
  dailyShapeSet,
  dailyWeather,
  firstUnstable,
  generateFoundation,
  landingWindow,
  type Piece,
  pickGold,
  playerBlock,
  resolveDrop,
  SHAPES,
  TRAVEL,
  towerHeight,
} from './tower.ts'

const date = '2026-12-07'
const builder = {id: 't2_alice', name: 'Alice'}
const foundation = generateFoundation(date)
const piece = playerBlock(date, builder)

test('December 7 and earlier retain their v1 seeds and geometry', () => {
  assert.equal(dailyShapeSet(date), null)
  assert.equal(dailyShapeSet('2026-12-06'), null)
  assert.deepEqual(piece, {
    shape: 'chamfer',
    width: 55,
    height: 15,
    tone: 5,
    id: builder.id,
    owner: builder.name,
  })
  assert.deepEqual(playerBlock('2026-12-06', builder), {
    ...piece,
    shape: 'dogleg',
    width: 53,
    height: 14,
    tone: 0,
  })
  assert.deepEqual(landingWindow(foundation, piece), [-40, 40])
  assert.deepEqual(
    foundation.map(block => block.tone),
    [1, 5],
  )
  assert.deepEqual(generateFoundation(date), foundation)
  assert.equal(towerHeight(foundation), 16)
  assert.equal(firstUnstable(foundation), null)
  assert.equal(craneX(0), -TRAVEL)
  assert.equal(craneX(CRANE_PERIOD / 2), TRAVEL)
  assert.equal(craneX(CRANE_PERIOD), -TRAVEL)
})

test('legacy pieces, brackets and complete drops match 2b7951d through December 8', () => {
  const hash = createHash('sha256')
  for (const date of [
    '2026-12-01',
    '2026-12-03',
    '2026-12-05',
    '2026-12-07',
    '2026-12-08',
  ]) {
    let stack: readonly Block[] = generateFoundation(date)
    const weather = dailyWeather(date)
    assert.equal(weather, null)
    for (let index = 0; index < 96; index += 1) {
      const piece = playerBlock(date, {id: `legacy-${index}`, name: 'Builder'})
      const target = landingWindow(stack, piece, weather)
      const center = target
        ? (target[0] + target[1]) / 2
        : (stack.at(-1)?.x ?? 0)
      const x = Math.round(center) + ((index * 17) % 61) - 30
      const result = resolveDrop(stack, piece, x, weather)
      hash.update(JSON.stringify([piece, target, result]))
      stack = result.tower
    }
  }
  assert.equal(
    hash.digest('hex'),
    'c821a9f93e8dfcd5173d420e24f7e645434a5fc67bcb743bcd965e95a47bdf7a',
  )
})

test('weather follows UTC weekdays and Tuesday drift is seeded by date', () => {
  const kinds = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']
  const expected = ['calm', 'calm', 'wind', 'calm', 'ice', 'calm', 'quake']
  for (let offset = 0; offset < 70; offset += 1) {
    const day = new Date(Date.UTC(2026, 11, 9 + offset))
    const date = day.toISOString().slice(0, 10)
    const weather = dailyWeather(date)
    assert.equal(
      weather?.kind,
      expected[day.getUTCDay()],
      kinds[day.getUTCDay()],
    )
    assert.deepEqual(dailyWeather(date), weather)
    if (weather?.kind === 'wind') {
      assert.ok(Math.abs(weather.offset) >= 5 && Math.abs(weather.offset) <= 8)
    }
  }
  assert.deepEqual(dailyWeather('2026-12-15'), {kind: 'wind', offset: 7})
  assert.deepEqual(dailyWeather('2027-01-12'), {kind: 'wind', offset: -6})
})

test('ice makes a borderline drop slip and quake can break a loaded joint', () => {
  const sliver: Piece = {...piece, shape: 'sliver', width: 24, height: 24}
  const hook: Piece = {
    ...piece,
    id: 't2_bob',
    owner: 'Bob',
    shape: 'hook',
    width: 60,
    height: 14,
  }
  const calm = dailyWeather('2026-12-09')
  const ice = dailyWeather('2026-12-10')
  const quake = dailyWeather('2026-12-12')
  const borderline = resolveDrop(foundation, sliver, 38, calm)
  assert.equal(borderline.outcome, 'placed')
  assert.equal(resolveDrop(foundation, sliver, 38, ice).outcome, 'slipped')
  assert.equal(resolveDrop(foundation, sliver, 34, ice).outcome, 'placed')

  const stack = borderline.tower
  assert.equal(resolveDrop(stack, hook, 45, calm).outcome, 'placed')
  assert.equal(resolveDrop(stack, hook, 45, ice).outcome, 'placed')
  const shaken = resolveDrop(stack, hook, 45, quake)
  assert.equal(shaken.outcome, 'toppled')
  assert.equal(shaken.quake, true)
  assert.deepEqual(shaken.fallen, stack.slice(2))
  assert.deepEqual(shaken.tower, foundation)
  assert.equal(resolveDrop(foundation, sliver, TRAVEL, quake).quake, undefined)
})

test('the daily set is deterministic and every assigned piece comes from it', () => {
  const sets = new Set<string>()
  for (let offset = 0; offset < 28; offset += 1) {
    const day = new Date(Date.UTC(2026, 11, 8 + offset))
      .toISOString()
      .slice(0, 10)
    const shapes = dailyShapeSet(day)
    assert.ok(shapes)
    assert.ok(shapes.length === 2 || shapes.length === 3)
    assert.equal(new Set(shapes).size, shapes.length)
    assert.deepEqual(dailyShapeSet(day), shapes)
    sets.add([...shapes].sort().join(','))

    const dealt = new Set<Piece['shape']>()
    for (let index = 0; index < 64; index += 1) {
      const player = {...builder, id: `t2_builder_${index}`}
      const block = playerBlock(day, player)
      assert.deepEqual(playerBlock(day, {...player, name: 'Renamed'}), {
        ...block,
        owner: 'Renamed',
      })
      assert.ok(shapes.includes(block.shape))
      dealt.add(block.shape)
    }
    assert.deepEqual(dealt, new Set(shapes))
  }
  assert.ok(sets.size > 7)
})

test('weekday sets increase the share of awkward shapes toward Sunday', () => {
  const awkward: readonly Piece['shape'][] = ['tee', 'hook', 'sliver']
  for (let week = 0; week < 4; week += 1) {
    let previousShare = 0
    for (let weekday = 0; weekday < 7; weekday += 1) {
      const date = new Date(Date.UTC(2026, 11, 14 + 7 * week + weekday))
        .toISOString()
        .slice(0, 10)
      const shapes = dailyShapeSet(date)
      assert.ok(shapes)
      const share =
        shapes.filter(shape => awkward.includes(shape)).length / shapes.length
      assert.ok(share >= previousShare, date)
      if (weekday === 0) assert.equal(share, 0, date)
      if (weekday === 6) {
        assert.equal(share, 1, date)
        assert.equal(shapes.length, 2, date)
      }
      assert.equal(shapes.includes('sliver'), weekday >= 4, date)
      previousShare = share
    }
  }
})

test('each new shape bears a centered load and has a graded landing window', () => {
  const pieces: Piece[] = [
    {...piece, shape: 'tee', width: 60, height: 14},
    {...piece, shape: 'hook', width: 60, height: 14},
    {...piece, shape: 'sliver', width: 24, height: 24},
  ]
  for (const block of pieces) {
    const geometry = SHAPES[block.shape]
    assert.ok(geometry.area > 0)
    assert.ok(geometry.center > geometry.bottom[0])
    assert.ok(geometry.center < geometry.bottom[1])

    const window = landingWindow(foundation, block)
    assert.ok(window)
    const x = Math.round((window[0] + window[1]) / 2)
    const drop = resolveDrop(foundation, block, x)
    assert.equal(drop.outcome, 'placed')
    assert.equal(drop.precision.grade, 'PERFECT')
    assert.equal(towerHeight(drop.tower), 16 + block.height)
    const next = {...piece, id: 't2_bob'}
    const stacked = resolveDrop(drop.tower, next, x)
    assert.equal(stacked.outcome, 'placed')
    assert.equal(firstUnstable(stacked.tower), null)
    assert.equal(resolveDrop(foundation, block, TRAVEL).outcome, 'missed')
  }
})

test('a Hook outside a Sliver’s safe bracket can topple it', () => {
  const sliver: Piece = {...piece, shape: 'sliver', width: 24, height: 24}
  const hook: Piece = {
    ...piece,
    id: 't2_bob',
    owner: 'Bob',
    shape: 'hook',
    width: 60,
    height: 14,
  }
  const edge = resolveDrop(foundation, sliver, 38)
  assert.equal(edge.outcome, 'placed')
  const window = landingWindow(edge.tower, hook)
  assert.ok(window)
  assert.equal(resolveDrop(edge.tower, hook, window[1]).outcome, 'placed')
  const overload = resolveDrop(edge.tower, hook, window[1] + 1)
  assert.equal(overload.outcome, 'toppled')
  assert.equal(overload.precision.grade, 'MISS')
  assert.deepEqual(overload.fallen, edge.tower.slice(2))
  assert.deepEqual(overload.tower, foundation)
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

test('gold favors the exact bracket offset and keeps the earlier block on ties', () => {
  const row = (id: string, precisionOffset: number): Block => ({
    ...piece,
    id,
    owner: id,
    x: 0,
    grade: 'PERFECT',
    precisionOffset,
  })
  const early = row('early', 2.8)
  const better = row('better', 2.4)
  const tied = row('tied', 2.4)
  assert.equal(pickGold(foundation), undefined)
  assert.deepEqual(pickGold([...foundation, early]), {
    id: 'early',
    name: 'early',
  })
  assert.deepEqual(pickGold([...foundation, early, better, tied]), {
    id: 'better',
    name: 'better',
  })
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
  const calm = {kind: 'calm'} as const
  assert.deepEqual(landingWindow(stack(4), piece, calm, true), [-41, 40])
  assert.deepEqual(landingWindow(tall, piece, calm, true), [-33, 32])
  const runWindow = landingWindow(stack(50), piece, calm, true)
  assert.deepEqual(runWindow, [-19, 18])
  assert.deepEqual(landingWindow(stack(65), piece, calm, true), runWindow)
  assert.equal(resolveDrop(stack(50), piece, 18, calm).outcome, 'slipped')
  assert.equal(resolveDrop(stack(50), piece, 18, calm, true).outcome, 'placed')
  assert.equal(resolveDrop(stack(50), piece, 19, calm, true).outcome, 'slipped')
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
