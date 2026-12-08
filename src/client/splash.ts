import {requestExpandedMode} from '@devvit/web/client'
import {
  dailyShapesLine,
  dayStart,
  type Preview,
  utcDate,
  weatherLegend,
} from '../shared/api.ts'
import {getPreview} from './fetch.ts'
import {showLeaderboard} from './leaderboard.ts'
import {showMilestoneProgress} from './milestones.ts'
import {drawPreview} from './yard.ts'

function element<T extends HTMLElement = HTMLElement>(selector: string): T {
  const node = document.querySelector<T>(selector)
  if (!node) throw new Error(`Missing splash element: ${selector}`)
  return node
}

const button = element<HTMLButtonElement>('#start-btn')
const label = element<HTMLElement>('#start-label')
const date = element<HTMLTimeElement>('#splash-date')
const stats = element<HTMLDListElement>('#splash-stats')
const shapes = element<HTMLElement>('#splash-shapes')
const weather = element<HTMLElement>('#splash-weather')
const gold = element<HTMLElement>('#splash-gold')
const milestones = element<HTMLElement>('#splash-milestones')
const note = element<HTMLElement>('#splash-note')
const activity = element<HTMLElement>('#splash-activity')
const canvas = element<HTMLCanvasElement>('#splash-yard')
const board = element('#splash-leaderboard')
const bestRun = element('#splash-best-run')
const formatDate = new Intl.DateTimeFormat('en', {
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
})
let preview: Preview | undefined
let refreshTimer = 0
let refreshing = false

function showDate(postDate: string) {
  date.dateTime = postDate
  date.textContent = `${formatDate.format(dayStart(postDate))} UTC`
}

showDate(utcDate())

function redraw() {
  drawPreview(canvas, preview)
}

async function refresh() {
  if (refreshing) return
  refreshing = true
  clearTimeout(refreshTimer)
  try {
    preview = await getPreview()
    showDate(preview.date)
    element<HTMLElement>('#splash-height').textContent =
      `${(preview.height / 10).toFixed(1)} m`
    element<HTMLElement>('#splash-builders').textContent = String(
      preview.builders,
    )
    stats.hidden = false
    activity.textContent = preview.buildingNow
      ? `${preview.buildingNow} building now`
      : ''
    activity.hidden = !activity.textContent
    shapes.textContent = dailyShapesLine(
      preview.date,
      preview.weather ? 'Shapes' : undefined,
    )
    shapes.hidden = !shapes.textContent
    weather.textContent = preview.weather ? weatherLegend(preview.weather) : ''
    weather.hidden = !weather.textContent
    gold.textContent = preview.gold ? `Gold: u/${preview.gold.name}` : ''
    gold.hidden = !gold.textContent
    gold.title = gold.textContent
    milestones.hidden = !preview.weather
    if (preview.weather) {
      showMilestoneProgress(
        milestones,
        preview.height,
        preview.highestMilestone,
      )
      document.body.dataset.weather = preview.weather.kind
    }
    document.body.toggleAttribute('data-runs', !!preview.leaderboard)
    showLeaderboard(board, preview.leaderboard, bestRun)
    label.textContent = preview.played
      ? 'See your result'
      : !preview.open || !preview.signedIn
        ? 'Tour tower'
        : preview.runActive
          ? 'Resume your run'
          : preview.leaderboard
            ? 'Start your run'
            : 'Add your block'
    note.textContent = !preview.open
      ? 'This tower has closed for drops.'
      : !preview.signedIn
        ? 'Log in to build. The tour is open to everyone.'
        : preview.builders <= 2
          ? 'Be one of the first builders today.'
          : ''
    note.hidden = !note.textContent
    redraw()
  } catch {
    if (!preview) {
      label.textContent = 'Open tower'
      note.textContent = 'Live stats are unavailable.'
    }
  } finally {
    refreshing = false
    button.disabled = false
    if (preview?.open && preview.leaderboard && !document.hidden)
      refreshTimer = window.setTimeout(() => void refresh(), 6000)
  }
}

button.addEventListener('click', event => {
  requestExpandedMode(event, 'game', {title: 'Daily Tower'})
})

new ResizeObserver(redraw).observe(canvas)
window.addEventListener('focus', () => void refresh())
document.addEventListener('visibilitychange', () => {
  if (document.hidden) clearTimeout(refreshTimer)
  else void refresh()
})
void refresh()
