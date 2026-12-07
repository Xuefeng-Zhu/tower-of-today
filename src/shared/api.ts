import type {
  Block,
  Builder,
  Drop,
  DropPrecision,
  LandingWindow,
  Outcome,
  Piece,
} from './tower.ts'
import {dailyShapeSet, SHAPES} from './tower.ts'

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
}
export type Community = {
  tower: readonly Block[]
  height: number
  builders: number
  dropped: number
  history: Activity[]
}

export type Result = {
  outcome: Outcome
  x: number
  direction: Drop['direction']
  delta: number
  fallen: ReadonlyArray<Pick<Block, 'id' | 'owner'>>
  streak: number
  precision?: DropPrecision
}

export type Preview = Pick<Community, 'height' | 'builders'> & {
  date: string
  open: boolean
  signedIn: boolean
  played: boolean
  crown: readonly Block[]
}

type TowerView = {date: string; closesAt: number; community: Community}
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

export function dailyShapesLine(date: string): string {
  const shapes = dailyShapeSet(date)
  return shapes
    ? `Daily shapes · ${shapes.map(id => SHAPES[id].name).join(' · ')}`
    : ''
}

export function resultShareText(date: string, result: Result): string {
  // Keep the receipt free of drop positions, fallen builders and tower details.
  const symbol = result.delta > 0 ? '▲' : result.delta < 0 ? '▼' : '◇'
  const sign = result.delta > 0 ? '+' : result.delta < 0 ? '−' : ''
  const score = (Math.abs(result.delta) / 10).toFixed(1)
  const grade = result.precision ? ` · ${result.precision.grade}` : ''
  const shapes = dailyShapesLine(date)
  const summary = `Daily Tower · ${date}\n${symbol} ${sign}${score} m${grade} · ${result.streak}-day streak`
  return shapes ? `${summary}\n${shapes}` : summary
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
