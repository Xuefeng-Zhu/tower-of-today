import * as platform from '@devvit/web/server'
import type {T3} from '@devvit/web/shared'
import {
  CRANE_TURN_MS,
  type CraneEvent,
  type CraneView,
  type LiveDrop,
} from '../shared/api.ts'
import {type Builder, playerBlock} from '../shared/tower.ts'

export const PRESENCE_MS = 8_000
export const craneKey = (postId: T3) => `tower:${postId}:crane`

type Entry = {
  player: Builder
  dropIndex: number
  presentUntil: number
  timeouts: number
}
export type CraneState = {
  revision: number
  towerVersion: number
  holder: (Entry & {lease: number; expiresAt: number}) | null
  queue: Entry[]
  lastDrop?: LiveDrop
}

export function readCrane(raw: string | null | undefined): CraneState {
  return raw
    ? JSON.parse(raw)
    : {revision: 0, towerVersion: 0, holder: null, queue: []}
}

function promote(state: CraneState, now: number) {
  const next = state.queue.shift()
  state.holder = next
    ? {...next, lease: state.revision + 1, expiresAt: now + CRANE_TURN_MS}
    : null
}

// Only a live client can stay in the queue after missing a turn.
export function advanceCrane(state: CraneState, now: number): boolean {
  const count = state.queue.length
  state.queue = state.queue.filter(entry => entry.presentUntil > now)
  const holder = state.holder
  if (!holder || holder.expiresAt > now) return count !== state.queue.length
  if (holder.presentUntil > now && holder.timeouts === 0) {
    const {player, dropIndex, presentUntil} = holder
    state.queue.push({player, dropIndex, presentUntil, timeouts: 1})
  }
  promote(state, now)
  return true
}

export function joinCrane(
  state: CraneState,
  player: Builder,
  dropIndex: number,
  now: number,
) {
  state.queue.push({
    player,
    dropIndex,
    presentUntil: now + PRESENCE_MS,
    timeouts: 0,
  })
  if (!state.holder) promote(state, now)
}

export function releaseCrane(
  state: CraneState,
  drop: LiveDrop,
  dropIndex: number,
  now: number,
) {
  // A builder who can keep playing goes behind everyone already waiting.
  if (state.queue.length && drop.result.outcome === 'placed') {
    state.queue.push({
      player: drop.player,
      dropIndex: dropIndex + 1,
      presentUntil: now + PRESENCE_MS,
      timeouts: 0,
    })
  }
  promote(state, now)
  state.revision += 1
  state.towerVersion += 1
  state.lastDrop = drop
}

export function craneView(
  state: CraneState,
  date: string,
  now: number,
): CraneView {
  const holder = state.holder
  return {
    revision: state.revision,
    towerVersion: state.towerVersion,
    serverTime: now,
    holder: holder && {
      player: holder.player,
      block: playerBlock(date, holder.player, holder.dropIndex),
      dropIndex: holder.dropIndex,
      lease: holder.lease,
      expiresAt: holder.expiresAt,
    },
    queue: state.queue.map(entry => entry.player),
  }
}

export async function publishCrane(postId: T3, update: CraneEvent) {
  // The local web harness supplies HTTP and Redis without realtime.
  const {realtime} = platform
  try {
    await realtime?.send(postId, update)
  } catch (error) {
    console.error('Daily Tower realtime send failed', {postId, error})
  }
}
