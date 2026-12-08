import {requestExpandedMode} from '@devvit/web/client'
import {
  dailyShapesLine,
  dayStart,
  type Preview,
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
const canvas = element<HTMLCanvasElement>('#splash-yard')
const board = element('#splash-leaderboard')
const bestRun = element('#splash-best-run')
const formatDate = new Intl.DateTimeFormat('en', {
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
})
let preview: Preview | undefined

function redraw() {
  drawPreview(canvas, preview)
}

async function refresh() {
  try {
    preview = await getPreview()
    date.dateTime = preview.date
    date.textContent = `${formatDate.format(dayStart(preview.date))} UTC`
    element<HTMLElement>('#splash-edition').hidden = true
    element<HTMLElement>('#splash-height').textContent =
      `${(preview.height / 10).toFixed(1)} m`
    element<HTMLElement>('#splash-builders').textContent = String(
      preview.builders,
    )
    stats.hidden = false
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
    button.disabled = false
  }
}

button.addEventListener('click', event => {
  requestExpandedMode(event, 'game', {title: 'Daily Tower'})
})

new ResizeObserver(redraw).observe(canvas)
window.addEventListener('focus', () => void refresh())
void refresh()
