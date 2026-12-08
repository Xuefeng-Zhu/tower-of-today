import {setTimeout as delay} from 'node:timers/promises'
import {redis} from '@devvit/web/server'
import type {T3} from '@devvit/web/shared'
import {
  type Building,
  type Community,
  DAY_MS,
  type DropInput,
  type DropResponse,
  dayStart,
  type Leaderboard,
  type Played,
  type Preview,
  type Result,
  type RunDrop,
  type RunReceipt,
  type RunScore,
  TOP_RUNS,
  type Today,
  type TowerView,
} from '../shared/api.ts'
import {crossedMilestone} from '../shared/milestones.ts'
import {
  type Builder,
  dailyWeather,
  generateFoundation,
  hasDailyFeatures,
  landingWindow,
  pickGold,
  playerBlock,
  resolveDrop,
  towerHeight,
} from '../shared/tower.ts'

type Streak = {date: string; count: number}
type RunState = RunReceipt & {dropIndex: number; streak: number} & (
    | {status: 'active'}
    | {status: 'ended'; result: Result}
  )
type DropError = {error: string; statusCode: 400 | 409}

const dateKey = (postId: T3) => `tower:${postId}:date`
const blocksKey = (postId: T3) => `tower:${postId}:blocks`
const playedKey = (postId: T3, userId: string) => `played:${postId}:${userId}`
const runKey = (postId: T3, userId: string) => `run:${postId}:${userId}`
const leaderboardKey = (postId: T3) => `tower:${postId}:runs`
const streakKey = (userId: string) => `streak:${userId}`
export const shareKey = (postId: T3, userId: string) =>
  `shared:${postId}:${userId}`

export function initialTower(postId: T3, date: string): Record<string, string> {
  const tower = generateFoundation(date)
  const community: Community = {
    tower,
    height: towerHeight(tower),
    builders: 0,
    dropped: 0,
    history: [],
  }
  return {
    [dateKey(postId)]: date,
    [blocksKey(postId)]: JSON.stringify(community),
  }
}

function isOpen(date: string) {
  const opensAt = dayStart(date)
  const now = Date.now()
  return now >= opensAt && now < opensAt + DAY_MS
}

function leaderboard(scores: RunScore[], userId?: string): Leaderboard {
  return {
    top: scores.slice(0, TOP_RUNS),
    rank: scores.findIndex(score => score.id === userId) + 1 || null,
  }
}

function building(view: TowerView, player: Builder, run?: RunState): Building {
  const runMode = hasDailyFeatures(view.date)
  const dropIndex = run?.dropIndex ?? 0
  const block = playerBlock(view.date, player, runMode ? dropIndex : undefined)
  return {
    status: 'build',
    ...view,
    player,
    block,
    target: landingWindow(view.community.tower, block, view.weather, runMode),
    ...(runMode
      ? {
          run: {
            dropIndex,
            landed: run?.landed ?? 0,
            nextBlock: playerBlock(view.date, player, dropIndex + 1),
          },
        }
      : {}),
  }
}

function runReceipt(run: RunState): RunReceipt {
  return {landed: run.landed, milestones: run.milestones}
}

export async function getPreview(
  postId: T3,
  userId?: string,
): Promise<Preview | null> {
  const keys = [dateKey(postId), blocksKey(postId), leaderboardKey(postId)]
  if (userId) keys.push(playedKey(postId, userId), runKey(postId, userId))
  const [date, rawBlocks, rawScores, rawResult, rawRun] = await redis.mGet(keys)
  if (!date || !rawBlocks) return null
  const {height, builders, tower, gold, highestMilestone}: Community =
    JSON.parse(rawBlocks)
  const weather = dailyWeather(date)
  const runMode = hasDailyFeatures(date)
  const run: RunState | null = runMode && rawRun ? JSON.parse(rawRun) : null
  const open = isOpen(date)
  return {
    date,
    height,
    builders,
    open,
    signedIn: Boolean(userId),
    played: runMode ? run?.status === 'ended' : Boolean(rawResult),
    crown: tower.slice(-5),
    ...(weather ? {weather} : {}),
    ...(weather && gold ? {gold} : {}),
    ...(weather && highestMilestone ? {highestMilestone} : {}),
    ...(runMode
      ? {leaderboard: leaderboard(JSON.parse(rawScores ?? '[]'), userId)}
      : {}),
    ...(open && run?.status === 'active' ? {runActive: true} : {}),
  }
}

export async function getToday(
  postId: T3,
  player: Builder | null,
): Promise<Today | null> {
  const keys = [dateKey(postId), blocksKey(postId), leaderboardKey(postId)]
  if (player)
    keys.push(
      playedKey(postId, player.id),
      shareKey(postId, player.id),
      runKey(postId, player.id),
    )
  const [date, rawBlocks, rawScores, rawResult, shared, rawRun] =
    await redis.mGet(keys)
  if (!date || !rawBlocks) return null
  const community: Community = JSON.parse(rawBlocks)
  const weather = dailyWeather(date)
  const runMode = hasDailyFeatures(date)
  const run: RunState | null = runMode && rawRun ? JSON.parse(rawRun) : null
  const view: TowerView = {
    date,
    closesAt: dayStart(date) + DAY_MS,
    community,
    ...(weather ? {weather} : {}),
    ...(runMode
      ? {leaderboard: leaderboard(JSON.parse(rawScores ?? '[]'), player?.id)}
      : {}),
  }
  if (player && run?.status === 'ended')
    return {
      status: 'played',
      ...view,
      player,
      result: run.result,
      run: runReceipt(run),
      shared: shared === 'posted',
    }
  if (player && !runMode && rawResult)
    return {
      status: 'played',
      ...view,
      player,
      result: JSON.parse(rawResult),
      shared: shared === 'posted',
    }
  if (!isOpen(date)) return {status: 'closed', ...view, player}
  if (!player) return {status: 'guest', ...view, player}
  return building(view, player, run ?? undefined)
}

export async function getReceipt(postId: T3, userId: string) {
  const [date, rawResult, rawBlocks, rawRun] = await redis.mGet([
    dateKey(postId),
    playedKey(postId, userId),
    blocksKey(postId),
    runKey(postId, userId),
  ])
  if (!date) return null
  const gold = rawBlocks ? (JSON.parse(rawBlocks) as Community).gold : undefined
  const holdsGold = gold?.id === userId
  if (hasDailyFeatures(date)) {
    const run: RunState | null = rawRun ? JSON.parse(rawRun) : null
    if (run?.status !== 'ended') return null
    return {date, result: run.result, holdsGold, run: runReceipt(run)}
  }
  if (!rawResult) return null
  return {date, result: JSON.parse(rawResult) as Result, holdsGold}
}

export async function submitDrop(
  postId: T3,
  player: Builder,
  {x, dropIndex}: DropInput,
): Promise<DropResponse | DropError | null> {
  const date = await redis.get(dateKey(postId))
  if (!date) return null

  const blocks = blocksKey(postId)
  const played = playedKey(postId, player.id)
  const streak = streakKey(player.id)
  const shared = shareKey(postId, player.id)
  const runMode = hasDailyFeatures(date)
  if (runMode !== (dropIndex !== undefined)) {
    return {
      statusCode: 400,
      error: runMode ? 'Invalid drop index.' : 'Invalid drop position.',
    }
  }
  const stateKey = runMode ? runKey(postId, player.id) : played
  const scoresKey = leaderboardKey(postId)
  const replayKey = `${stateKey}:drop:${dropIndex}`
  const block = playerBlock(date, player, dropIndex)
  const weather = dailyWeather(date)
  const view = {
    date,
    closesAt: dayStart(date) + DAY_MS,
    ...(weather ? {weather} : {}),
  }

  for (let attempt = 0; attempt < 8; attempt += 1) {
    const watchedKeys = [blocks, stateKey, streak]
    if (runMode) watchedKeys.push(scoresKey, replayKey)
    const txn = await redis.watch(...watchedKeys)
    let inMulti = false
    let finished = false
    try {
      // The WATCH already protects these keys. Read live values before MULTI.
      const [rawBlocks, rawState, rawStreak, rawShared, rawScores, rawReplay] =
        await redis.mGet([
          blocks,
          stateKey,
          streak,
          shared,
          ...(runMode ? [scoresKey, replayKey] : []),
        ])
      if (!rawBlocks) return null
      const before: Community = JSON.parse(rawBlocks)
      if (!runMode && rawState) {
        return {
          status: 'already-played',
          today: {
            status: 'played',
            ...view,
            player,
            community: before,
            result: JSON.parse(rawState),
            shared: rawShared === 'posted',
          },
        }
      }
      if (runMode && rawReplay) return JSON.parse(rawReplay) as RunDrop
      const run: RunState | null =
        runMode && rawState ? JSON.parse(rawState) : null
      if (run?.status === 'ended') {
        return {statusCode: 409, error: 'Your run has ended.'}
      }
      if (runMode && dropIndex !== (run?.dropIndex ?? 0)) {
        return {statusCode: 409, error: 'That is not your next drop.'}
      }
      const scores: RunScore[] =
        runMode && rawScores ? JSON.parse(rawScores) : []
      const previous: Streak | null = rawStreak ? JSON.parse(rawStreak) : null
      if (!isOpen(date) || (!run && previous?.date === date)) {
        return {
          status: 'closed',
          today: {
            status: 'closed',
            ...view,
            player,
            community: before,
            ...(runMode ? {leaderboard: leaderboard(scores, player.id)} : {}),
          },
        }
      }

      const {tower, landingX, quake, ...resolved} = resolveDrop(
        before.tower,
        block,
        x,
        weather,
        runMode,
      )
      const height = towerHeight(tower)
      const gold = weather ? pickGold(tower) : undefined
      const milestone = weather
        ? crossedMilestone(before.height, height, before.highestMilestone)
        : undefined
      const highestMilestone = milestone ?? before.highestMilestone
      const count =
        run?.streak ??
        (previous && dayStart(previous.date) + DAY_MS === dayStart(date)
          ? previous.count + 1
          : 1)
      const placed = resolved.outcome === 'placed'
      const landed = (run?.landed ?? 0) + Number(placed)
      const result: Result = {
        outcome: resolved.outcome,
        precision: resolved.precision,
        x,
        direction: resolved.direction,
        delta: height - before.height,
        fallen: resolved.fallen.map(({id, owner}) => ({id, owner})),
        streak: count,
        ...(landingX === undefined ? {} : {landingX}),
        ...(quake ? {quake} : {}),
        ...(milestone ? {milestone} : {}),
      }
      const entry = {
        owner: player.name,
        outcome: result.outcome,
        delta: result.delta,
        fallen: result.fallen.length,
        ...(milestone ? {milestone} : {}),
        ...(runMode ? {runLanded: landed} : {}),
      }
      const community: Community = {
        tower,
        height,
        builders: before.builders + Number(!run),
        dropped: before.dropped + Number(!placed),
        history: [entry, ...before.history].slice(0, 4),
        ...(gold ? {gold} : {}),
        ...(weather && highestMilestone ? {highestMilestone} : {}),
      }

      const values: Record<string, string> = {
        [blocks]: JSON.stringify(community),
      }
      if (!run) values[streak] = JSON.stringify({date, count} satisfies Streak)
      let response: DropResponse
      if (dropIndex !== undefined) {
        const progress = {
          landed,
          dropIndex: dropIndex + 1,
          streak: count,
          milestones: [...(run?.milestones ?? [])],
        }
        if (milestone) progress.milestones.push(milestone)
        const next: RunState = placed
          ? {...progress, status: 'active'}
          : {...progress, status: 'ended', result}
        if (next.status === 'ended') {
          // The watched board is already ranked. Insert after any tied scores
          // so the first run to commit its ending drop wins the tie.
          const rank = scores.findIndex(score => score.landed < landed)
          scores.splice(rank === -1 ? scores.length : rank, 0, {
            ...player,
            landed,
          })
          values[scoresKey] = JSON.stringify(scores)
        }
        const current = {
          ...view,
          community,
          leaderboard: leaderboard(scores, player.id),
        }
        const today: Building | Played =
          next.status === 'active'
            ? building(current, player, next)
            : {
                status: 'played',
                ...current,
                player,
                result,
                run: runReceipt(next),
                shared: false,
              }
        response = {status: 'run-drop', today, before, block, result, dropIndex}
        values[stateKey] = JSON.stringify(next)
        values[replayKey] = JSON.stringify(response)
      } else {
        const today: Played = {
          status: 'played',
          ...view,
          player,
          community,
          result,
          shared: false,
        }
        response = {status: 'submitted', today, before, block}
        values[played] = JSON.stringify(result)
      }

      await txn.multi()
      inMulti = true
      await txn.mSet(values)
      const replies: unknown[] | null = await txn.exec()
      finished = true
      // Devvit's SDK may expose a failed WATCH as an empty reply or a nil reply.
      if (replies?.length && replies[0] != null) return response
    } finally {
      if (!finished) {
        if (inMulti) await txn.discard().catch(() => {})
        else await txn.unwatch()
      }
    }
    if (attempt < 7) await delay(10 * (attempt + 1) + Math.random() * 25)
  }
  throw new Error(`Daily Tower Redis contention for ${postId}`)
}
