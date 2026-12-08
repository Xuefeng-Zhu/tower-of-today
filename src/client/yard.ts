import type {Community, Preview, Result} from '../shared/api.ts'
import {MILESTONES} from '../shared/milestones.ts'
import {
  type Block,
  type LandingWindow,
  type Piece,
  SHAPES,
  TRAVEL,
  type Weather,
  windOffset,
} from '../shared/tower.ts'

type Point = [number, number]
type TagTone = 'you' | 'fallen' | 'crew'
type Tag = [number, number, number, string, TagTone, boolean]
type TagBox = {start: number; end: number; y: number}
export type Phase =
  | 'loading'
  | 'error'
  | 'start'
  | 'play'
  | 'wait'
  | 'drop'
  | 'result'
  | 'tour'
  | 'observe'
export type DropAnimation = {
  lastFrame: number
  age: number
  landed: boolean
  before: Pick<Community, 'tower' | 'height' | 'gold'>
  block: Piece
  goldIdAfter?: string
  runMode?: boolean
  remote?: boolean
  result: Pick<
    Result,
    | 'x'
    | 'landingX'
    | 'quake'
    | 'outcome'
    | 'direction'
    | 'delta'
    | 'fallen'
    | 'precision'
  >
}
type Scene = {
  stack?: Pick<Community, 'tower' | 'height' | 'gold'>
  playerId?: string
  swing?: {block: Piece; target: LandingWindow | null}
  practicing: boolean
  phase: Phase
  focus: number
  x: number
  drop: DropAnimation | null
  reduced: boolean
  wind: number
  weather?: Weather
  clock: number
  tourOffset: number
}

const PAPER = '#fbf4df'
const INK = '#112d38'
const MINT = '#e0f1a8'
const CORAL = '#ffad82'
const GOLD = '#ffd470'
const MONO = '700 11px ui-monospace, "Courier New", monospace'
const MATERIALS = [
  ['#e6c58a', '#fae4b6', '#a88153'],
  ['#a6bacc', '#d1dfeb', '#6a879d'],
  ['#c59473', '#ecc2a0', '#96674d'],
  ['#88b8a8', '#bde0c7', '#508a83'],
  ['#e0dfb2', '#f9edcc', '#a0a47e'],
  ['#8b9fb7', '#b8cae0', '#576d92'],
] as const
const PLAYER_MATERIAL = [CORAL, '#ffd3ae', '#c86342']
const ICE_MATERIAL = ['#aed7e7', '#ebfaff', '#688da8']
const ICE_PLAYER_MATERIAL = ['#c8e7f7', '#f3fcff', '#739db7']
const GOLD_MATERIAL = ['#f6c450', '#ffe59c', '#aa6a24']
const MILESTONE_TINTS = {
  Treetops: '#22865a45',
  Rooftops: '#4c72c267',
  Clouds: '#79add763',
  Stratosphere: '#3f2b849e',
}
export const IMPACT = 0.61
export const TOUR_SCALE = 3.45
const TOUR_TOP = 84
const TOUR_BOTTOM = 72

export function tourHeight(height: number) {
  return TOUR_TOP + height * TOUR_SCALE + TOUR_BOTTOM
}

function yardScale(width: number) {
  return Math.min(1.43, (width - 48) / (2 * TRAVEL + 76))
}

export function tourBlockBounds(width: number, block: Block, above: number) {
  const sx = yardScale(width)
  return {
    left: width * 0.47 + (block.x - block.width / 2) * sx,
    top: TOUR_TOP + above * TOUR_SCALE,
    width: block.width * sx,
    height: block.height * TOUR_SCALE,
  }
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}

function line(
  ctx: CanvasRenderingContext2D,
  points: [Point, ...Point[]],
  color: string,
  width = 1,
) {
  ctx.beginPath()
  ctx.moveTo(...points[0])
  for (const point of points.slice(1)) ctx.lineTo(...point)
  ctx.strokeStyle = color
  ctx.lineWidth = width
  ctx.stroke()
}

function polygon(
  ctx: CanvasRenderingContext2D,
  points: Point[],
  color: string,
  outline: string | null = INK,
) {
  const [first, ...rest] = points
  if (!first) return
  ctx.beginPath()
  ctx.moveTo(...first)
  for (const point of rest) ctx.lineTo(...point)
  ctx.closePath()
  ctx.fillStyle = color
  ctx.fill()
  if (outline) {
    ctx.strokeStyle = outline
    ctx.lineWidth = 1
    ctx.stroke()
  }
}

function label(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  color: string,
  align: CanvasTextAlign = 'left',
) {
  ctx.font = MONO
  ctx.fillStyle = color
  ctx.textAlign = align
  ctx.textBaseline = 'middle'
  ctx.fillText(text, x, y)
}

function artwork(
  ctx: CanvasRenderingContext2D,
  block: Piece,
  x: number,
  y: number,
  sx: number,
  sy: number,
  {tilt = 0, highlighted = false, frosty = false, crowned = false} = {},
) {
  const width = block.width * sx
  const height = block.height * sy
  const depth = Math.min(12, width * 0.15)
  const lift = Math.min(6, height * 0.52)
  const points = SHAPES[block.shape].vertices.map<Point>(([px, py]) => [
    px * width,
    (0.5 - py) * height,
  ])
  const first = points[0]
  if (!first) return
  const [front, top, side] = crowned
    ? GOLD_MATERIAL
    : frosty
      ? highlighted
        ? ICE_PLAYER_MATERIAL
        : ICE_MATERIAL
      : highlighted
        ? PLAYER_MATERIAL
        : MATERIALS[block.tone]

  ctx.save()
  ctx.translate(x, y - height / 2)
  ctx.rotate(tilt)
  for (const [index, start] of points.entries()) {
    const end = points[index + 1] ?? first
    const dx = end[0] - start[0]
    const dy = end[1] - start[1]
    if (dx * -lift - dy * depth <= 0) continue
    polygon(
      ctx,
      [
        start,
        end,
        [end[0] + depth, end[1] - lift],
        [start[0] + depth, start[1] - lift],
      ],
      dy === 0 ? top : side,
    )
  }
  polygon(ctx, points, front)
  ctx.save()
  ctx.clip()
  for (let hatch = 0.23; hatch < 0.58; hatch += 0.078) {
    line(
      ctx,
      [
        [width * hatch, -height],
        [width * hatch - height * 0.72, height],
      ],
      '#11263e35',
    )
  }
  line(
    ctx,
    [
      [-0.45 * width, -height * 0.5 + 2],
      [0.45 * width, -height * 0.5 + 2],
    ],
    '#ffffff60',
  )
  if (height > 10) {
    ctx.fillStyle = '#132b4070'
    ctx.fillRect(-width * 0.29, height * 0.1, 2, 2)
    ctx.fillRect(-width * 0.22, height * 0.1, 2, 2)
  }
  ctx.restore()
  if (crowned) {
    const size = clamp(height / 11, 0.65, 1.25)
    ctx.scale(size, size)
    polygon(
      ctx,
      [
        [-7, -4],
        [-3, -1],
        [0, -5],
        [3, -1],
        [7, -4],
        [5, 4],
        [-5, 4],
      ],
      '#fff1bb',
    )
  }
  ctx.restore()
}

function background(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
) {
  ctx.fillStyle = '#11333f'
  ctx.fillRect(0, 0, width, height)
  const glow = ctx.createRadialGradient(
    width * 0.48,
    height * 0.53,
    12,
    width * 0.48,
    height * 0.53,
    Math.max(width, height) * 0.72,
  )
  glow.addColorStop(0, '#235060')
  glow.addColorStop(1, '#102d39')
  ctx.fillStyle = glow
  ctx.fillRect(0, 0, width, height)

  for (let x = Math.round(width / 2) % 20; x < width; x += 20) {
    const major = (x - Math.round(width / 2)) % 80 === 0
    line(
      ctx,
      [
        [x + 0.5, 0],
        [x + 0.5, height],
      ],
      major ? '#b6d8d628' : '#b6d8d612',
    )
  }
  for (let y = 0; y < height; y += 20) {
    line(
      ctx,
      [
        [0, y + 0.5],
        [width, y + 0.5],
      ],
      y % 80 === 0 ? '#b6d8d628' : '#b6d8d612',
    )
  }
  for (let index = 0; index < 105; index += 1) {
    ctx.fillStyle = index % 4 === 0 ? '#e0ecf02e' : '#abc4d319'
    ctx.fillRect((index * 89.37) % width, (index * 43.13) % height, 1, 1)
  }
}

function milestoneBackdrop(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  ground: number,
  scale: number,
  towerHeight: number,
) {
  for (const mark of MILESTONES) {
    if (towerHeight < mark.height) break
    ctx.fillStyle = MILESTONE_TINTS[mark.name]
    ctx.fillRect(0, 0, width, clamp(ground - mark.height * scale, 0, height))
  }
}

function crane(
  ctx: CanvasRenderingContext2D,
  width: number,
  y: number,
  trolley: number | null,
) {
  const left = 17
  const right = width - 16
  const light = '#93b6c8'
  ctx.fillStyle = '#153249'
  ctx.fillRect(left, y - 7, right - left, 14)
  line(
    ctx,
    [
      [left - 6, y - 7],
      [right + 6, y - 7],
    ],
    light,
    1.5,
  )
  line(
    ctx,
    [
      [left - 6, y + 7],
      [right + 6, y + 7],
    ],
    light,
    1.5,
  )
  for (let x = left; x < right - 4; x += 15) {
    const end = Math.min(x + 15, right)
    const high = Math.round((x - left) / 15) % 2 === 0
    line(
      ctx,
      [
        [x, y + (high ? 7 : -7)],
        [end, y + (high ? -7 : 7)],
      ],
      '#739aaf',
    )
  }
  ctx.fillStyle = light
  ctx.fillRect(left - 3, y - 9, 3, 18)
  ctx.fillRect(right, y - 9, 3, 18)
  if (trolley !== null) {
    polygon(
      ctx,
      [
        [trolley - 11, y - 1],
        [trolley + 11, y - 1],
        [trolley + 8, y + 13],
        [trolley - 8, y + 13],
      ],
      CORAL,
    )
    ctx.fillStyle = INK
    ctx.fillRect(trolley - 5, y + 4, 10, 2)
  }
}

function ruler(
  ctx: CanvasRenderingContext2D,
  top: number,
  bottom: number,
  ground: number,
  sy: number,
  measuredHeight: number,
) {
  line(
    ctx,
    [
      [28.5, top],
      [28.5, bottom],
    ],
    '#b8d6d65c',
  )
  for (
    let step = Math.max(0, Math.ceil((ground - bottom) / sy / 10));
    step <= measuredHeight / 10 + 4;
    step += 1
  ) {
    const y = ground - step * 10 * sy
    if (y < top + 5) break
    const major = step % 5 === 0
    line(
      ctx,
      [
        [28, y],
        [major ? 44 : 35, y],
      ],
      '#b9d8d796',
    )
    if (major)
      label(ctx, String(step).padStart(2, '0'), 22, y, '#cbe1df', 'right')
  }
}

function foundation(
  ctx: CanvasRenderingContext2D,
  width: number,
  center: number,
  bottom: number,
  sx: number,
) {
  const left = center - 55 * sx
  const right = center + 55 * sx
  line(
    ctx,
    [
      [12, bottom + 9],
      [width - 12, bottom + 9],
    ],
    '#adc7db66',
  )
  polygon(
    ctx,
    [
      [left, bottom],
      [right, bottom],
      [right + 9, bottom - 5],
      [left + 9, bottom - 5],
    ],
    '#b2c0b2',
  )
  polygon(
    ctx,
    [
      [left, bottom],
      [right, bottom],
      [right, bottom + 9],
      [left, bottom + 9],
    ],
    '#6d8d9e',
  )
  for (let x = left + 6; x < right - 3; x += 9) {
    line(
      ctx,
      [
        [x - 3, bottom + 8],
        [x + 3, bottom + 1],
      ],
      '#b7ced3',
    )
  }
}

function nameTag(
  ctx: CanvasRenderingContext2D,
  width: number,
  [x, y, half, text, tone, preferLeft]: Tag,
  occupied: TagBox[],
  top: number,
  bottom: number,
) {
  ctx.font = MONO
  const maxBox = Math.min(122, width * 0.31)
  const owner = text
  for (
    let length = owner.length - 1;
    length > 0 && ctx.measureText(text).width + 15 > maxBox;
    length -= 1
  ) {
    text = `${owner.slice(0, length)}…`
  }
  const box = ctx.measureText(text).width + 12
  const gap = 10
  const leftRoom = x - half - gap - box >= 10
  const rightRoom = x + half + gap + box <= width - 10
  const left =
    (leftRoom && preferLeft) || (!rightRoom && (leftRoom || x > width / 2))
  const edge = x + (left ? -half : half)
  const start = clamp(left ? edge - gap - box : edge + gap, 8, width - box - 8)
  const end = left ? start + box : start
  const tagY = [y, y - 20, y + 20, y - 40, y + 40].find(
    candidate =>
      candidate >= top + 10 &&
      candidate <= bottom - 10 &&
      occupied.every(
        tag =>
          Math.abs(candidate - tag.y) >= 20 ||
          start >= tag.end + 2 ||
          start + box <= tag.start - 2,
      ),
  )
  if (tagY === undefined) return
  occupied.push({start, end: start + box, y: tagY})
  const accent =
    tone === 'you' ? CORAL : tone === 'fallen' ? '#ffc4a7' : '#9cbcc0'
  line(
    ctx,
    [
      [edge, y],
      [end, tagY],
    ],
    accent,
  )
  ctx.beginPath()
  ctx.roundRect(start, tagY - 9, box, 18, 3)
  ctx.fillStyle =
    tone === 'you' ? CORAL : tone === 'fallen' ? '#522d29' : '#183945'
  ctx.fill()
  ctx.strokeStyle = accent
  ctx.lineWidth = 1
  ctx.stroke()
  label(ctx, text, start + 6, tagY, tone === 'you' ? INK : PAPER)
}

function guide(
  ctx: CanvasRenderingContext2D,
  pixelX: (position: number) => number,
  y: number,
  from: number,
  target: LandingWindow | null,
  x: number,
  hint: number,
  offset: number,
) {
  if (!target) return
  const [left, right] = target
  const ready = x >= left && x <= right
  const color = ready ? MINT : '#f1ccac'
  const marker = pixelX(x + offset)
  ctx.setLineDash([3, 4])
  line(
    ctx,
    [
      [pixelX(x), from],
      [marker, y - 11],
    ],
    color,
    ready ? 2 : 1,
  )
  ctx.setLineDash([])
  const a = pixelX(left + offset)
  const b = pixelX(right + offset)
  ctx.fillStyle = ready ? '#e0f1a84f' : '#e0f1a826'
  ctx.fillRect(a, y - 13, b - a, 12)
  if (hint) {
    ctx.strokeStyle = '#e0f1a8'
    ctx.globalAlpha = hint * 0.42
    ctx.strokeRect(
      a - 5 + hint * 3,
      y - 18 + hint * 3,
      b - a + 10 - hint * 6,
      22 - hint * 6,
    )
    ctx.globalAlpha = 1
  }
  line(
    ctx,
    [
      [a, y - 2],
      [a, y - 13],
      [b, y - 13],
      [b, y - 2],
    ],
    MINT,
    2,
  )
  polygon(
    ctx,
    [
      [marker - 4, y - 20],
      [marker + 4, y - 20],
      [marker, y - 14],
    ],
    color,
    null,
  )
}

function impactDust(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  age: number,
  color: string,
) {
  const t = age - IMPACT
  if (t < 0 || t > 0.54) return
  ctx.save()
  ctx.globalAlpha = 1 - t / 0.54
  ctx.strokeStyle = color
  ctx.fillStyle = color
  ctx.lineWidth = 1.5
  ctx.beginPath()
  ctx.ellipse(x, y - 1, 6 + t * 96, 3 + t * 23, 0, 0, Math.PI * 2)
  ctx.stroke()
  for (let spark = 0; spark < 16; spark += 1) {
    const direction = spark % 2 === 0 ? 1 : -1
    const px = x + direction * ((spark % 4) * 5 + (45 + spark * 6) * t)
    const py = y - (15 + spark * 5) * t + 68 * t * t
    ctx.fillRect(px, py, 2 + (spark % 3), 2 + (spark % 2))
  }
  ctx.restore()
}

function fallProgress(age: number) {
  // Cover most of the distance quickly, then give the last approach a slow beat.
  const approach = 0.34
  if (age < approach) return 0.76 * (age / approach) ** 1.7
  const hang = clamp((age - approach) / (IMPACT - approach), 0, 1)
  return 0.76 + 0.24 * (0.44 * hang + 0.56 * hang ** 2)
}

export function createYard(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d')
  const backdrop = document.createElement('canvas')
  const backdropContext = backdrop.getContext('2d')

  return ({
    stack,
    playerId,
    swing,
    practicing,
    phase,
    focus,
    x,
    drop,
    reduced,
    wind,
    weather,
    clock,
    tourOffset,
  }: Scene) => {
    if (!ctx || !backdropContext) return
    const width = canvas.clientWidth
    const height = canvas.clientHeight
    if (!width || !height) return
    const ratio = Math.min(window.devicePixelRatio || 1, 2.5)
    const bufferWidth = Math.round(width * ratio)
    const bufferHeight = Math.round(height * ratio)
    if (
      canvas.width !== bufferWidth ||
      canvas.height !== bufferHeight ||
      backdrop.width !== bufferWidth ||
      backdrop.height !== bufferHeight
    ) {
      canvas.width = backdrop.width = bufferWidth
      canvas.height = backdrop.height = bufferHeight
      backdropContext.setTransform(
        bufferWidth / width,
        0,
        0,
        bufferHeight / height,
        0,
        0,
      )
      background(backdropContext, width, height)
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.drawImage(backdrop, 0, 0)
    if (!stack) return
    ctx.setTransform(bufferWidth / width, 0, 0, bufferHeight / height, 0, 0)

    const touring = phase === 'tour'
    const aiming = phase === 'start' || phase === 'play' || phase === 'wait'
    const atCrane = aiming || phase === 'drop'
    const {tower, height: measuredHeight, gold} = drop?.before ?? stack
    const block = drop?.block ?? swing?.block
    const ownPiece =
      !drop?.remote && (block?.builderId ?? block?.id) === playerId
    const result = drop?.result
    const frosty = weather?.kind === 'ice'
    const center = width * 0.47
    const sx = yardScale(width)
    const pixelX = (position: number) => center + position * sx
    const outcome = result?.outcome
    const impact = drop && drop.age >= IMPACT
    const goldId = impact ? drop.goldIdAfter : (gold?.blockId ?? gold?.id)
    const aftermath = impact ? drop.age - IMPACT : 0
    const toppling = Boolean(impact && outcome === 'toppled')
    const lostHeight = toppling && result ? -result.delta : 0
    const rail = 67
    const groundOverview = height - 28
    const overview = clamp(
      (groundOverview - 75) / Math.max(measuredHeight, 30),
      0.08,
      TOUR_SCALE,
    )
    const zoomed = clamp(height / 142, 1.55, 3)
    let sy = touring ? TOUR_SCALE : overview + (zoomed - overview) * focus
    let crownY = touring
      ? TOUR_TOP - tourOffset
      : (groundOverview - measuredHeight * overview) * (1 - focus) +
        clamp(height * 0.57, 158, 270) * focus
    if (impact && drop.runMode && outcome === 'placed') {
      const lift = reduced ? 1 : 1 - (1 - clamp(aftermath / 0.24, 0, 1)) ** 2
      crownY += drop.block.height * sy * lift
    }
    if (toppling && !reduced && crownY + lostHeight * sy > height - 54) {
      // Pull back when the failed joint sits below the usual landing shot.
      const wideCrown = Math.max(141, crownY - 42)
      const wideScale = Math.max(
        0.36,
        (height - 54 - wideCrown) / (lostHeight + 8),
      )
      const pullback = 1 - (1 - clamp(aftermath / 0.44, 0, 1)) ** 2
      crownY += (wideCrown - crownY) * pullback
      sy += (wideScale - sy) * pullback
    }
    const ground = crownY + measuredHeight * sy
    if (weather && !practicing) {
      const liveHeight = measuredHeight + (impact ? (result?.delta ?? 0) : 0)
      milestoneBackdrop(ctx, width, height, ground, sy, liveHeight)
    }
    const cargoScale = 1.78
    const cargoY = rail + 33 + (block?.height ?? 0) * cargoScale
    const cut =
      toppling && result ? tower.length - result.fallen.length : tower.length
    const direction = result?.direction ?? 0
    const slipAge = Math.max(0, aftermath - 0.1)
    const collapseAge = Math.max(0, aftermath - 0.22)
    const jointY = crownY + lostHeight * sy
    const wobble =
      !reduced && impact && outcome !== 'missed'
        ? Math.sin(aftermath * 24) * 0.11 * Math.exp(-7 * aftermath)
        : 0
    const clipTop = atCrane ? 81 : 58
    const clipBottom = touring ? height - 44 : height

    ctx.save()
    ctx.beginPath()
    ctx.rect(0, clipTop, width, clipBottom - clipTop)
    ctx.clip()
    ruler(ctx, clipTop, clipBottom, ground, sy, measuredHeight)
    if (ground >= clipTop - 10 && ground <= clipBottom + 5) {
      foundation(ctx, width, center, ground, sx)
    }

    ctx.save()
    if (!reduced && impact && result?.quake && aftermath < 0.33) {
      const shake = (1 - aftermath / 0.33) * 4
      ctx.translate(
        shake * Math.sin(aftermath * 96),
        shake * Math.sin(aftermath * 68) * 0.4,
      )
    } else if (wobble && aftermath < 0.23) {
      const shake = (1 - aftermath / 0.23) * (toppling ? 4 : 1.7)
      ctx.translate(
        shake * Math.cos(aftermath * 82),
        shake * Math.sin(aftermath * 87),
      )
    }
    let level = 0
    const tags: Tag[] = []
    for (const [index, row] of tower.entries()) {
      const bottom = ground - level * sy
      level += row.height
      if (bottom - row.height * sy > clipBottom + 8) continue
      const heightAbove = tower.length - 1 - index
      const you = (row.builderId ?? row.id) === playerId
      const falling = index >= cut
      let px = pixelX(row.x)
      let py = bottom
      let tilt = heightAbove < 5 ? wobble * (1 - heightAbove / 5) : 0

      if (falling) {
        if (reduced && aftermath > 0.18) continue
        const t = Math.max(0, collapseAge - heightAbove * 0.024)
        tilt = reduced
          ? 0
          : direction * (aftermath * 0.58 + t * (1.5 + heightAbove * 0.17))
        px +=
          direction *
          (Math.max(0, jointY - bottom) * Math.min(0.48, Math.abs(tilt)) +
            t * (62 + heightAbove * 8))
        py += 430 * t * t
      }
      if (py < clipTop - 7 || py - row.height * sy > clipBottom + 8) continue
      const crowned = row.id === goldId
      artwork(ctx, row, px, py, sx, sy, {
        tilt,
        highlighted: you,
        frosty,
        crowned,
      })

      const tagY = py - (row.height * sy) / 2
      const tagged = row.owner
        ? touring ||
          you ||
          (heightAbove === 0 && !drop) ||
          (falling && heightAbove < 3 && aftermath < 0.77)
        : touring && index === 0
      if (
        !practicing &&
        tagged &&
        !(touring && crowned) &&
        tagY >= clipTop + 10 &&
        tagY <= clipBottom - 10
      ) {
        const odd = heightAbove % 2 === 1
        const left = falling ? odd === direction < 0 : touring && odd
        tags.push([
          px,
          tagY,
          (row.width * sx) / 2 + 6,
          row.owner ? `@${row.owner}` : 'Stone foundation',
          falling ? 'fallen' : you ? 'you' : 'crew',
          left,
        ])
      }
    }
    const broken = tower[cut]
    if (toppling && broken && aftermath < 0.67 && !reduced) {
      const seam = pixelX(broken.x)
      const spread = Math.min(21, broken.width * sx * 0.35)
      ctx.globalAlpha = 1 - aftermath / 0.67
      line(
        ctx,
        [
          [seam - spread, jointY],
          [seam - 3, jointY - 1],
          [seam + 1, jointY + 3],
          [seam + 7, jointY - 2],
          [seam + spread, jointY - 1],
        ],
        CORAL,
        2,
      )
    }
    ctx.restore()
    ctx.restore()

    if (atCrane) {
      const hook = pixelX(x)
      const trolley = hook - (reduced ? 0 : wind * 12)
      crane(ctx, width, rail, trolley)
      if (block && (!drop || drop.age < 0)) {
        const top = cargoY - block.height * cargoScale
        const halfSling = Math.min(12, (block.width * sx) / 2)
        const hint =
          phase === 'start' && !reduced ? 0.5 + 0.5 * Math.sin(clock / 230) : 0
        if (aiming && swing)
          guide(
            ctx,
            pixelX,
            crownY,
            cargoY + 3,
            swing.target,
            x,
            hint,
            windOffset(weather),
          )
        line(
          ctx,
          [
            [trolley, rail + 11],
            [hook, top - 8],
          ],
          '#f4d8ba',
          1.5,
        )
        line(
          ctx,
          [
            [hook - halfSling, top + 1],
            [hook, top - 8],
            [hook + halfSling, top + 1],
          ],
          '#f4d8ba',
          1.5,
        )
        artwork(ctx, block, hook, cargoY, sx, cargoScale, {
          tilt: reduced ? 0 : wind * 0.07,
          highlighted: ownPiece,
          frosty,
        })
      }
    }

    if (drop && drop.age >= 0 && block && result) {
      const fall = reduced
        ? clamp(drop.age / IMPACT, 0, 1)
        : fallProgress(drop.age)
      const position =
        result.landingX === undefined
          ? result.x
          : result.x + (result.landingX - result.x) * fall
      const start = pixelX(position)
      const baseY = cargoY + (crownY - cargoY) * fall
      if (!impact || outcome === 'placed') {
        artwork(
          ctx,
          block,
          start,
          baseY,
          sx,
          cargoScale + (sy - cargoScale) * fall,
          {
            tilt: wobble,
            highlighted: ownPiece,
            frosty,
            crowned: block.id === goldId,
          },
        )
      } else if (reduced && drop.runMode) {
        artwork(ctx, block, start + direction * 22, baseY + 24, sx, sy, {
          highlighted: ownPiece,
          frosty,
        })
      } else if (!reduced) {
        const t = toppling ? collapseAge : slipAge
        const speed = outcome === 'missed' ? 18 : 95
        artwork(
          ctx,
          block,
          start + direction * (t * speed + (toppling ? aftermath * 11 : 0)),
          baseY + 495 * t * t,
          sx,
          sy,
          {
            tilt: direction * (t * 3.8 + (toppling ? aftermath * 0.6 : 0)),
            highlighted: ownPiece,
            frosty,
          },
        )
      }
      if (outcome !== 'missed' && !reduced) {
        const color =
          result.precision?.grade === 'PERFECT'
            ? GOLD
            : outcome === 'placed'
              ? MINT
              : CORAL
        impactDust(ctx, start, crownY, drop.age, color)
      }
    }
    const occupied: TagBox[] = []
    for (const tag of tags)
      nameTag(ctx, width, tag, occupied, clipTop, clipBottom)
  }
}

export function drawPreview(canvas: HTMLCanvasElement, preview?: Preview) {
  const ctx = canvas.getContext('2d')
  const width = canvas.clientWidth
  const height = canvas.clientHeight
  if (!ctx || !width || !height) return
  const pixelRatio = Math.min(window.devicePixelRatio || 1, 2)
  canvas.width = Math.round(width * pixelRatio)
  canvas.height = Math.round(height * pixelRatio)
  ctx.scale(pixelRatio, pixelRatio)
  background(ctx, width, height)

  const crown = preview?.crown ?? []
  const center = width * 0.5
  const sx = Math.min(1.4, width / 222)
  const measuredHeight = crown.reduce((sum, block) => sum + block.height, 0)
  const compact = height < 72
  const baseY = height - (compact ? 7 : 20)
  const rail = compact ? 9 : 18
  const rulerTop = compact ? 17 : 37
  const sy = clamp(
    (height - (compact ? 24 : 52)) / Math.max(16, measuredHeight),
    0.12,
    2.65,
  )
  let bottom = baseY
  if (preview?.weather) {
    const ground = bottom + (preview.height - measuredHeight) * sy
    milestoneBackdrop(ctx, width, height, ground, sy, preview.height)
  }
  ruler(ctx, rulerTop, bottom + (compact ? 2 : 3), bottom, sy, measuredHeight)
  if (crown[0]?.id === 'foundation-base')
    foundation(ctx, width, center, bottom, sx)
  for (const block of crown) {
    artwork(ctx, block, center + block.x * sx, bottom, sx, sy, {
      frosty: preview?.weather?.kind === 'ice',
      crowned: block.id === (preview?.gold?.blockId ?? preview?.gold?.id),
    })
    bottom -= block.height * sy
  }
  crane(ctx, width, rail, null)
}
