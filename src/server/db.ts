import {setTimeout as delay} from 'node:timers/promises'
import {redis} from '@devvit/web/server'
import type {T3} from '@devvit/web/shared'
import {
  type Community,
  DAY_MS,
  type DropResponse,
  dayStart,
  type Played,
  type Preview,
  type Result,
  type Today,
} from '../shared/api.ts'
import {crossedMilestone} from '../shared/milestones.ts'
import {
  type Builder,
  dailyWeather,
  generateFoundation,
  landingWindow,
  pickGold,
  playerBlock,
  resolveDrop,
  towerHeight,
} from '../shared/tower.ts'

type Streak = {date: string; count: number}

const dateKey = (postId: T3) => `tower:${postId}:date`
const blocksKey = (postId: T3) => `tower:${postId}:blocks`
const playedKey = (postId: T3, userId: string) => `played:${postId}:${userId}`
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

export async function getPreview(
  postId: T3,
  userId?: string,
): Promise<Preview | null> {
  const keys = [dateKey(postId), blocksKey(postId)]
  if (userId) keys.push(playedKey(postId, userId))
  const [date, rawBlocks, rawResult] = await redis.mGet(keys)
  if (!date || !rawBlocks) return null
  const {height, builders, tower, gold, highestMilestone}: Community =
    JSON.parse(rawBlocks)
  const weather = dailyWeather(date)
  return {
    date,
    height,
    builders,
    open: isOpen(date),
    signedIn: Boolean(userId),
    played: Boolean(rawResult),
    crown: tower.slice(-5),
    ...(weather ? {weather} : {}),
    ...(weather && gold ? {gold} : {}),
    ...(weather && highestMilestone ? {highestMilestone} : {}),
  }
}

export async function getToday(
  postId: T3,
  player: Builder | null,
): Promise<Today | null> {
  const keys = [dateKey(postId), blocksKey(postId)]
  if (player)
    keys.push(playedKey(postId, player.id), shareKey(postId, player.id))
  const [date, rawBlocks, rawResult, shared] = await redis.mGet(keys)
  if (!date || !rawBlocks) return null
  const community: Community = JSON.parse(rawBlocks)
  const weather = dailyWeather(date)
  const view = {
    date,
    closesAt: dayStart(date) + DAY_MS,
    community,
    ...(weather ? {weather} : {}),
  }
  if (player && rawResult)
    return {
      status: 'played',
      ...view,
      player,
      result: JSON.parse(rawResult),
      shared: shared === 'posted',
    }
  if (!isOpen(date)) return {status: 'closed', ...view, player}
  if (!player) return {status: 'guest', ...view, player}
  const block = playerBlock(date, player)
  return {
    status: 'build',
    ...view,
    player,
    block,
    target: landingWindow(community.tower, block, weather),
  }
}

export async function getReceipt(postId: T3, userId: string) {
  const [date, rawResult, rawBlocks] = await redis.mGet([
    dateKey(postId),
    playedKey(postId, userId),
    blocksKey(postId),
  ])
  if (!date || !rawResult) return null
  const result: Result = JSON.parse(rawResult)
  const gold = rawBlocks ? (JSON.parse(rawBlocks) as Community).gold : undefined
  return {date, result, holdsGold: gold?.id === userId}
}

export async function submitDrop(
  postId: T3,
  player: Builder,
  x: number,
): Promise<DropResponse | null> {
  const date = await redis.get(dateKey(postId))
  if (!date) return null

  const blocks = blocksKey(postId)
  const played = playedKey(postId, player.id)
  const streak = streakKey(player.id)
  const shared = shareKey(postId, player.id)
  const block = playerBlock(date, player)
  const weather = dailyWeather(date)
  const view = {
    date,
    closesAt: dayStart(date) + DAY_MS,
    ...(weather ? {weather} : {}),
  }

  for (let attempt = 0; attempt < 8; attempt += 1) {
    const txn = await redis.watch(blocks, played, streak)
    let inMulti = false
    let finished = false
    try {
      // The WATCH already protects these keys. Read live values before MULTI.
      const [rawBlocks, rawResult, rawStreak, rawShared] = await redis.mGet([
        blocks,
        played,
        streak,
        shared,
      ])
      if (!rawBlocks) return null
      const before: Community = JSON.parse(rawBlocks)
      if (rawResult) {
        return {
          status: 'already-played',
          today: {
            status: 'played',
            ...view,
            player,
            community: before,
            result: JSON.parse(rawResult),
            shared: rawShared === 'posted',
          },
        }
      }
      const previous: Streak | null = rawStreak ? JSON.parse(rawStreak) : null
      if (!isOpen(date) || previous?.date === date) {
        return {
          status: 'closed',
          today: {status: 'closed', ...view, player, community: before},
        }
      }

      const {tower, landingX, quake, ...resolved} = resolveDrop(
        before.tower,
        block,
        x,
        weather,
      )
      const height = towerHeight(tower)
      const gold = weather ? pickGold(tower) : undefined
      const milestone = weather
        ? crossedMilestone(before.height, height, before.highestMilestone)
        : undefined
      const highestMilestone = milestone ?? before.highestMilestone
      const count =
        previous && dayStart(previous.date) + DAY_MS === dayStart(date)
          ? previous.count + 1
          : 1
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
      }
      const community: Community = {
        tower,
        height,
        builders: before.builders + 1,
        dropped: before.dropped + Number(resolved.outcome !== 'placed'),
        history: [entry, ...before.history].slice(0, 4),
        ...(gold ? {gold} : {}),
        ...(weather && highestMilestone ? {highestMilestone} : {}),
      }

      await txn.multi()
      inMulti = true
      await txn.mSet({
        [blocks]: JSON.stringify(community),
        [played]: JSON.stringify(result),
        [streak]: JSON.stringify({date, count} satisfies Streak),
      })
      const replies: unknown[] | null = await txn.exec()
      finished = true
      // Devvit's SDK may expose a failed WATCH as an empty reply or a nil reply.
      if (replies?.length && replies[0] != null) {
        const today: Played = {
          status: 'played',
          ...view,
          player,
          community,
          result,
          shared: false,
        }
        return {status: 'submitted', today, before, block}
      }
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
