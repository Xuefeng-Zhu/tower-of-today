import type {MilestoneHeight} from './milestones.ts'
import type {
  Block,
  Builder,
  Drop,
  DropPrecision,
  LandingWindow,
  Outcome,
  Piece,
  Weather,
} from './tower.ts'
import {dailyShapeSet, dailyWeather, SHAPES} from './tower.ts'

export const DAY_MS = 86_400_000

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
}
export type Community = {
  tower: readonly Block[]
  height: number
  builders: number
  dropped: number
  history: Activity[]
  gold?: Builder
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
}

type TowerView = {
  date: string
  closesAt: number
  community: Community
  weather?: Weather
}
export type Today = TowerView &
  (
    | {
        status: 'build'
        player: Builder
        block: Piece
        target: LandingWindow | null
      }
    | {status: 'played'; player: Builder; result: Result; shared: boolean}
    | {status: 'guest' | 'closed'; player: Builder | null}
  )

export type Played = Extract<Today, {status: 'played'}>
export type DropInput = {x: number}
export type DropResponse =
  | {status: 'submitted'; today: Played; before: Community; block: Piece}
  | {status: 'already-played'; today: Played}
  | {status: 'closed'; today: Today}

export type NextTower = {url: string | null}
export type ShareResponse = {status: 'posted' | 'copy'}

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
): string {
  // Keep the receipt free of drop positions, fallen builders and tower details.
  const symbol = result.delta > 0 ? '▲' : result.delta < 0 ? '▼' : '◇'
  const sign = result.delta > 0 ? '+' : result.delta < 0 ? '−' : ''
  const score = (Math.abs(result.delta) / 10).toFixed(1)
  const grade = result.precision ? ` · ${result.precision.grade}` : ''
  const shapes = dailyShapesLine(date)
  const summary = `Daily Tower · ${date}\n${symbol} ${sign}${score} m${grade} · ${result.streak}-day streak`
  const weather = dailyWeather(date)
  return [
    summary,
    shapes,
    weather && weatherLabel(weather),
    weather && holdsGold && 'I hold the gold block!',
  ]
    .filter(Boolean)
    .join('\n')
}

export const Endpoint = {
  Preview: '/api/preview',
  Today: '/api/today',
  Drop: '/api/drop',
  Share: '/api/share',
  Next: '/api/next',
  OnAppInstall: '/internal/on/app/install',
  OnMenuNewPost: '/internal/on/menu/new-post',
  OnDailyPost: '/internal/scheduler/daily-post',
} as const
