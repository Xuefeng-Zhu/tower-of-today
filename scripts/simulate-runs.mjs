import {DAY_MS, dayStart, utcDate} from '../src/shared/api.ts'
import {MILESTONES} from '../src/shared/milestones.ts'
import {
  dailyWeather,
  generateFoundation,
  landingWindow,
  playerBlock,
  resolveDrop,
  TRAVEL,
  towerHeight,
  windOffset,
} from '../src/shared/tower.ts'

const dailyTraffic = [10, 20, 30, 40]

function aimErrors(seed) {
  let state = seed >>> 0
  const roll = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return (state + 1) / 4294967297
  }
  return () =>
    8 * Math.sqrt(-2 * Math.log(roll())) * Math.cos(2 * Math.PI * roll())
}

function simulate(date, builders, seed, runMode) {
  const weather = dailyWeather(date)
  let tower = generateFoundation(date)
  let peak = towerHeight(tower)
  const scores = []
  const endings = {missed: 0, slipped: 0, toppled: 0}
  for (let first = 0; first < builders; first += 4) {
    // A few overlapping builders share the tower while each finishes their run.
    const group = Array.from(
      {length: Math.min(4, builders - first)},
      (_, i) => {
        const index = first + i
        return {
          player: {id: `t2_builder_${index}`, name: 'Builder'},
          error: aimErrors(seed + Math.imul(index, 0x9e3779b9)),
          landed: 0,
          active: true,
        }
      },
    )
    while (group.some(builder => builder.active)) {
      for (const builder of group) {
        if (!builder.active) continue
        const {player, landed, error} = builder
        const piece = playerBlock(date, player, landed)
        const bracket = landingWindow(tower, piece, weather, runMode)
        const center = bracket
          ? (bracket[0] + bracket[1]) / 2
          : tower.at(-1).x - windOffset(weather)
        const x = Math.max(
          -TRAVEL,
          Math.min(TRAVEL, Math.round(center + error())),
        )
        const drop = resolveDrop(tower, piece, x, weather, runMode)
        tower = drop.tower
        if (drop.outcome === 'placed') {
          builder.landed += 1
          peak = Math.max(peak, towerHeight(tower))
          if (builder.landed >= 1000)
            throw new Error('Run reached 1,000 blocks')
        } else {
          endings[drop.outcome] += 1
          scores.push(builder.landed)
          builder.active = false
        }
      }
    }
  }
  return {weather: weather.kind, builders, scores, peak, endings}
}

export function simulateRuns({
  dayCount = 28,
  traffic = dailyTraffic,
  replicates = 4,
  runMode = true,
} = {}) {
  const days = []
  for (let day = 0; day < dayCount; day += 1) {
    const date = utcDate(dayStart('2026-12-09') + day * DAY_MS)
    for (const builders of traffic) {
      for (let i = 0; i < replicates; i += 1) {
        const seed = 0xdec82026 + day * 4096 + builders * 32 + i
        days.push(simulate(date, builders, seed, runMode))
      }
    }
  }
  return days
}

function percentile(sorted, probability) {
  return sorted[Math.ceil(probability * sorted.length) - 1]
}

export function summarizeRuns(days) {
  const runTable = {}
  for (const weather of ['calm', 'wind', 'ice', 'quake', 'all']) {
    const sample = days.filter(
      day => weather === 'all' || day.weather === weather,
    )
    const scores = sample.flatMap(day => day.scores).sort((a, b) => a - b)
    runTable[weather] = {
      runs: scores.length,
      p25: percentile(scores, 0.25),
      median: percentile(scores, 0.5),
      p75: percentile(scores, 0.75),
      p90: percentile(scores, 0.9),
      p99: percentile(scores, 0.99),
      longest: scores.at(-1),
      topple: `${((100 * sample.reduce((sum, day) => sum + day.endings.toppled, 0)) / scores.length).toFixed(1)}%`,
    }
  }
  return runTable
}

if (import.meta.main) {
  const days = simulateRuns({runMode: !process.argv.includes('--old-bracket')})
  console.table(summarizeRuns(days))

  const heightTable = {}
  for (const builders of dailyTraffic) {
    const peaks = days
      .filter(day => day.builders === builders)
      .map(day => day.peak)
      .sort((a, b) => a - b)
    heightTable[builders] = {
      towers: peaks.length,
      'median peak m': percentile(peaks, 0.5) / 10,
      'p90 peak m': percentile(peaks, 0.9) / 10,
      'max peak m': peaks.at(-1) / 10,
      ...Object.fromEntries(
        MILESTONES.map(({height}) => [
          `${height / 10} m`,
          peaks.filter(peak => peak >= height).length,
        ]),
      ),
    }
  }
  console.table(heightTable)
}
