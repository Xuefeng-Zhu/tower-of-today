export const TRAVEL = 102
export const CRANE_PERIOD = 4400
const FOUNDATION_HEIGHT = 16
const MIN_BRACKET_WIDTH = 28
const DAILY_SHAPES_START = '2026-12-08'
const DAILY_FEATURES_START = '2026-12-09'

export function hasDailyFeatures(date: string) {
  return date >= DAILY_FEATURES_START
}

export type Weather =
  | {kind: 'calm' | 'ice' | 'quake'}
  | {kind: 'wind'; offset: number}

type Point = [number, number]
type Vertices = [Point, ...Point[]]
export type LandingWindow = [number, number]

const shapeVertices = {
  keystone: [
    [-0.3, 0],
    [0.38, 0],
    [0.5, 1],
    [-0.5, 1],
  ],
  dogleg: [
    [-0.33, 0],
    [0.5, 0],
    [0.5, 0.52],
    [0.18, 1],
    [-0.5, 1],
    [-0.5, 0.52],
  ],
  chamfer: [
    [-0.3, 0],
    [0.42, 0],
    [0.5, 0.35],
    [0.29, 1],
    [-0.34, 1],
    [-0.5, 0.48],
  ],
  wing: [
    [-0.45, 0],
    [0.22, 0],
    [0.5, 0.65],
    [0.5, 1],
    [-0.31, 1],
    [-0.5, 0.4],
  ],
  notch: [
    [-0.47, 0],
    [0.44, 0],
    [0.44, 0.44],
    [0.24, 0.44],
    [0.24, 0.72],
    [0.5, 0.72],
    [0.5, 1],
    [-0.42, 1],
  ],
  tee: [
    [-0.21, 0],
    [0.21, 0],
    [0.21, 0.62],
    [0.5, 0.62],
    [0.5, 1],
    [-0.5, 1],
    [-0.5, 0.62],
    [-0.21, 0.62],
  ],
  hook: [
    [-0.5, 0],
    [0.1, 0],
    [0.1, 0.55],
    [0.5, 0.55],
    [0.5, 1],
    [-0.5, 1],
  ],
  sliver: [
    [-0.5, 0],
    [0.5, 0],
    [0.5, 1],
    [-0.5, 1],
  ],
} satisfies Record<string, Vertices>

type ShapeId = keyof typeof shapeVertices

function shape(name: string, vertices: Vertices) {
  let twiceArea = 0
  let centroidSum = 0
  for (const [index, [x, y]] of vertices.entries()) {
    const [nextX, nextY] = vertices[index + 1] ?? vertices[0]
    const cross = x * nextY - nextX * y
    twiceArea += cross
    centroidSum += (x + nextX) * cross
  }
  function edge(y: number): [number, number] {
    const points = vertices.filter(point => point[1] === y).map(([x]) => x)
    return [Math.min(...points), Math.max(...points)]
  }
  return {
    name,
    vertices,
    bottom: edge(0),
    top: edge(1),
    area: twiceArea / 2,
    center: centroidSum / (3 * twiceArea),
  }
}

export const SHAPES = {
  keystone: shape('Keystone', shapeVertices.keystone),
  dogleg: shape('Dogleg', shapeVertices.dogleg),
  chamfer: shape('Chamfer', shapeVertices.chamfer),
  wing: shape('Wing', shapeVertices.wing),
  notch: shape('Notch', shapeVertices.notch),
  tee: shape('Tee', shapeVertices.tee),
  hook: shape('Hook', shapeVertices.hook),
  sliver: shape('Sliver', shapeVertices.sliver),
}

const V1_SHAPES = ['keystone', 'dogleg', 'chamfer', 'wing', 'notch'] as const
const WIDE_TOPS = ['keystone', 'notch'] as const
type ShapePool = readonly ShapeId[]
// One distinct shape per pool, in UTC weekday order.
const DAILY_SHAPE_POOLS: readonly (readonly ShapePool[])[] = [
  [['tee', 'hook'], ['sliver']], // Sunday
  [['keystone'], ['notch', 'wing']],
  [WIDE_TOPS, WIDE_TOPS, ['wing', 'hook']],
  [WIDE_TOPS, ['dogleg', 'chamfer'], ['tee', 'hook']],
  [['dogleg', 'chamfer'], ['tee'], ['hook']],
  [WIDE_TOPS, ['tee', 'hook'], ['sliver']],
  [['sliver'], ['tee', 'hook'], ['wing', 'tee', 'hook']],
]

export type Material = 0 | 1 | 2 | 3 | 4 | 5
const MATERIALS = [0, 1, 2, 3, 4, 5] as const

export type Builder = {id: string; name: string}
export type Gold = Builder & {blockId?: string}
export type Piece = {
  shape: ShapeId
  width: number
  height: number
  tone: Material
  id: string
  owner: string | null
  builderId?: string
}
type LandingGrade = 'PERFECT' | 'GOOD' | 'CLOSE'
export type Block = Piece & {
  x: number
  grade?: LandingGrade
  precisionOffset?: number
}
export type Outcome = 'placed' | 'missed' | 'slipped' | 'toppled'
export type DropPrecision =
  | {grade: LandingGrade; offsetPercent: number}
  | {grade: 'MISS'; offsetPercent: number | null}
type Direction = -1 | 0 | 1
type Placement = {
  outcome: Outcome
  tower: readonly Block[]
  fallen: readonly Block[]
  direction: Direction
}
export type Drop = Placement & {
  precision: DropPrecision
  landingX?: number
  quake?: true
}

function seededRandom(seed: string) {
  let state = 2166136261
  for (const char of seed) {
    state = Math.imul(state ^ char.charCodeAt(0), 16777619)
  }
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let value = Math.imul(state ^ (state >>> 15), state | 1)
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61)
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }
}

function integer(roll: number, min: number, max: number) {
  return min + Math.floor(roll * (max - min + 1))
}

export function dailyWeather(date: string): Weather | null {
  if (!hasDailyFeatures(date)) return null
  switch (new Date(`${date}T00:00:00Z`).getUTCDay()) {
    case 2: {
      const random = seededRandom(`tower:v3:wind:${date}`)
      const direction = random() < 0.5 ? -1 : 1
      return {kind: 'wind', offset: direction * integer(random(), 5, 8)}
    }
    case 4:
      return {kind: 'ice'}
    case 6:
      return {kind: 'quake'}
    default:
      return {kind: 'calm'}
  }
}

export function windOffset(weather: Weather | null | undefined) {
  return weather?.kind === 'wind' ? weather.offset : 0
}

function pieceVersion(date: string) {
  return date < DAILY_SHAPES_START ? 1 : 2
}

export function dailyShapeSet(date: string): readonly ShapeId[] | null {
  if (pieceVersion(date) === 1) return null
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay()
  const pools = DAILY_SHAPE_POOLS[weekday]
  if (!pools) return null

  const random = seededRandom(`tower:v2:shapes:${date}`)
  const shapes: ShapeId[] = []
  for (const pool of pools) {
    const available = pool.filter(id => !shapes.includes(id))
    const id = available[Math.floor(random() * available.length)]
    if (id) shapes.push(id)
  }
  return shapes
}

export function randomPiece(
  date: string,
  random = Math.random,
): Omit<Piece, 'id' | 'owner'> {
  const shapes = dailyShapeSet(date) ?? V1_SHAPES
  // Preserve the v1 draw order for historical pieces.
  const widthRoll = random()
  const heightRoll = random()
  const shapeId = shapes[Math.floor(random() * shapes.length)] ?? V1_SHAPES[0]
  const sliver = shapeId === 'sliver'
  return {
    shape: shapeId,
    width: sliver ? integer(widthRoll, 21, 29) : integer(widthRoll, 49, 76),
    height: sliver ? integer(heightRoll, 23, 29) : integer(heightRoll, 11, 16),
    tone: MATERIALS[Math.floor(random() * MATERIALS.length)] ?? MATERIALS[0],
  }
}

export function playerBlock(
  date: string,
  player: Builder,
  dropIndex?: number,
): Piece {
  if (dropIndex !== undefined && hasDailyFeatures(date)) {
    const id = `${player.id}:${dropIndex}`
    const random = seededRandom(`tower:run:piece:${date}:${id}`)
    return {
      ...randomPiece(date, random),
      id,
      owner: player.name,
      builderId: player.id,
    }
  }
  const random = seededRandom(
    `tower:v${pieceVersion(date)}:piece:${date}:${player.id}`,
  )
  return {...randomPiece(date, random), id: player.id, owner: player.name}
}

export function generateFoundation(date: string): Block[] {
  const random = seededRandom(`tower:v1:crew:${date}`)
  const tones = random() < 0.5 ? ([1, 5] as const) : ([5, 1] as const)
  return [
    {
      shape: 'keystone',
      width: 90,
      height: FOUNDATION_HEIGHT / 2,
      tone: tones[0],
      id: 'foundation-base',
      owner: null,
      x: 0,
    },
    {
      shape: 'keystone',
      width: 83,
      height: FOUNDATION_HEIGHT / 2,
      tone: tones[1],
      id: 'foundation-cap',
      owner: null,
      x: 0,
    },
  ]
}

export function craneX(elapsedMs: number) {
  const angle = Math.PI * 2 * (elapsedMs / CRANE_PERIOD - 0.25)
  return Math.round(TRAVEL * Math.sin(angle)) || 0
}

export function towerHeight(tower: readonly Block[]) {
  return tower.reduce((height, block) => height + block.height, 0)
}

function bearing(block: Block, edge: 'bottom' | 'top'): [number, number] {
  const [left, right] = SHAPES[block.shape][edge]
  return [block.x + left * block.width, block.x + right * block.width]
}

function contact(support: Block | undefined, block: Block): [number, number] {
  const [bottomLeft, bottomRight] = bearing(block, 'bottom')
  const [topLeft, topRight] = support ? bearing(support, 'top') : [-53, 53]
  return [Math.max(bottomLeft, topLeft), Math.min(bottomRight, topRight)]
}

// Each joint carries the combined mass above it. The lowest failed joint
// determines which part of the tower breaks away. The stone base is anchored.
export function firstUnstable(
  tower: readonly Block[],
  weather: Weather | null = null,
  runMode = false,
  freshContact = true,
) {
  let mass = 0
  let moment = 0
  let failed: {index: number; direction: -1 | 1} | null = null
  for (let index = tower.length - 1; index >= 0; index -= 1) {
    const block = tower[index]
    if (!block || block.owner === null) break
    const shape = SHAPES[block.shape]
    const weight = shape.area * block.width * block.height
    mass += weight
    moment += weight * (block.x + shape.center * block.width)

    const [left, right] = contact(tower[index - 1], block)
    const center = moment / mass
    const margin = jointMargin(
      weather,
      freshContact && index === tower.length - 1,
      runMode,
    )
    if (center < left + margin || center > right - margin) {
      failed = {index, direction: center < (left + right) / 2 ? -1 : 1}
    }
  }
  return failed
}

function jointMargin(
  weather: Weather | null,
  fresh: boolean,
  runMode: boolean,
) {
  // Run joints tolerate a small overhang as the shared tower shifts under load.
  if (runMode) {
    if (weather?.kind === 'quake') return -3
    if (weather?.kind === 'wind') return 1
    if (weather?.kind === 'ice') return fresh ? 2 : -3
    return -5
  }
  if (weather?.kind === 'quake') return 2.5
  if (weather?.kind === 'ice' && fresh) return 4
  return 1
}

function resolvePlacement(
  tower: readonly Block[],
  block: Block,
  weather: Weather | null,
  runMode: boolean,
): Placement {
  const support = tower.at(-1)
  const [left, right] = contact(support, block)
  if (right - left < 2) {
    return {
      outcome: 'missed',
      tower,
      fallen: [],
      direction: block.x < (support?.x ?? 0) ? -1 : 1,
    }
  }

  const loaded = [...tower, block]
  const failed = firstUnstable(loaded, weather, runMode)
  if (!failed)
    return {outcome: 'placed', tower: loaded, fallen: [], direction: 0}
  if (failed.index === tower.length) {
    return {outcome: 'slipped', tower, fallen: [], direction: failed.direction}
  }

  // Removing an overhang can expose another weak joint below the break.
  let cut = failed.index
  let remaining = tower.slice(0, cut)
  let underlying = firstUnstable(remaining, weather, runMode, false)
  while (underlying) {
    cut = underlying.index
    remaining = tower.slice(0, cut)
    underlying = firstUnstable(remaining, weather, runMode, false)
  }
  return {
    outcome: 'toppled',
    tower: remaining,
    fallen: tower.slice(cut),
    direction: failed.direction,
  }
}

export function landingWindow(
  tower: readonly Block[],
  block: Piece,
  weather: Weather | null = null,
  runMode = false,
): LandingWindow | null {
  let left: number | null = null
  let right = 0
  const offset = windOffset(weather)
  const support = tower.at(-1)
  const candidate = {...block, x: 0}
  const loaded = [...tower, candidate]
  for (let x = -TRAVEL; x <= TRAVEL; x += 1) {
    candidate.x = x + offset
    const [contactLeft, contactRight] = contact(support, candidate)
    if (
      contactRight - contactLeft < 2 ||
      firstUnstable(loaded, weather, runMode)
    )
      continue
    left ??= x
    right = x
  }
  if (left === null) return null

  // Trim both sides equally and keep any physically safe window below the floor.
  const builtHeight = Math.max(0, towerHeight(tower) - FOUNDATION_HEIGHT)
  const minWidth =
    runMode && (!weather || weather.kind === 'calm') ? 36 : MIN_BRACKET_WIDTH
  const maxTrim = Math.max(0, Math.floor((right - left - minWidth) / 2))
  const trim = Math.min(Math.floor(builtHeight / (runMode ? 30 : 10)), maxTrim)
  return [left + trim, right - trim]
}

export function pickGold(tower: readonly Block[]): Gold | undefined {
  let best: Gold | undefined
  let bestOffset = Infinity
  // The surviving stack is in build order, so exact ties favor the earlier drop.
  for (const {id, owner, builderId, precisionOffset} of tower) {
    if (owner === null || precisionOffset === undefined) continue
    if (precisionOffset >= bestOffset) continue
    best = builderId
      ? {id: builderId, name: owner, blockId: id}
      : {id, name: owner}
    bestOffset = precisionOffset
  }
  return best
}

function bracketOffset(target: LandingWindow, x: number) {
  const [left, right] = target
  const center = (left + right) / 2
  const halfWidth = Math.max(0.5, (right - left) / 2)
  return (100 * Math.abs(x - center)) / halfWidth
}

function gradeDrop(offset: number | null, outcome: Outcome): DropPrecision {
  if (offset === null) return {grade: 'MISS', offsetPercent: null}
  const offsetPercent = Math.ceil(offset)
  if (outcome !== 'placed') return {grade: 'MISS', offsetPercent}
  if (offsetPercent <= 10) return {grade: 'PERFECT', offsetPercent}
  if (offsetPercent <= 50) return {grade: 'GOOD', offsetPercent}
  return {grade: 'CLOSE', offsetPercent}
}

export function resolveDrop(
  tower: readonly Block[],
  piece: Piece,
  x: number,
  weather: Weather | null = null,
  runMode = false,
): Drop {
  const offset = windOffset(weather)
  const block: Block = {...piece, x: offset ? x + offset : x}
  const target = landingWindow(tower, piece, weather, runMode)
  let placement = resolvePlacement(tower, block, weather, runMode)
  if (
    placement.outcome === 'placed' &&
    target &&
    (x < target[0] || x > target[1])
  ) {
    // A balanced block outside the ranked bracket slips without breaking older joints.
    placement = {
      outcome: 'slipped',
      tower,
      fallen: [],
      direction: x < target[0] ? -1 : 1,
    }
  }
  const distance = target && bracketOffset(target, x)
  const precision = gradeDrop(distance, placement.outcome)
  if (precision.grade !== 'MISS') {
    block.grade = precision.grade
    if (weather && distance !== null) block.precisionOffset = distance
  }
  return {
    ...placement,
    precision,
    ...(offset ? {landingX: block.x} : {}),
    ...(weather?.kind === 'quake' && placement.outcome !== 'missed'
      ? {quake: true}
      : {}),
  }
}
