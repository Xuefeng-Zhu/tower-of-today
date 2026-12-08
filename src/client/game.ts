import * as platform from '@devvit/web/client'
import {
  type Activity,
  type Building,
  CRANE_TURN_MS,
  type CraneEvent,
  type CraneUpdate,
  type CraneView,
  dayStart,
  type JoinPrompt,
  type Played,
  type Result,
  resultShareText,
  type Today,
  weatherLegend,
} from '../shared/api.ts'
import {milestoneName} from '../shared/milestones.ts'
import {
  craneX,
  type DropPrecision,
  landingWindow,
  type Piece,
  SHAPES,
  windOffset,
} from '../shared/tower.ts'
import {
  getJoinPrompt,
  getNextTower,
  getToday,
  joinCommunity,
  postReceipt,
  submitResult,
  syncCrane,
} from './fetch.ts'
import {showLeaderboard} from './leaderboard.ts'
import {showMilestoneProgress} from './milestones.ts'
import {practiceBase, practiceDrop, practiceSwing} from './practice.ts'
import {createSound} from './sound.ts'
import {
  createYard,
  type DropAnimation,
  IMPACT,
  type Phase,
  TOUR_SCALE,
  tourBlockBounds,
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
const warmUpButton = $<HTMLButtonElement>('warm-up')
const joinButton = $<HTMLButtonElement>('join-community')
const aim = $('aim')
const turnStatus = $('turn-status')
const turnHolder = $('turn-holder')
const turnQueue = $('turn-queue')
const weatherHud = $('weather')
const milestones = $('milestones')
const tourScroll = $('tour-scroll')
const tourGold = $<HTMLButtonElement>('tour-gold')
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
const RUN_PLACED_DURATION = 0.86
const IMPACT_LABEL = {
  placed: 'Checking the joint…',
  toppled: 'Joint gave way!',
  slipped: 'Slipped off the edge',
  missed: 'Clear of the tower',
}
const {
  canRunAsUser,
  connectRealtime,
  context,
  disconnectRealtime,
  navigateTo,
  showLoginPrompt,
  showToast,
} = platform

type Practice = {
  swing: ReturnType<typeof practiceSwing>
  stack: ReturnType<typeof practiceDrop>['stack']
}
type ActiveDrop = DropAnimation &
  (
    | {kind: 'daily'; today: Building | Played}
    | ({kind: 'practice'} & ReturnType<typeof practiceDrop>)
  )

let today: Today | undefined
let practice: Practice | null = null
let phase: Phase = 'loading'
let animationFrame = 0
let countdownTimer = 0
let idleSince = 0
let previousFrame: number | undefined
let focus = 0.72
let startedAt = 0
let visibleX = craneX(0)
let ready = false
let drop: ActiveDrop | null = null
let tourOffset = 0
let drag: {y: number; offset: number} | undefined
let joinPrompt: JoinPrompt | null | undefined
let joinState: 'idle' | 'joining' | 'joined' = 'idle'
let shareBusy = false
let copyOnly = false
let posted = false
let navigating = false
let crane: CraneView | undefined
let pendingTower: CraneUpdate | undefined
let remoteDrop: DropAnimation | null = null
let clockOffset = 0
let playingLease: number | undefined
let waitedForTurn = false
let joining = false
let syncing = false
let realtimeConnected = false
let subscribed = false
let craneTimer = 0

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

function currentSwing() {
  return practice?.swing ?? (today?.status === 'build' ? today : undefined)
}

function serverNow() {
  return Date.now() + clockOffset
}

function usingRankedCrane(): boolean {
  return (
    !practice &&
    today?.status === 'build' &&
    !!today.run &&
    (phase === 'play' || phase === 'wait' || phase === 'drop')
  )
}

function updateTurnBanner() {
  const holder = crane?.holder
  const visible =
    !practice &&
    today?.status === 'build' &&
    !!holder &&
    (phase === 'start' || phase === 'wait' || phase === 'play')
  turnStatus.hidden = !visible
  if (!visible || !holder) return
  const own = holder.player.id === today?.player?.id
  const seconds = Math.max(
    0,
    Math.ceil((holder.expiresAt - serverNow()) / 1000),
  )
  const headline = !seconds
    ? 'Passing the crane…'
    : own
      ? `Your turn! — ${seconds}s`
      : `u/${holder.player.name}’s turn — ${seconds}s`
  const index =
    crane?.queue.findIndex(player => player.id === today?.player?.id) ?? -1
  const ahead =
    index < 0 ? [] : [holder.player, ...(crane?.queue.slice(0, index) ?? [])]
  const queue = ahead.length
    ? `Your turn after ${ahead.map(player => `u/${player.name}`).join(', ')}`
    : ''
  if (turnHolder.textContent !== headline) turnHolder.textContent = headline
  if (turnQueue.textContent !== queue) {
    turnQueue.textContent = queue
    if (queue) $('announcement').textContent = queue
  }
  turnStatus.toggleAttribute('data-your-turn', own && seconds > 0)
}

function scheduleCraneSync() {
  if (!usingRankedCrane() || document.hidden) {
    clearTimeout(craneTimer)
    craneTimer = 0
    return
  }
  if (craneTimer) return
  const untilExpiry = (crane?.holder?.expiresAt ?? 0) - serverNow()
  craneTimer = window.setTimeout(
    () => {
      craneTimer = 0
      void refreshCrane()
    },
    Math.min(
      realtimeConnected ? 4000 : 2000,
      untilExpiry > 0 ? Math.max(100, untilExpiry) : Infinity,
    ),
  )
}

function reconcileTurn() {
  if (
    !usingRankedCrane() ||
    joining ||
    phase === 'drop' ||
    today?.status !== 'build' ||
    !crane ||
    document.hidden
  )
    return
  const holder = crane.holder
  const own =
    holder?.player.id === today.player.id &&
    holder.dropIndex === today.run?.dropIndex
  const queued = crane.queue.some(player => player.id === today?.player?.id)
  const canDrop =
    own &&
    holder.expiresAt > serverNow() &&
    !remoteDrop &&
    (today.towerVersion ?? 0) >= crane.towerVersion
  if (phase === 'play' && (!canDrop || holder.lease !== playingLease)) {
    waitedForTurn = true
    setPhase('wait')
  }
  if (phase !== 'wait') return
  if (canDrop) {
    playingLease = holder.lease
    setPhase('play')
    if (waitedForTurn) {
      $('announcement').textContent = 'Your turn!'
      if (!reducedMotion.matches && !sound.muted) {
        sound.play('turn')
        if (navigator.userActivation?.hasBeenActive ?? true)
          navigator.vibrate?.(20)
      }
    }
    waitedForTurn = false
    action.focus({preventScroll: true})
  } else if (queued || own) {
    waitedForTurn = true
  } else {
    setPhase('start')
    feedback('Your turn passed. Start the crane to rejoin.')
  }
}

function applyLiveTower() {
  if (!pendingTower || !today || phase === 'drop') return
  const {crane: version, community, drop: liveDrop} = pendingTower
  pendingTower = undefined
  const previousVersion = today.towerVersion ?? 0
  if (!community || version.towerVersion <= previousVersion) return
  if (today.status !== 'build') return
  const before = today.community
  today = {
    ...today,
    community,
    towerVersion: version.towerVersion,
    target: landingWindow(community.tower, today.block, today.weather, true),
  }
  if (
    !practice &&
    !document.hidden &&
    !reducedMotion.matches &&
    (phase === 'wait' || phase === 'start' || phase === 'play') &&
    version.towerVersion === previousVersion + 1 &&
    liveDrop &&
    liveDrop.player.id !== today.player.id
  ) {
    const gold = community.gold
    remoteDrop = {
      remote: true,
      runMode: true,
      lastFrame: performance.now(),
      age: -0.16,
      landed: false,
      before,
      block: liveDrop.block,
      goldIdAfter: gold?.blockId ?? gold?.id,
      result: liveDrop.result,
    }
  } else remoteDrop = null
  if (!practice) updateHud()
}

function receiveCrane(update: CraneUpdate, http = false) {
  if (today?.status !== 'build') return
  if (http) clockOffset = update.crane.serverTime - Date.now()
  if (!crane || update.crane.revision >= crane.revision) crane = update.crane
  if (
    update.community &&
    (!pendingTower ||
      update.crane.towerVersion > pendingTower.crane.towerVersion)
  )
    pendingTower = update
  applyLiveTower()
  reconcileTurn()
  updateTurnBanner()
  scheduleCraneSync()
  scheduleFrame()
}

function receiveRealtime({crane: turns, drop, change}: CraneEvent) {
  const previous = pendingTower?.community ?? today?.community
  const version = pendingTower?.crane.towerVersion ?? today?.towerVersion ?? 0
  if (change && previous && turns.towerVersion === version + 1) {
    const {retained, placed, ...stats} = change
    const tower = previous.tower.slice(0, retained)
    if (placed) tower.push(placed)
    receiveCrane({crane: turns, drop, community: {...stats, tower}})
  } else {
    receiveCrane({crane: turns})
    if (turns.towerVersion > version) void refreshCrane()
  }
}

async function refreshCrane() {
  if (
    syncing ||
    joining ||
    document.hidden ||
    today?.status !== 'build' ||
    !today.run
  ) {
    scheduleCraneSync()
    return
  }
  syncing = true
  try {
    receiveCrane(await syncCrane(today.towerVersion ?? 0), true)
  } catch {
    // Check for closure at midnight. Other failures retry on the next heartbeat.
    if (serverNow() >= today.closesAt) {
      const latest = await getToday().catch(() => null)
      if (latest?.status === 'closed' && phase !== 'drop' && !practice)
        showToday(latest)
    }
  } finally {
    syncing = false
    scheduleCraneSync()
  }
}

function watchCrane() {
  if (
    subscribed ||
    today?.status !== 'build' ||
    !today.run ||
    !context.postId ||
    !connectRealtime
  )
    return
  try {
    connectRealtime<CraneEvent>({
      channel: context.postId,
      onConnect: () => {
        realtimeConnected = true
        void refreshCrane()
      },
      onDisconnect: () => {
        realtimeConnected = false
        if (subscribed && usingRankedCrane()) void refreshCrane()
      },
      onMessage: receiveRealtime,
    })
    subscribed = true
  } catch {
    realtimeConnected = false
  }
}

function stopWatchingCrane() {
  const disconnect = subscribed && context.postId
  subscribed = false
  realtimeConnected = false
  if (disconnect) disconnectRealtime?.(disconnect)
}

async function enterCrane() {
  if (today?.status !== 'build' || !today.run || joining) return
  const join = today.run.dropIndex
  const continuing = phase === 'drop'
  joining = true
  setPhase('wait')
  applyLiveTower()
  try {
    const alreadyQueued =
      continuing &&
      (crane?.holder?.player.id === today.player.id ||
        crane?.queue.some(player => player.id === today?.player?.id))
    if (!alreadyQueued)
      receiveCrane(await syncCrane(today.towerVersion ?? 0, join), true)
  } catch {
    const latest = await getToday().catch(() => null)
    if (phase === 'wait') {
      if (latest) showToday(latest)
      else setPhase('start')
      if (!latest || latest.status === 'build')
        feedback('Couldn’t reach the crane. Try again.')
    }
  } finally {
    joining = false
    if (phase === 'wait') setAction('Waiting for crane', '↓', true)
    reconcileTurn()
    scheduleCraneSync()
  }
}

function homePhase() {
  return today?.status === 'played'
    ? 'result'
    : today?.status === 'build'
      ? 'start'
      : 'observe'
}

function startPractice(next: 'start' | 'play') {
  if (!today) return
  remoteDrop = null
  practice = {swing: practiceSwing(today.date), stack: practiceBase}
  game.dataset.mode = 'practice'
  warmUpButton.textContent = 'Back to tower'
  stage.removeAttribute('aria-description')
  showPiece(practice.swing.block)
  setPhase(next)
}

function updateWarmUpButton() {
  warmUpButton.disabled = shareBusy || navigating
}

function updateAim(inZone: boolean) {
  ready = inZone
  aim.dataset.ready = String(inZone)
  const hint =
    today?.weather?.kind === 'wind'
      ? 'Aim the drift marker inside the bracket'
      : phase === 'start' && !practice
        ? 'Drop inside the bracket. It tightens as the tower grows.'
        : 'Drop when the arrow is in the bracket'
  $('aim-label').textContent =
    phase === 'wait'
      ? 'Line up your next drop'
      : inZone
        ? 'In the zone · Drop now'
        : !currentSwing()?.target
          ? 'Aim where the block can find support'
          : hint
}

function updateCountdown() {
  clearTimeout(countdownTimer)
  if (phase !== 'result' || practice || !today) return
  const remaining = Math.max(0, Math.ceil((today.closesAt - Date.now()) / 1000))
  countdown.hidden = $('next-label').hidden = !remaining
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

function positionTourGold() {
  if (phase !== 'tour' || !today) return
  const {tower, height, gold} = today.community
  let above = height
  tourGold.hidden = true
  for (const block of tower) {
    above -= block.height
    if (block.id !== (gold?.blockId ?? gold?.id)) continue
    const bounds = tourBlockBounds(stage.clientWidth, block, above)
    for (const [key, value] of Object.entries(bounds))
      tourGold.style.setProperty(key, `${value}px`)
    tourGold.hidden = false
    break
  }
}

function updateJoinButton() {
  const subreddit = joinPrompt?.subreddit
  joinButton.hidden = phase !== 'result' || !!practice || !subreddit
  if (!subreddit) return
  joinButton.disabled = joinState !== 'idle'
  joinButton.textContent =
    joinState === 'joined'
      ? 'Joined ✓'
      : joinState === 'joining'
        ? 'Joining…'
        : `Join r/${subreddit}`
}

async function loadJoinPrompt() {
  if (!context?.userId || joinPrompt !== undefined) return
  joinPrompt = null
  try {
    joinPrompt = await getJoinPrompt()
    updateJoinButton()
  } catch {
    joinPrompt = undefined
  }
}

function setPhase(next: Phase) {
  phase = next
  game.dataset.phase = next
  const practicing = practice !== null
  const result = next === 'result' && !practicing
  const practiceResult = next === 'result' && practicing
  const touring = next === 'tour'
  const canTour =
    !practicing && (result || next === 'observe' || next === 'start')
  const usingCrane =
    next === 'start' || next === 'play' || next === 'wait' || next === 'drop'
  const unavailable = next === 'loading' || next === 'error'
  $('hud').hidden = unavailable
  $('site-status').hidden = !unavailable
  if (unavailable)
    $('site-status').textContent =
      next === 'loading' ? 'Opening today’s tower…' : 'The yard couldn’t open'
  action.hidden = next === 'loading'
  warmUpButton.hidden = !(
    canTour ||
    (practicing && (next === 'start' || practiceResult))
  )
  $('fallen-more').hidden = !(
    result &&
    today?.status === 'played' &&
    today.result.fallen.length
  )
  $('secondary-actions').hidden = !canTour && warmUpButton.hidden
  const guestWarmUp = !practicing && today?.status === 'guest'
  warmUpButton.classList.toggle('prominent', guestWarmUp)
  if (!practicing)
    warmUpButton.textContent = guestWarmUp ? 'Try a warm-up swing' : 'Warm-up'
  soundButton.hidden = next === 'play' || next === 'wait' || next === 'drop'
  $('manifest').hidden = !usingCrane
  const usingRun =
    usingCrane && !practicing && today?.status === 'build' && !!today.run
  $('run-count').hidden = $('next-piece').hidden = !usingRun
  $('latest-drop').hidden = practicing || usingRun
  $('receipt').hidden = !result
  $('practice-result').hidden = !practiceResult
  $('history').hidden = !touring
  $('hud-side').hidden = !usingCrane
  $('hud-height').hidden = practicing || result
  $('practice-badge').hidden = !practicing
  $('crew-count').hidden = practicing
  $('wind').hidden = !usingCrane || !!today?.weather
  weatherHud.hidden = !usingCrane || !today?.weather
  weatherHud.textContent = today?.weather ? weatherLegend(today.weather) : ''
  milestones.hidden = unavailable || practicing || !today?.weather || result
  $('tour-open').hidden = !canTour
  $('early-site').hidden =
    practicing ||
    (next !== 'start' && next !== 'observe') ||
    !today?.closesAt ||
    today.closesAt <= Date.now() ||
    today.community.builders > 2
  $('tour-controls').hidden = !touring
  tourScroll.hidden = !touring
  $('tour-position').hidden = !touring
  aim.hidden = !usingCrane
  delete aim.dataset.perfect
  delete aim.dataset.quake
  $('next').hidden = !result
  $('manual-share').hidden = true
  feedback()
  stage.setAttribute(
    'aria-label',
    next === 'play'
      ? practicing
        ? 'Practice crane controls. Tap the field or use the Drop practice block button.'
        : 'Crane controls. Tap the field or use the Drop block button.'
      : practicing
        ? 'Practice yard'
        : 'Tower construction site',
  )
  $('height-label').textContent = touring ? 'Today’s tower' : 'Shared tower'

  if (next === 'observe') {
    setAction(
      today?.status === 'guest' ? 'Log in to build' : 'Open today’s tower',
      '→',
    )
  } else if (next === 'start') {
    idleSince = performance.now()
    visibleX = craneX(0)
    updateAim(false)
    setAction(
      practicing
        ? 'Start practice swing'
        : today?.status === 'build' && today.run?.landed
          ? 'Resume crane'
          : 'Start crane',
      '→',
    )
  } else if (next === 'play') {
    startedAt = performance.now()
    visibleX = craneX(0)
    updateAim(false)
    setAction(practicing ? 'Drop practice block' : 'Drop block', '↓')
  } else if (next === 'wait') {
    updateAim(false)
    setAction(joining ? 'Starting crane…' : 'Waiting for crane', '↓', true)
  } else if (next === 'drop') {
    aim.dataset.ready = 'false'
    $('aim-label').textContent = 'Releasing block…'
    setAction('Dropping…', '↓', true)
  } else if (practiceResult) {
    setAction('Swing again', '↻')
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
    positionTourGold()
    updateTourPosition()
  }
  updateCountdown()
  updateJoinButton()
  if (result) void loadJoinPrompt()
  updateTurnBanner()
  scheduleCraneSync()
  scheduleFrame()
}

function activityText(entry: Activity) {
  if (entry.runLanded !== undefined && entry.outcome !== 'toppled') {
    if (entry.outcome === 'placed')
      return `stacked ${entry.runLanded} in this run`
    if (entry.runLanded > 0)
      return `stacked ${entry.runLanded} before the wobble`
  }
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

function showPiece(block: Piece, prefix: 'piece' | 'next-piece' = 'piece') {
  const shape = SHAPES[block.shape]
  $(`${prefix}-name`).textContent = shape.name
  const path = shape.vertices.map(
    ([x, y]) => `${(x + 0.5) * 100}% ${(1 - y) * 100}%`,
  )
  const icon = $(`${prefix}-icon`)
  icon.dataset.shape = block.shape
  icon.style.setProperty('--piece-path', `polygon(${path.join(', ')})`)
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
  $('game-rule').textContent = today.leaderboard
    ? 'One run a day'
    : 'One block a day'
  game.toggleAttribute('data-runs', !!today.leaderboard)
  if (today.status === 'build' && !practice) {
    showPiece(today.block)
    if (today.run) {
      $('run-count').textContent = `Run: ${today.run.landed}`
      showPiece(today.run.nextBlock, 'next-piece')
    }
  }
  if (today.weather) {
    game.dataset.weather = today.weather.kind
    showMilestoneProgress(
      milestones,
      community.height,
      community.highestMilestone,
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

function showOffset(element: HTMLElement, precision?: DropPrecision) {
  const offset = precision?.offsetPercent
  element.hidden = offset == null
  element.textContent = offset == null ? '' : `${offset}% off center`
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
  showLeaderboard($('tour-leaderboard'), today.leaderboard)
  const gold = community.gold
  tourGold.setAttribute(
    'aria-label',
    gold ? `Gold block by u/${gold.name}` : '',
  )
  tourGold.setAttribute('aria-pressed', 'false')
  $('tour-gold-owner').textContent = gold ? `u/${gold.name}` : ''
  const entries = community.history.map(entry => {
    const row = document.createElement('li')
    const name = document.createElement('strong')
    const detail = document.createElement('span')
    const milestone = milestoneName(entry.milestone)
    name.textContent =
      milestone ||
      (entry.runLanded !== undefined && entry.outcome !== 'toppled')
        ? `u/${entry.owner}`
        : `@${entry.owner}`
    detail.textContent = milestone
      ? `lifted the tower into the ${milestone}`
      : activityText(entry)
    row.dataset.outcome = entry.outcome
    row.append(name)
    if (milestone) row.dataset.milestone = ''
    if (milestone || entry.runLanded !== undefined) row.append(' ')
    row.append(detail)
    return row
  })
  $('history-list').replaceChildren(...entries)
  $('empty-log').hidden = entries.length > 0

  $('tour-track').style.height = `${tourHeight(community.height)}px`
  let level = community.height
  const owners = [...community.tower].reverse().map(block => {
    const item = document.createElement('li')
    const you =
      (block.builderId ?? block.id) === player?.id ? 'Your block, ' : ''
    const crowned =
      block.id === (gold?.blockId ?? gold?.id) ? 'Gold block, ' : ''
    const owner = block.owner ? `@${block.owner}` : 'Stone foundation'
    item.textContent = `${you}${crowned}${owner} at ${meters(level)}`
    level -= block.height
    return item
  })
  $('tour-owners').replaceChildren(...owners)
  tourOffset = 0
}

function holdsGold(played: Played) {
  return played.community.gold?.id === played.player.id
}

function updateReceiptStats(played: Played) {
  const rank = played.leaderboard?.rank
  $('result-run-stat').hidden = !played.run
  $('result-blocks').textContent = String(played.run?.landed ?? '')
  $('result-rank-stat').hidden = rank == null
  $('result-rank').textContent = rank == null ? '' : `#${rank}`
  $('result-streak').textContent = days(played.result.streak)
  $('result-height').textContent = meters(played.community.height)
  $('receipt-gold').hidden = !holdsGold(played)
}

function showResult(moveFocus = true) {
  if (today?.status !== 'played') return
  stopWatchingCrane()
  const {result, run} = today
  posted = today.shared
  if (!moveFocus) focus = 0
  const [title, score] = resultText(result)
  game.dataset.outcome = result.outcome
  const precision = result.precision
  game.dataset.grade = precision?.grade ?? ''
  $('outcome').textContent = run
    ? 'Run complete'
    : precision && precision.grade !== 'MISS'
      ? precision.grade
      : title
  $('result-ending').hidden = !run
  $('result-ending').textContent = run ? title : ''
  showOffset(
    $('precision'),
    run || precision?.grade === 'MISS' ? undefined : precision,
  )
  const reached = run
    ? run.milestones.map(milestoneName).filter(name => name !== undefined)
    : []
  const milestone = run
    ? nameList.format(reached)
    : milestoneName(result.milestone)
  const milestoneReceipt = $('receipt-milestone')
  milestoneReceipt.textContent = milestone ? `Reached ${milestone}` : ''
  milestoneReceipt.hidden = !milestone
  $('score').hidden = !!run || result.delta === 0
  $('score').textContent = score
  $('score').setAttribute('aria-label', `Height change: ${score}`)
  const fallen = result.fallen.map(row =>
    row.owner ? `@${row.owner}` : 'Unknown builder',
  )
  if (fallen.length) {
    const seeFallen = $('fallen-more')
    seeFallen.textContent =
      fallen.length === 1 ? 'See fallen block' : `See all ${fallen.length}`
    seeFallen.setAttribute(
      'aria-label',
      fallen.length === 1
        ? 'See fallen block'
        : `See all ${fallen.length} fallen blocks`,
    )
    $('fallen-title').textContent = title
    $('fallen-owners').replaceChildren(
      ...fallen.map(owner => {
        const row = document.createElement('li')
        row.textContent = owner
        return row
      }),
    )
  }
  updateReceiptStats(today)
  updateHud()
  setPhase('result')
  if (moveFocus) $('outcome').focus({preventScroll: true})
}

async function refreshRunReceipt() {
  const shown = today
  if (
    shown?.status !== 'played' ||
    !shown.run ||
    phase !== 'result' ||
    practice
  )
    return
  const latest = await getToday().catch(() => null)
  if (
    today !== shown ||
    phase !== 'result' ||
    practice ||
    latest?.status !== 'played'
  )
    return
  today = latest
  updateReceiptStats(latest)
  updateHud()
  scheduleFrame()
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

function land({outcome, precision, quake}: DropAnimation['result']) {
  const perfect = precision?.grade === 'PERFECT'
  aim.toggleAttribute('data-perfect', perfect)
  aim.toggleAttribute('data-quake', !!quake)
  const label = perfect ? 'Perfect landing!' : IMPACT_LABEL[outcome]
  $('aim-label').textContent = quake ? `Quake · ${label}` : label
  if (quake) $('announcement').textContent = `Quake. ${label}`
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

  if (phase === 'play') {
    visibleX = craneX(now - startedAt)
    const target = currentSwing()?.target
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
    drop.age +=
      (drop.runMode ? Math.min(elapsed, 0.12) : elapsed) * (reduced ? 2.5 : 1)
    drop.lastFrame = now
    if (!drop.landed && drop.age >= IMPACT) {
      drop.landed = true
      land(drop.result)
    }
    const duration =
      drop.runMode && drop.result.outcome === 'placed'
        ? RUN_PLACED_DURATION
        : DROP_DURATION[drop.result.outcome]
    if (drop.age >= duration) {
      const finished = drop
      drop = null
      if (finished.kind === 'daily') {
        today = finished.today
        if (today.status === 'build') {
          updateHud()
          $('announcement').textContent =
            `Run: ${today.run?.landed}. Next block ready.`
          void enterCrane()
        } else {
          showResult()
          void refreshRunReceipt()
        }
      } else if (practice) {
        practice.stack = finished.stack
        const grade = $('practice-grade')
        grade.textContent = finished.result.precision.grade
        showOffset($('practice-offset'), finished.result.precision)
        setPhase('result')
        grade.focus({preventScroll: true})
      }
    }
  }

  if (remoteDrop) {
    remoteDrop.age += Math.min(0.12, (now - remoteDrop.lastFrame) / 1000)
    remoteDrop.lastFrame = now
    const outcome = remoteDrop.result.outcome
    if (
      reduced ||
      remoteDrop.age >=
        (outcome === 'placed' ? RUN_PLACED_DURATION : DROP_DURATION[outcome])
    ) {
      remoteDrop = null
      reconcileTurn()
    }
  }
  const idle = phase === 'start' ? Math.min(now - idleSince, IDLE_DURATION) : 0
  const clock = phase === 'start' ? idle : now - startedAt
  const weather = today?.weather
  const wind = weather
    ? windOffset(weather) / 10
    : reduced
      ? 0.31
      : Math.sin(clock / 1010 + 0.7) * 0.77 + Math.sin(clock / 431) * 0.22
  if (!weather && (phase === 'start' || phase === 'play' || phase === 'drop'))
    updateWind(wind)

  const targetFocus =
    phase === 'start'
      ? 0.72
      : phase === 'play' || phase === 'wait' || phase === 'drop' || practice
        ? 1
        : 0
  focus += (targetFocus - focus) * Math.min(1, dt / 80)
  if (reduced || Math.abs(targetFocus - focus) < 0.004) focus = targetFocus
  const swing = currentSwing()
  const activeHolder = !practice && phase !== 'play' && crane?.holder
  const watching =
    activeHolder &&
    activeHolder.player.id !== today?.player?.id &&
    (phase === 'wait' || phase === 'start') &&
    activeHolder.expiresAt > serverNow()
  const otherX = watching
    ? craneX(reduced ? 0 : serverNow() - activeHolder.expiresAt + CRANE_TURN_MS)
    : visibleX
  const animation = drop ?? remoteDrop
  draw({
    stack: practice?.stack ?? today?.community,
    playerId: practice?.swing.block.id ?? today?.player?.id,
    swing: watching
      ? {block: activeHolder.block, target: swing?.target ?? null}
      : swing,
    practicing: practice !== null,
    phase,
    focus,
    x: remoteDrop
      ? remoteDrop.result.x + Math.sin(remoteDrop.age * 9) * 12
      : otherX,
    drop: animation,
    reduced,
    wind,
    weather,
    clock,
    tourOffset,
  })
  if (
    phase === 'play' ||
    animation ||
    (watching && !reduced) ||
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
    showToday(await getToday())
  } catch {
    setPhase('error')
    feedback('Check your connection and try again.')
    setAction('Try again', '↻')
  }
}

function showToday(latest: Today) {
  today = latest
  if (today.status === 'played') {
    showResult(false)
    return
  }
  updateHud()
  setPhase(today.status === 'build' ? 'start' : 'observe')
  if (today.status === 'build') watchCrane()
  else stopWatchingCrane()
}

async function releaseBlock() {
  if (phase !== 'play') return
  const run = !practice && today?.status === 'build' ? today.run : undefined
  const lease = playingLease
  if (
    run &&
    (!crane?.holder ||
      crane.holder.lease !== lease ||
      crane.holder.expiresAt <= serverNow())
  ) {
    reconcileTurn()
    void refreshCrane()
    return
  }
  sound.wake('release')
  const x = visibleX
  setPhase('drop')
  if (practice && today) {
    const {block} = practice.swing
    drop = {
      kind: 'practice',
      lastFrame: performance.now(),
      age: 0,
      landed: false,
      before: practiceBase,
      block,
      ...practiceDrop(today.date, block, x),
    }
    $('aim-label').textContent = 'Block away…'
    return
  }

  try {
    const input = run ? {x, dropIndex: run.dropIndex, lease} : {x}
    const response = await submitResult(input).catch(error => {
      if (!run) throw error
      return submitResult(input)
    })
    if (response.status === 'crane-turn') {
      setPhase('wait')
      applyLiveTower()
      await refreshCrane()
      return
    }
    if (response.status === 'submitted' || response.status === 'run-drop') {
      if (response.status === 'run-drop' && response.crane)
        receiveCrane({crane: response.crane})
      const result =
        response.status === 'run-drop' ? response.result : response.today.result
      const gold = response.today.community.gold
      drop = {
        kind: 'daily',
        lastFrame: performance.now(),
        age: 0,
        landed: false,
        before: response.before,
        block: response.block,
        goldIdAfter: gold?.blockId ?? gold?.id,
        runMode: response.status === 'run-drop',
        result,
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
    stopWatchingCrane()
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

async function joinFromResult(event: MouseEvent) {
  const subreddit = joinPrompt?.subreddit
  if (phase !== 'result' || practice || !subreddit || joinState !== 'idle')
    return
  joinState = 'joining'
  updateJoinButton()
  try {
    if (!(await canRunAsUser(event))) return
    const {status} = await joinCommunity()
    joinState = status
    $('announcement').textContent = `Joined r/${subreddit}.`
  } catch {
    showToast('Couldn’t join the community. Try again.')
  } finally {
    if (joinState === 'joining') joinState = 'idle'
    updateJoinButton()
  }
}

async function share(event: MouseEvent) {
  if (today?.status !== 'played' || shareBusy || posted) return
  shareBusy = true
  updateWarmUpButton()
  setAction(copyOnly ? 'Copying…' : 'Posting…', '↗', true)
  try {
    try {
      if (!copyOnly && (await canRunAsUser(event))) {
        const response = await postReceipt()
        if (response.status === 'posted') {
          posted = true
          today.shared = true
          if (game.dataset.phase === 'result') {
            setAction('Posted to comments', '✓', true)
            action.dataset.copied = ''
            $('announcement').textContent = 'Your result is in the comments.'
          }
          return
        }
      }
    } catch {
      // Permission errors and Reddit failures use the same copy fallback.
    }
    copyOnly = true
    const latest = today.weather ? await getToday().catch(() => null) : null
    if (latest?.status === 'played') {
      today = latest
      updateReceiptStats(latest)
      updateHud()
      scheduleFrame()
    }
    shareInput.value = resultShareText(
      today.date,
      today.result,
      holdsGold(today),
      today.run,
    )
    await copyReceipt()
  } finally {
    shareBusy = false
    updateWarmUpButton()
  }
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

warmUpButton.addEventListener('click', () => {
  if (practice) {
    practice = null
    drop = null
    delete game.dataset.mode
    warmUpButton.textContent = 'Warm-up'
    updateHud()
    setPhase(homePhase())
    warmUpButton.focus({preventScroll: true})
  } else {
    startPractice('start')
    action.focus({preventScroll: true})
  }
})

joinButton.addEventListener('click', event => void joinFromResult(event))

action.addEventListener('click', event => {
  if (phase === 'start') {
    sound.wake('start')
    if (!practice && today?.status === 'build' && today.run) void enterCrane()
    else setPhase('play')
  } else if (phase === 'play') void releaseBlock()
  else if (phase === 'result') {
    if (practice) {
      sound.wake('start')
      startPractice('play')
    } else void share(event)
  } else if (phase === 'tour') {
    setPhase(homePhase())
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
  remoteDrop = null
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
tourGold.addEventListener('click', () => {
  const open = tourGold.getAttribute('aria-pressed') === 'true'
  tourGold.setAttribute('aria-pressed', String(!open))
})
tourScroll.addEventListener('pointerdown', event => {
  if (
    event.pointerType !== 'mouse' ||
    event.button !== 0 ||
    (event.target instanceof Node && tourGold.contains(event.target)) ||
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
  updateWarmUpButton()
  try {
    const next = await getNextTower()
    if (next.url) navigateTo(next.url)
    else feedback('Today’s tower is opening. Try again in a moment.')
  } catch {
    feedback('Couldn’t open the new tower. Try again.')
  } finally {
    navigating = false
    updateWarmUpButton()
  }
}

nextButton.addEventListener('click', () => void openNextTower())

new ResizeObserver(() => {
  positionTourGold()
  updateTourPosition()
  scheduleFrame()
}).observe(stage)
reducedMotion.addEventListener('change', scheduleFrame)
document.addEventListener('visibilitychange', () => {
  scheduleCraneSync()
  if (!document.hidden) {
    updateCountdown()
    void refreshRunReceipt()
    void refreshCrane()
  }
})
window.setInterval(updateTurnBanner, 1000)
window.addEventListener('pagehide', () => {
  clearTimeout(craneTimer)
  craneTimer = 0
  stopWatchingCrane()
})
window.addEventListener('pageshow', event => {
  if (event.persisted) {
    watchCrane()
    void refreshCrane()
  }
})
void openSite()
