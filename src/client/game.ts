import {canRunAsUser, navigateTo, showLoginPrompt} from '@devvit/web/client'
import {
  type Activity,
  dayStart,
  type Result,
  resultShareText,
  type Today,
} from '../shared/api.ts'
import {craneX, SHAPES} from '../shared/tower.ts'
import {getNextTower, getToday, postReceipt, submitResult} from './fetch.ts'
import {createSound} from './sound.ts'
import {
  createYard,
  type DropAnimation,
  IMPACT,
  type Phase,
  TOUR_SCALE,
  tourHeight,
} from './yard.ts'

function $<T extends HTMLElement = HTMLElement>(id: string): T {
  const element = document.getElementById(id)
  if (!element) throw new Error(`Missing game element: ${id}`)
  return element as T
}
const game = $('game')
const stage = $('stage')
const action = $<HTMLButtonElement>('action')
const aim = $('aim')
const tourScroll = $('tour-scroll')
const soundButton = $('sound')
const sound = createSound()
const draw = createYard($<HTMLCanvasElement>('yard'))
const countdown = $<HTMLTimeElement>('countdown')
const nextButton = $<HTMLButtonElement>('next-tower')
const shareInput = $<HTMLTextAreaElement>('manual-share')
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')
const dateLabel = new Intl.DateTimeFormat('en', {
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
})
const nameList = new Intl.ListFormat('en', {type: 'conjunction'})
const IDLE_DURATION = 6500
const DROP_DURATION = {placed: 1.52, toppled: 1.9, slipped: 1.37, missed: 1.25}
const IMPACT_LABEL = {
  placed: 'Checking the joint…',
  toppled: 'Joint gave way!',
  slipped: 'Slipped off the edge',
  missed: 'Clear of the tower',
}

let today: Today | undefined
let phase: Phase = 'loading'
let animationFrame = 0
let countdownTimer = 0
let idleSince = 0
let previousFrame: number | undefined
let focus = 0.72
let startedAt = 0
let visibleX = craneX(0)
let ready = false
let drop: DropAnimation | null = null
let tourOffset = 0
let drag: {y: number; offset: number} | undefined
let shareBusy = false
let copyOnly = false
let posted = false
let navigating = false

function meters(decimeters: number) {
  return `${(decimeters / 10).toFixed(1)} m`
}

function days(count: number) {
  return count + (count === 1 ? ' day' : ' days')
}

function setAction(text: string, icon: string, disabled = false) {
  $('action-text').textContent = text
  $('action-icon').textContent = icon
  action.disabled = disabled
  delete action.dataset.copied
}

function feedback(message = '') {
  $('feedback').textContent = message
  $('feedback').hidden = !message
}

function updateAim(inZone: boolean) {
  ready = inZone
  aim.dataset.ready = String(inZone)
  const hint =
    phase === 'start'
      ? 'Drop inside the bracket. It tightens as the tower grows.'
      : 'Drop when the arrow is in the bracket'
  $('aim-label').textContent = inZone
    ? 'In the zone · Drop now'
    : today?.status === 'build' && !today.target
      ? 'Aim where the block can find support'
      : hint
}

function updateCountdown() {
  clearTimeout(countdownTimer)
  if (phase !== 'result' || !today) return
  const remaining = Math.max(0, Math.ceil((today.closesAt - Date.now()) / 1000))
  countdown.hidden = !remaining
  nextButton.hidden = Boolean(remaining)
  if (!remaining) return
  const hours = Math.floor(remaining / 3600)
  const minutes = Math.floor(remaining / 60) % 60
  const seconds = remaining % 60
  countdown.dateTime = `PT${hours}H${minutes}M${seconds}S`
  countdown.textContent = [hours, minutes, seconds]
    .map(value => String(value).padStart(2, '0'))
    .join(':')
  countdownTimer = setTimeout(updateCountdown, 1000 - (Date.now() % 1000))
}

function updateTourPosition() {
  if (phase !== 'tour') return
  tourOffset = tourScroll.scrollTop
  const limit = tourScroll.scrollHeight - tourScroll.clientHeight
  $('tour-position').textContent =
    limit <= 2
      ? 'Crown to foundation'
      : tourOffset <= 2
        ? 'Crown · Scroll to explore'
        : tourOffset >= limit - 2
          ? 'Foundation · Bottom of the tower'
          : `${meters(tourOffset / TOUR_SCALE)} below the crown`
  scheduleFrame()
}

function setPhase(next: Phase) {
  phase = next
  game.dataset.phase = next
  const result = next === 'result'
  const touring = next === 'tour'
  const usingCrane = next === 'start' || next === 'play' || next === 'drop'
  const unavailable = next === 'loading' || next === 'error'
  $('hud').hidden = unavailable
  $('site-status').hidden = !unavailable
  if (unavailable)
    $('site-status').textContent =
      next === 'loading' ? 'Opening today’s tower…' : 'The yard couldn’t open'
  action.hidden = next === 'loading'
  $('manifest').hidden = !usingCrane
  $('receipt').hidden = !result
  $('history').hidden = !touring
  $('hud-side').hidden = !usingCrane
  $('wind').hidden = !usingCrane
  $('tour-open').hidden = !(result || next === 'observe' || next === 'start')
  $('early-site').hidden =
    !(usingCrane || next === 'observe') ||
    !today?.closesAt ||
    today.closesAt <= Date.now() ||
    today.community.builders > 2
  $('tour-controls').hidden = !touring
  tourScroll.hidden = !touring
  $('tour-position').hidden = !touring
  aim.hidden = !usingCrane
  delete aim.dataset.perfect
  $('next').hidden = !result
  $('manual-share').hidden = true
  feedback()
  stage.setAttribute(
    'aria-label',
    next === 'play'
      ? 'Crane controls. Tap the field or use the Drop block button.'
      : 'Tower construction site',
  )
  $('height-label').textContent =
    result || touring ? 'Today’s tower' : 'Shared tower'

  if (next === 'observe') {
    setAction(
      today?.status === 'guest' ? 'Log in to build' : 'Open today’s tower',
      '→',
    )
  } else if (next === 'start') {
    idleSince = performance.now()
    visibleX = craneX(0)
    updateAim(false)
    setAction('Start crane', '→')
  } else if (next === 'play') {
    startedAt = performance.now()
    visibleX = craneX(0)
    updateAim(false)
    setAction('Drop block', '↓')
  } else if (next === 'drop') {
    aim.dataset.ready = 'false'
    $('aim-label').textContent = 'Releasing block…'
    setAction('Dropping…', '↓', true)
  } else if (result) {
    if (posted) {
      setAction('Posted to comments', '✓', true)
      action.dataset.copied = ''
    } else {
      setAction(copyOnly ? 'Copy result' : 'Post to comments', '↗', shareBusy)
    }
  } else if (touring) {
    setAction(
      today?.status === 'played' ? 'Back to result' : 'Back to the yard',
      '←',
    )
    tourScroll.scrollTop = tourOffset
    updateTourPosition()
  }
  updateCountdown()
  scheduleFrame()
}

function activityText(entry: Activity) {
  switch (entry.outcome) {
    case 'placed':
      return `added ${meters(entry.delta)}`
    case 'toppled':
      return `knocked down ${entry.fallen} ${entry.fallen === 1 ? 'block' : 'blocks'}`
    case 'slipped':
      return 'slipped off the edge'
    default:
      return 'missed the tower'
  }
}

function updateHud(community = today?.community) {
  if (!today || !community) return
  const {date} = today
  const time = $<HTMLTimeElement>('date')
  time.dateTime = date
  time.textContent = `${dateLabel.format(dayStart(date))} UTC`
  $('height').textContent = (community.height / 10).toFixed(1)
  $('builders').textContent = String(community.builders)
  $('builder-label').textContent =
    community.builders === 1 ? 'builder' : 'builders'
  stage.setAttribute(
    'aria-description',
    `Tower height ${meters(community.height)}. ${community.builders} builders.`,
  )
  if (today.status === 'build') {
    const shape = SHAPES[today.block.shape]
    $('piece-name').textContent = shape.name
    const path = shape.vertices.map(
      ([x, y]) => `${(x + 0.5) * 100}% ${(1 - y) * 100}%`,
    )
    $('piece-icon').style.setProperty(
      '--piece-path',
      `polygon(${path.join(', ')})`,
    )
  }

  const latest = $('latest')
  const entry = community.history[0]
  latest.replaceChildren()
  if (entry) {
    const detail = document.createElement('span')
    detail.textContent =
      entry.outcome === 'placed'
        ? `+${meters(entry.delta)}`
        : activityText(entry)
    latest.dataset.outcome = entry.outcome
    latest.append(`@${entry.owner}`, detail)
  } else {
    latest.textContent = 'The yard is open'
    delete latest.dataset.outcome
  }
}

function resultText(result: Result): [string, string] {
  if (result.outcome === 'placed')
    return ['Block placed!', `+${meters(result.delta)}`]
  if (result.outcome === 'toppled') {
    const count = result.fallen.length
    return [
      count === 1 ? '1 block fell' : `${count} blocks fell`,
      `−${meters(-result.delta)}`,
    ]
  }
  return [
    result.outcome === 'slipped' ? 'Off the edge' : 'Missed the tower',
    '0.0 m',
  ]
}

function prepareTour() {
  if (!today) return
  const {community, player} = today
  const entries = community.history.map(entry => {
    const row = document.createElement('li')
    const name = document.createElement('strong')
    const detail = document.createElement('span')
    name.textContent = `@${entry.owner}`
    detail.textContent = activityText(entry)
    row.dataset.outcome = entry.outcome
    row.append(name, detail)
    return row
  })
  $('history-list').replaceChildren(...entries)
  $('empty-log').hidden = entries.length > 0

  $('tour-track').style.height = `${tourHeight(community.height)}px`
  let level = community.height
  const owners = [...community.tower].reverse().map(block => {
    const item = document.createElement('li')
    const you = block.id === player?.id ? 'Your block, ' : ''
    const owner = block.owner ? `@${block.owner}` : 'Stone foundation'
    item.textContent = `${you}${owner} at ${meters(level)}`
    level -= block.height
    return item
  })
  $('tour-owners').replaceChildren(...owners)
  tourOffset = 0
}

function showResult(moveFocus = true) {
  if (today?.status !== 'played') return
  const {result, community} = today
  posted = today.shared
  if (!moveFocus) focus = 0
  const [title, score] = resultText(result)
  game.dataset.outcome = result.outcome
  const precision = result.precision
  game.dataset.grade = precision?.grade ?? ''
  $('outcome').textContent = precision?.grade ?? title
  $('result-label').textContent =
    precision?.grade === 'MISS' ? title : 'Your daily drop'
  const offset = $('precision')
  const offsetPercent = precision?.offsetPercent
  offset.hidden = offsetPercent == null
  offset.textContent =
    offsetPercent == null ? '' : `${offsetPercent}% off center`
  $('score').textContent = score
  $('score').setAttribute('aria-label', `Height change: ${score}`)
  const fallen = result.fallen.map(row => `@${row.owner}`)
  const hasRoster = fallen.length > 3
  $('fallen-row').hidden = !fallen.length
  $('fallen').textContent = nameList.format(
    hasRoster ? fallen.slice(0, 2) : fallen,
  )
  $('fallen-more').hidden = !hasRoster
  if (hasRoster) {
    $('fallen-more').textContent = `See all ${fallen.length}`
    $('fallen-title').textContent = title
    $('fallen-owners').replaceChildren(
      ...fallen.map(owner => {
        const row = document.createElement('li')
        row.textContent = owner
        return row
      }),
    )
  }
  $('result-builders').textContent =
    community.builders + (community.builders === 1 ? ' builder' : ' builders')
  $('result-streak').textContent = days(result.streak)
  updateHud()
  setPhase('result')
  if (moveFocus) $('outcome').focus({preventScroll: true})
}

function scheduleFrame() {
  if (!animationFrame) animationFrame = requestAnimationFrame(render)
}

function updateWind(strength: number) {
  const direction = strength < 0 ? '←' : '→'
  const level = String(Math.min(3, 1 + Math.floor(Math.abs(strength) * 3)))
  const indicator = $('wind')
  if (indicator.dataset.level !== level) indicator.dataset.level = level
  if ($('wind-arrow').textContent !== direction)
    $('wind-arrow').textContent = direction
}

function land({outcome, precision}: Result) {
  const perfect = precision?.grade === 'PERFECT'
  aim.toggleAttribute('data-perfect', perfect)
  $('aim-label').textContent = perfect
    ? 'Perfect landing!'
    : IMPACT_LABEL[outcome]
  sound.play(perfect ? 'perfect' : outcome)
  if (
    !reducedMotion.matches &&
    navigator.vibrate &&
    (navigator.userActivation?.hasBeenActive ?? true)
  ) {
    if (perfect) navigator.vibrate([24, 50, 36])
    else if (outcome === 'placed') navigator.vibrate(24)
    else if (outcome === 'slipped') navigator.vibrate(16)
    else if (outcome === 'toppled') navigator.vibrate([34, 80, 24, 65, 18])
  }
}

function render(now: number) {
  animationFrame = 0
  const reduced = reducedMotion.matches
  const dt = Math.min(50, now - (previousFrame ?? now - 16))
  previousFrame = now

  if (phase === 'play' && today?.status === 'build') {
    visibleX = craneX(now - startedAt)
    const target = today.target
    const inZone = Boolean(
      target && visibleX >= target[0] && visibleX <= target[1],
    )
    if (inZone !== ready) {
      updateAim(inZone)
      if (inZone) sound.play('zone')
    }
  }
  if (drop) {
    const elapsed = Math.max(0, now - drop.lastFrame) / 1000
    drop.age += elapsed * (reduced ? 2.5 : 1)
    drop.lastFrame = now
    if (!drop.landed && drop.age >= IMPACT) {
      drop.landed = true
      land(drop.today.result)
    }
    if (drop.age >= DROP_DURATION[drop.today.result.outcome]) {
      today = drop.today
      drop = null
      showResult()
    }
  }

  const idle = phase === 'start' ? Math.min(now - idleSince, IDLE_DURATION) : 0
  const clock = phase === 'start' ? idle : now - startedAt
  const wind = reduced
    ? 0.31
    : Math.sin(clock / 1010 + 0.7) * 0.77 + Math.sin(clock / 431) * 0.22
  if (phase === 'start' || phase === 'play' || phase === 'drop')
    updateWind(wind)

  const targetFocus =
    phase === 'start' ? 0.72 : phase === 'play' || phase === 'drop' ? 1 : 0
  focus += (targetFocus - focus) * Math.min(1, dt / 80)
  if (reduced || Math.abs(targetFocus - focus) < 0.004) focus = targetFocus
  draw({
    today,
    phase,
    focus,
    x: visibleX,
    drop,
    reduced,
    wind,
    clock,
    tourOffset,
  })
  if (
    phase === 'play' ||
    drop ||
    focus !== targetFocus ||
    (!reduced && idle > 0 && idle < IDLE_DURATION)
  ) {
    scheduleFrame()
  }
}

async function openSite() {
  setPhase('loading')
  setAction('Opening the site…', '', true)
  try {
    today = await getToday()
    if (today.status === 'played') showResult(false)
    else {
      updateHud()
      setPhase(today.status === 'build' ? 'start' : 'observe')
    }
  } catch {
    setPhase('error')
    feedback('Check your connection and try again.')
    setAction('Try again', '↻')
  }
}

async function releaseBlock() {
  if (phase !== 'play') return
  sound.wake('release')
  const x = visibleX
  setPhase('drop')
  try {
    const response = await submitResult({x})
    if (response.status === 'submitted') {
      drop = {
        lastFrame: performance.now(),
        age: 0,
        landed: false,
        before: response.before,
        block: response.block,
        today: response.today,
      }
      updateHud(response.before)
      $('aim-label').textContent = 'Block away…'
      scheduleFrame()
      return
    }

    today = response.today
    if (response.status === 'already-played') {
      showResult()
      return
    }
    updateHud()
    setPhase('observe')
    feedback('This tower is closed for ranked drops.')
    action.focus({preventScroll: true})
  } catch {
    try {
      today = await getToday()
      if (today.status === 'played') {
        showResult()
        return
      }
      updateHud()
    } catch {
      // Keep the current scene available while the connection recovers.
    }
    setPhase(today?.status === 'build' ? 'start' : 'observe')
    feedback('Couldn’t save your drop. Try again.')
    action.focus({preventScroll: true})
  }
}

function copyWithSelection(input: HTMLTextAreaElement) {
  input.hidden = false
  input.focus({preventScroll: true})
  input.select()
  input.setSelectionRange(0, input.value.length)
  try {
    return document.execCommand('copy')
  } catch {
    return false
  }
}

async function share(event: MouseEvent) {
  if (today?.status !== 'played' || shareBusy || posted) return
  shareBusy = true
  setAction(copyOnly ? 'Copying…' : 'Posting…', '↗', true)
  try {
    if (!copyOnly && (await canRunAsUser(event))) {
      const response = await postReceipt()
      if (response.status === 'posted') {
        posted = true
        today.shared = true
        if (game.dataset.phase === 'result') {
          setAction('Posted to comments', '✓', true)
          action.dataset.copied = ''
          feedback('Your result is in the comments.')
        }
        return
      }
    }
  } catch {
    // Permission errors and Reddit failures use the same copy fallback.
  } finally {
    shareBusy = false
  }
  copyOnly = true
  shareInput.value = resultShareText(today.date, today.result)
  await copyReceipt()
}

async function copyReceipt() {
  const input = shareInput
  let copied = false
  try {
    if (navigator.clipboard) {
      await navigator.clipboard.writeText(input.value)
      copied = true
    }
  } catch {
    // Restricted webviews can use the selected text instead.
  }
  if (phase !== 'result') return
  if (!copied) copied = copyWithSelection(input)
  if (copied) {
    input.hidden = true
    setAction('Copied for comments', '✓')
    action.dataset.copied = ''
    feedback()
    $('announcement').textContent = 'Result copied. Paste it into the comments.'
    action.focus({preventScroll: true})
  } else {
    setAction('Copy result', '↗')
    feedback('Copy the selected text, then paste it into the comments.')
  }
}

function refreshSoundButton() {
  soundButton.setAttribute('aria-pressed', String(sound.muted))
  soundButton.title = sound.muted ? 'Unmute sound' : 'Mute sound'
  soundButton.setAttribute('aria-label', soundButton.title)
}

soundButton.addEventListener('click', () => {
  sound.toggle()
  refreshSoundButton()
})
refreshSoundButton()

action.addEventListener('click', event => {
  if (phase === 'start') {
    sound.wake('start')
    setPhase('play')
  } else if (phase === 'play') void releaseBlock()
  else if (phase === 'result') void share(event)
  else if (phase === 'tour') {
    const back =
      today?.status === 'played'
        ? 'result'
        : today?.status === 'build'
          ? 'start'
          : 'observe'
    setPhase(back)
    $('tour-open').focus({preventScroll: true})
  } else if (phase === 'observe') {
    if (today?.status === 'guest') showLoginPrompt()
    else void openNextTower()
  } else if (phase === 'error') void openSite()
})

action.addEventListener('keydown', event => {
  if (event.repeat && (event.key === 'Enter' || event.key === ' '))
    event.preventDefault()
})

stage.addEventListener('pointerdown', event => {
  if (phase !== 'play' || !event.isPrimary || event.button !== 0) return
  event.preventDefault()
  void releaseBlock()
})

$('tour-open').addEventListener('click', () => {
  prepareTour()
  setPhase('tour')
  tourScroll.focus({preventScroll: true})
})
$('tour-top').addEventListener('click', () => {
  tourScroll.scrollTop = 0
  tourScroll.focus({preventScroll: true})
})
$('tour-base').addEventListener('click', () => {
  tourScroll.scrollTop = tourScroll.scrollHeight
  tourScroll.focus({preventScroll: true})
})
$('fallen-more').addEventListener('click', () =>
  $<HTMLDialogElement>('fallen-dialog').showModal(),
)
tourScroll.addEventListener('scroll', updateTourPosition, {passive: true})
tourScroll.addEventListener('pointerdown', event => {
  if (
    event.pointerType !== 'mouse' ||
    event.button !== 0 ||
    event.clientX >= tourScroll.getBoundingClientRect().right - 10
  )
    return
  drag = {y: event.clientY, offset: tourScroll.scrollTop}
  tourScroll.setPointerCapture(event.pointerId)
  tourScroll.dataset.dragging = ''
})
tourScroll.addEventListener('pointermove', event => {
  if (drag) tourScroll.scrollTop = drag.offset + drag.y - event.clientY
})
tourScroll.addEventListener('lostpointercapture', () => {
  drag = undefined
  delete tourScroll.dataset.dragging
})

async function openNextTower() {
  if (navigating) return
  navigating = true
  try {
    const next = await getNextTower()
    if (next.url) navigateTo(next.url)
    else feedback('Today’s tower is opening. Try again in a moment.')
  } catch {
    feedback('Couldn’t open the new tower. Try again.')
  } finally {
    navigating = false
  }
}

nextButton.addEventListener('click', () => void openNextTower())

new ResizeObserver(() => {
  updateTourPosition()
  scheduleFrame()
}).observe(stage)
reducedMotion.addEventListener('change', scheduleFrame)
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) updateCountdown()
})
void openSite()
