import {type MilestoneHeight, milestoneName} from './milestones.ts'
import type {
  Block,
  Builder,
  Drop,
  DropPrecision,
  Gold,
  LandingWindow,
  Outcome,
  Piece,
  Weather,
} from './tower.ts'
import {dailyShapeSet, dailyWeather, SHAPES} from './tower.ts'

export const DAY_MS = 86_400_000
export const CRANE_TURN_MS = 10_000

export function utcDate(timestamp = Date.now()): string {
  return new Date(timestamp).toISOString().slice(0, 10)
}

export function dayStart(date: string): number {
  return Date.parse(`${date}T00:00:00Z`)
}

export type ErrorRsp = {error: string}
export type Activity = {
  owner: string
  outcome: Outcome
  delta: number
  fallen: number
  milestone?: MilestoneHeight
  runLanded?: number
}
export type Community = {
  tower: readonly Block[]
  height: number
  builders: number
  dropped: number
  history: Activity[]
  gold?: Gold
  highestMilestone?: MilestoneHeight
}

export type Result = {
  outcome: Outcome
  x: number
  direction: Drop['direction']
  delta: number
  fallen: ReadonlyArray<Pick<Block, 'id' | 'owner'>>
  streak: number
  precision?: DropPrecision
  landingX?: number
  quake?: true
  milestone?: MilestoneHeight
}

export type RunScore = Builder & {landed: number}
export const TOP_RUNS = 3
export type Leaderboard = {top: RunScore[]; rank: number | null}
export type RunProgress = {landed: number; dropIndex: number}
export type RunReceipt = {landed: number; milestones: MilestoneHeight[]}

export type CraneHolder = {
  player: Builder
  block: Piece
  dropIndex: number
  lease: number
  expiresAt: number
}
export type CraneView = {
  revision: number
  towerVersion: number
  serverTime: number
  holder: CraneHolder | null
  queue: Builder[]
}
export type LiveDrop = {
  player: Builder
  block: Piece
  result: Omit<Result, 'streak' | 'fallen'> & {
    fallen: Array<Pick<Block, 'id' | 'owner'>>
  }
}
export type CraneUpdate = {
  crane: CraneView
  community?: Community
  drop?: LiveDrop
}
export type CraneEvent = Pick<CraneUpdate, 'crane' | 'drop'> & {
  // A drop preserves the base of the previous tower and may add one block.
  change?: Omit<Community, 'tower'> & {retained: number; placed?: Block}
}

export type Preview = Pick<
  Community,
  'height' | 'builders' | 'gold' | 'highestMilestone'
> & {
  date: string
  open: boolean
  signedIn: boolean
  played: boolean
  crown: readonly Block[]
  weather?: Weather
  leaderboard?: Leaderboard
  runActive?: boolean
  buildingNow?: number
}

export type TowerView = {
  date: string
  closesAt: number
  community: Community
  weather?: Weather
  leaderboard?: Leaderboard
  towerVersion?: number
}
export type Building = TowerView & {
  status: 'build'
  player: Builder
  block: Piece
  target: LandingWindow | null
  run?: RunProgress & {nextBlock: Piece}
}
export type Played = TowerView & {
  status: 'played'
  player: Builder
  result: Result
  shared: boolean
  run?: RunReceipt
}
export type Today =
  | Building
  | Played
  | (TowerView & {status: 'guest' | 'closed'; player: Builder | null})
export type DropInput = {x: number; dropIndex?: number; lease?: number}
export type RunDrop = {
  status: 'run-drop'
  today: Building | Played
  before: Community
  block: Piece
  result: Result
  dropIndex: number
  crane?: CraneView
}
export type DropResponse =
  | {status: 'submitted'; today: Played; before: Community; block: Piece}
  | {status: 'already-played'; today: Played}
  | {status: 'closed'; today: Today}
  | RunDrop

export type NextTower = {url: string | null}
export type ShareResponse = {status: 'posted' | 'copy'}
export type JoinPrompt = {subreddit: string | null}
export type JoinResponse = {status: 'joined'}

export function dailyShapesLine(date: string, label = 'Daily shapes'): string {
  const shapes = dailyShapeSet(date)
  return shapes
    ? `${label} · ${shapes.map(id => SHAPES[id].name).join(' · ')}`
    : ''
}

export function weatherLabel(weather: Weather): string {
  switch (weather.kind) {
    case 'wind':
      return `Wind ${weather.offset < 0 ? '←' : '→'} ${Math.abs(weather.offset) / 10} m`
    case 'ice':
      return 'Ice'
    case 'quake':
      return 'Quake'
    default:
      return 'Calm'
  }
}

export function weatherLegend(weather: Weather): string {
  const label = weatherLabel(weather)
  switch (weather.kind) {
    case 'wind':
      return `${label} · Aim upwind`
    case 'ice':
      return `${label} · Slippery landings`
    case 'quake':
      return `${label} · Joints shake on impact`
    default:
      return `${label} · Normal landings`
  }
}

export function resultShareText(
  date: string,
  result: Result,
  holdsGold = false,
  run?: RunReceipt,
): string {
  // Keep the receipt free of drop positions, fallen builders and tower details.
  const symbol = result.delta > 0 ? '▲' : result.delta < 0 ? '▼' : '◇'
  const sign = result.delta > 0 ? '+' : result.delta < 0 ? '−' : ''
  const score = (Math.abs(result.delta) / 10).toFixed(1)
  const grade = result.precision ? ` · ${result.precision.grade}` : ''
  const shapes = dailyShapesLine(date)
  const summary = run
    ? `I stacked ${run.landed} ${run.landed === 1 ? 'block' : 'blocks'} on today's tower 🏗️ · ${result.streak}-day streak\nDaily Tower · ${date}`
    : `Daily Tower · ${date}\n${symbol} ${sign}${score} m${grade} · ${result.streak}-day streak`
  const weather = dailyWeather(date)
  const milestones = run?.milestones
    .map(milestoneName)
    .filter(name => name !== undefined)
  return [
    summary,
    shapes,
    weather && weatherLabel(weather),
    weather && holdsGold && 'I hold the gold block!',
    milestones?.length &&
      `I reached ${new Intl.ListFormat('en').format(milestones)}!`,
  ]
    .filter(Boolean)
    .join('\n')
}

export const Endpoint = {
  Preview: '/api/preview',
  Today: '/api/today',
  Drop: '/api/drop',
  Crane: '/api/crane',
  Share: '/api/share',
  Join: '/api/join',
  Next: '/api/next',
  OnAppInstall: '/internal/on/app/install',
  OnMenuNewPost: '/internal/on/menu/new-post',
  OnDailyPost: '/internal/scheduler/daily-post',
} as const
