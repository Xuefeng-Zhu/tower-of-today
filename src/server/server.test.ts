import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import type {AddressInfo} from 'node:net'
import {after, afterEach, before, beforeEach, mock, test} from 'node:test'
import {
  type Context,
  realtime,
  reddit,
  redis,
  runWithContext,
} from '@devvit/web/server'
import type {T2, T3} from '@devvit/web/shared'
import {
  type Building,
  type Community,
  CRANE_TURN_MS,
  type CraneEvent,
  type CraneUpdate,
  type DropResponse,
  Endpoint,
  type NextTower,
  type Played,
  type Preview,
  type Result,
  type RunDrop,
  type ShareResponse,
  type Today,
} from '../shared/api.ts'
import {
  type Block,
  dailyShapeSet,
  dailyWeather,
  generateFoundation,
  landingWindow,
  playerBlock,
  resolveDrop,
  SHAPES,
} from '../shared/tower.ts'
import {initialTower} from './db.ts'
import {onReq} from './server.ts'

function serverPostData(
  options: Parameters<typeof reddit.submitCustomPost>[0],
  sequence: number,
) {
  const id: T3 = `t3_created${sequence}`
  return {
    title: options.title,
    textFallback: options.textFallback,
    authorName: 'daily-tower',
    id,
    url: `https://www.reddit.com/r/theyard/comments/created${sequence}/`,
    getPostData: async () => options.postData,
  }
}
type TestPublication = ReturnType<typeof serverPostData>

const date = '2026-12-07'
const postId: T3 = 't3_tower'
const otherPost: T3 = 't3_other'
const alice: T2 = 't2_alice'
const bob: T2 = 't2_bob'
const charlie: T2 = 't2_charlie'
const dana: T2 = 't2_dana'
const users = {alice: 'Alice', bob: 'Bob', charlie: 'Charlie', dana: 'Dana'}
type TestUser = keyof typeof users
const runDate = '2026-12-09'
const keys = new Map<string, string>()
const revisions = new Map<string, number>()
let transactionConflicts = 0
let overlapDrops = false
let releaseFirstCommit: (() => void) | undefined
let posts: TestPublication[] = []
let comments: Parameters<typeof reddit.submitComment>[0][] = []
let commentMode: 'user' | 'denied' | 'app' = 'user'
let appCommentsDeleted = 0
let subscriptionAttempts = 0
let subscriptionDenied = false
let broadcasts: {channel: string; event: CraneEvent}[] = []
let realtimeFails = false

function setValue(key: string, value: string) {
  keys.set(key, value)
  revisions.set(key, (revisions.get(key) ?? 0) + 1)
}

function setValues(values: Record<string, string>) {
  for (const [key, value] of Object.entries(values)) setValue(key, value)
}

const server = createServer(async (req, rsp) => {
  const user = req.headers['x-test-user'] as TestUser | undefined
  const username = user && users[user]
  const userId: T2 | undefined = username ? `t2_${user}` : undefined
  const context: Context = {
    appName: 'daily-tower',
    appSlug: 'daily-tower',
    appVersion: '0.0.0',
    subredditId: 't5_yard',
    subredditName: 'theyard',
    postId: req.headers['x-test-post'] === 'other' ? otherPost : postId,
    userId,
    username,
    commentId: undefined,
    postData: undefined,
    loid: undefined,
    snoovatar: undefined,
    metadata: {},
  }
  await runWithContext(context, () => onReq(req, rsp))
})

let origin: string

before(async () => {
  mock.method(redis, 'get', async (key: string) => keys.get(key))
  mock.method(redis, 'mGet', async (names: string[]) =>
    names.map(key => keys.get(key) ?? null),
  )
  mock.method(
    redis,
    'set',
    async (key: string, value: string, options?: {nx?: boolean}) => {
      if (options?.nx && keys.has(key)) return ''
      setValue(key, value)
      return 'OK'
    },
  )
  mock.method(redis, 'mSet', async (values: Record<string, string>) =>
    setValues(values),
  )
  mock.method(redis, 'del', async (key: string) => Number(keys.delete(key)))
  mock.method(redis, 'watch', async (...names: string[]) => {
    const expected = names.map(key => revisions.get(key))
    let pending: Record<string, string> | undefined
    return {
      async multi() {},
      async mSet(values: Record<string, string>) {
        pending = values
      },
      async exec() {
        if (overlapDrops) {
          if (releaseFirstCommit) {
            overlapDrops = false
            releaseFirstCommit()
            releaseFirstCommit = undefined
          } else {
            await new Promise<void>(resolve => {
              releaseFirstCommit = resolve
            })
          }
        }
        if (
          !names.every((key, index) => revisions.get(key) === expected[index])
        ) {
          transactionConflicts += 1
          return [null]
        }
        assert.ok(pending)
        setValues(pending)
        return ['OK']
      },
      async unwatch() {},
      async discard() {},
    }
  })
  mock.method(realtime, 'send', async (channel: string, event: CraneEvent) => {
    if (realtimeFails) throw new Error('Realtime unavailable')
    broadcasts.push({channel, event})
  })

  mock.method(
    reddit,
    'submitCustomPost',
    async (options: Parameters<typeof reddit.submitCustomPost>[0]) => {
      const post = serverPostData(options, posts.length + 1)
      posts.push(post)
      return post
    },
  )
  mock.method(reddit, 'getNewPosts', () => ({all: async () => posts}))
  mock.method(
    reddit,
    'submitComment',
    async (options: Parameters<typeof reddit.submitComment>[0]) => {
      if (commentMode === 'denied') throw new Error('Consent denied')
      comments.push(options)
      return commentMode === 'app'
        ? {
            authorId: 't2_app',
            delete: async () => {
              appCommentsDeleted += 1
            },
          }
        : {authorId: alice}
    },
  )

  mock.method(reddit, 'subscribeToCurrentSubreddit', async () => {
    subscriptionAttempts += 1
    if (subscriptionDenied) throw new Error('Consent denied')
  })

  await new Promise<void>(resolve => {
    server.listen(0, '127.0.0.1', resolve)
  })
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

after(async () => {
  mock.restoreAll()
  await new Promise<void>((resolve, reject) => {
    server.close(error => (error ? reject(error) : resolve()))
  })
})

beforeEach(() => {
  mock.timers.enable({apis: ['Date'], now: new Date(`${date}T10:00:00Z`)})
  keys.clear()
  revisions.clear()
  transactionConflicts = 0
  overlapDrops = false
  releaseFirstCommit = undefined
  posts = []
  comments = []
  commentMode = 'user'
  appCommentsDeleted = 0
  subscriptionAttempts = 0
  subscriptionDenied = false
  broadcasts = []
  realtimeFails = false
  setValues(initialTower(postId, date))
  setValues(initialTower(otherPost, date))
})

afterEach(() => mock.timers.reset())

function request(
  path: string,
  {
    user = 'alice',
    method = 'GET',
    payload,
    post,
  }: {
    user?: TestUser | 'guest'
    method?: 'GET' | 'POST'
    payload?: object
    post?: 'other'
  } = {},
) {
  const headers = new Headers({'x-test-user': user})
  if (post) headers.set('x-test-post', post)
  if (payload) headers.set('Content-Type', 'application/json')
  return fetch(origin + path, {
    method,
    headers,
    body: payload && JSON.stringify(payload),
  })
}

async function drop(
  x: number,
  user: TestUser = 'alice',
): Promise<Exclude<DropResponse, RunDrop>> {
  const response = await request(Endpoint.Drop, {
    method: 'POST',
    payload: {x},
    user,
  })
  assert.equal(response.status, 200)
  return response.json()
}

function openRun(date = runDate) {
  setValues(initialTower(postId, date))
  mock.timers.setTime(Date.parse(`${date}T10:00:00Z`))
}

function requestRunDrop(
  dropIndex: number,
  x: number,
  user: TestUser,
  lease?: number,
) {
  return request(Endpoint.Drop, {
    method: 'POST',
    payload: {x, dropIndex, ...(lease === undefined ? {} : {lease})},
    user,
  })
}

async function runDrop(
  dropIndex: number,
  x: number,
  user: TestUser = 'alice',
  lease?: number,
) {
  const response = await requestRunDrop(dropIndex, x, user, lease)
  assert.equal(response.status, 200)
  const result: DropResponse = await response.json()
  assert.equal(result.status, 'run-drop')
  return result
}

function requestCrane({
  user = 'alice',
  join,
  after = 0,
  post,
}: {
  user?: TestUser | 'guest'
  join?: number
  after?: number
  post?: 'other'
} = {}) {
  const query = new URLSearchParams({after: String(after)})
  if (join !== undefined) query.set('join', String(join))
  return request(`${Endpoint.Crane}?${query}`, {method: 'POST', user, post})
}

async function craneState(
  options?: Parameters<typeof requestCrane>[0],
): Promise<CraneUpdate> {
  const response = await requestCrane(options)
  assert.equal(response.status, 200)
  return response.json()
}

async function getBuild(user: TestUser = 'alice') {
  const today: Today = await (await request(Endpoint.Today, {user})).json()
  assert.equal(today.status, 'build')
  return today
}

function centerAim({target}: Building) {
  assert.ok(target)
  return Math.round((target[0] + target[1]) / 2)
}

test('guest can view the real foundation and cannot submit a drop', async () => {
  const response = await request(Endpoint.Preview, {user: 'guest'})
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('Cache-Control'), 'no-store')
  const preview: Preview = await response.json()
  assert.equal(preview.builders, 0)
  assert.equal(preview.height, 16)
  assert.equal(preview.crown.length, 2)
  assert.ok(preview.crown.every(block => block.owner === null))
  const today: Today = await (
    await request(Endpoint.Today, {user: 'guest'})
  ).json()
  assert.equal(today.status, 'guest')
  assert.deepEqual(today.community.history, [])
  const denied = await request(Endpoint.Drop, {
    method: 'POST',
    payload: {x: 0},
    user: 'guest',
  })
  assert.equal(denied.status, 401)
})

test('drop accepts an integer aim within the crane range and rejects extra fields', async () => {
  for (const payload of [
    {x: 103},
    {x: 1.1},
    {x: '0'},
    {x: 0, outcome: 'placed'},
    {x: 0, precision: {grade: 'PERFECT', offsetPercent: 0}},
    {},
  ]) {
    const response = await request(Endpoint.Drop, {method: 'POST', payload})
    assert.equal(response.status, 400)
  }
  assert.equal(keys.has(`played:${postId}:${alice}`), false)
})

test('concurrent builders both play against the Redis tower at their commit', async () => {
  overlapDrops = true
  const [first, second] = await Promise.all([drop(0), drop(35, 'bob')])
  const [early, late] = [first, second].sort(
    (a, b) => a.today.community.builders - b.today.community.builders,
  )
  assert.equal(early?.status, 'submitted')
  assert.equal(late?.status, 'submitted')
  assert.equal(early.before.builders, 0)
  assert.equal(late.before.builders, 1)
  assert.ok(transactionConflicts >= 1)
  assert.deepEqual(late.before.tower, early.today.community.tower)
  const expected = resolveDrop(
    late.before.tower,
    late.block,
    late.today.result.x,
  )
  assert.deepEqual(late.today.community.tower, expected.tower)
  assert.equal(late.today.result.outcome, expected.outcome)
  assert.deepEqual(late.today.result.precision, expected.precision)
  assert.equal(late.today.community.builders, 2)
  const preview: Preview = await (await request(Endpoint.Preview)).json()
  assert.equal(preview.builders, 2)
  assert.equal(preview.height, late.today.community.height)
})

test('the live drop uses the same tightened bracket shown to the builder', async () => {
  const first = await drop(0)
  assert.equal(first.status, 'submitted')
  const today: Today = await (
    await request(Endpoint.Today, {user: 'bob'})
  ).json()
  assert.equal(today.status, 'build')
  assert.deepEqual(today.target, [-16, 14])

  const outside = await drop(today.target[0] - 1, 'bob')
  assert.equal(outside.status, 'submitted')
  assert.equal(outside.today.result.outcome, 'slipped')
  assert.deepEqual(outside.today.result.precision, {
    grade: 'MISS',
    offsetPercent: 107,
  })
  assert.deepEqual(outside.today.community.tower, today.community.tower)
})

test('duplicate requests return the saved receipt and cannot count twice', async () => {
  overlapDrops = true
  const results = await Promise.all([drop(0), drop(102)])
  assert.deepEqual(results.map(response => response.status).sort(), [
    'already-played',
    'submitted',
  ])
  assert.deepEqual(results[0]?.today, results[1]?.today)
  assert.equal(results[0]?.today.community.builders, 1)
  const again: Today = await (await request(Endpoint.Today)).json()
  assert.deepEqual(again, results[0]?.today)
  const other = await request(Endpoint.Drop, {
    post: 'other',
    method: 'POST',
    payload: {x: 0},
  })
  const rejected: DropResponse = await other.json()
  assert.equal(rejected.status, 'closed')
  assert.equal(rejected.today.community.builders, 0)
})

test('a miss counts toward the streak and past posts preserve their receipts', async () => {
  const first = await drop(102)
  assert.equal(first.status, 'submitted')
  assert.equal(first.today.result.outcome, 'missed')
  assert.equal(first.today.result.precision?.grade, 'MISS')
  assert.equal(first.today.result.streak, 1)
  mock.timers.setTime(Date.parse('2026-12-08T00:00:00Z'))
  assert.equal((await drop(0, 'bob')).status, 'closed')
  assert.equal((await drop(0)).status, 'already-played')

  setValues(initialTower(otherPost, '2026-12-08'))
  const response = await request(Endpoint.Drop, {
    post: 'other',
    method: 'POST',
    payload: {x: 0},
  })
  const next: DropResponse = await response.json()
  assert.equal(next.status, 'submitted')
  assert.equal(next.today.result.streak, 2)

  mock.timers.setTime(Date.parse('2026-12-10T00:00:00Z'))
  setValues(initialTower(otherPost, '2026-12-10'))
  keys.delete(`played:${otherPost}:${alice}`)
  const reset: DropResponse = await (
    await request(Endpoint.Drop, {
      post: 'other',
      method: 'POST',
      payload: {x: 0, dropIndex: 0},
    })
  ).json()
  assert.equal(reset.status, 'run-drop')
  assert.equal(reset.result.streak, 1)
})

test('install, moderator menu and cron reuse the same post for a UTC date', async () => {
  const [install, cron] = await Promise.all([
    request(Endpoint.OnAppInstall, {method: 'POST'}),
    request(Endpoint.OnDailyPost, {method: 'POST'}),
  ])
  assert.equal(install.status, 200)
  assert.equal(cron.status, 200)
  const menu = await request(Endpoint.OnMenuNewPost, {method: 'POST'})
  const first = posts[0]
  assert.ok(first)
  assert.equal((await menu.json()).navigateTo, first.url)
  assert.equal(posts.length, 1)
  assert.equal(first.title, 'Daily Tower #1 — Mon Dec 7')
  assert.deepEqual(first.textFallback, {
    text: 'Build one shared tower, one block per builder each day.',
  })
  assert.equal((await first.getPostData())?.dailyTowerDate, date)
  assert.equal(keys.get(`tower:${first.id}:date`), date)
  mock.timers.setTime(Date.parse('2026-12-08T00:00:00Z'))
  assert.equal(
    (await request(Endpoint.OnDailyPost, {method: 'POST'})).status,
    200,
  )
  assert.equal(posts.length, 2)
  assert.equal(posts[1]?.title, 'Daily Tower #2 — Tue Dec 8')
  const next: NextTower = await (await request(Endpoint.Next)).json()
  assert.equal(next.url, posts[1]?.url)
  mock.timers.setTime(Date.parse('2026-12-09T00:00:00Z'))
  assert.equal(
    (await request(Endpoint.OnDailyPost, {method: 'POST'})).status,
    200,
  )
  assert.deepEqual(posts[2]?.textFallback, {
    text: 'Keep stacking on the shared tower until a block falls. One ranked run per builder each day.',
  })
})

test('a pending date recovers a published Reddit post before retrying submission', async () => {
  const post = serverPostData(
    {title: 'Daily Tower #1 — Mon Dec 7', postData: {dailyTowerDate: date}},
    1,
  )
  posts.push(post)
  setValue('tower:first-date', date)
  setValue(`tower:post:${date}`, JSON.stringify({pending: true}))
  const menu = await request(Endpoint.OnMenuNewPost, {method: 'POST'})
  assert.equal((await menu.json()).navigateTo, post.url)
  assert.equal(posts.length, 1)
  assert.equal(keys.get(`tower:${post.id}:date`), date)
})

test('share uses the stored receipt and posts once as the Reddit user', async () => {
  const before: ShareResponse = await (
    await request(Endpoint.Share, {method: 'POST'})
  ).json()
  assert.equal(before.status, 'copy')
  assert.deepEqual(comments, [])
  const submitted = await drop(0)
  assert.equal(submitted.status, 'submitted')
  assert.deepEqual(submitted.today.result.precision, {
    grade: 'PERFECT',
    offsetPercent: 0,
  })
  assert.equal(submitted.today.community.tower.at(-1)?.grade, 'PERFECT')
  for (let i = 0; i < 2; i += 1) {
    const response: ShareResponse = await (
      await request(Endpoint.Share, {method: 'POST'})
    ).json()
    assert.equal(response.status, 'posted')
  }
  assert.deepEqual(comments, [
    {
      id: postId,
      text: `Daily Tower · ${date}\n▲ +${(submitted.block.height / 10).toFixed(1)} m · PERFECT · 1-day streak`,
      runAs: 'USER',
    },
  ])
  const reopened: Played = await (await request(Endpoint.Today)).json()
  assert.equal(reopened.shared, true)
  assert.deepEqual(reopened.result, submitted.today.result)
})

test('legacy receipts reopen and share without a precision grade', async () => {
  const result: Result = {
    outcome: 'missed',
    x: 102,
    direction: 1,
    delta: 0,
    fallen: [],
    streak: 1,
  }
  setValue(`played:${postId}:${alice}`, JSON.stringify(result))
  const reopened: Played = await (await request(Endpoint.Today)).json()
  assert.deepEqual(reopened.result, result)
  assert.equal((await drop(0)).status, 'already-played')
  const share: ShareResponse = await (
    await request(Endpoint.Share, {method: 'POST'})
  ).json()
  assert.equal(share.status, 'posted')
  assert.deepEqual(comments, [
    {
      id: postId,
      text: `Daily Tower · ${date}\n◇ 0.0 m · 1-day streak`,
      runAs: 'USER',
    },
  ])
})

test('run pieces and the shared receipt use the post’s daily shapes', async () => {
  const sunday = '2026-12-13'
  openRun(sunday)
  const today = await getBuild()
  const shapes = dailyShapeSet(sunday)
  assert.ok(shapes && today.run)
  assert.ok(shapes.includes(today.block.shape))
  assert.ok(shapes.includes(today.run.nextBlock.shape))

  const submitted = await runDrop(0, centerAim(today))
  assert.deepEqual(submitted.block, today.block)
  assert.equal(submitted.result.precision?.grade, 'PERFECT')
  const preview: Preview = await (await request(Endpoint.Preview)).json()
  assert.equal(preview.date, sunday)
  assert.equal(preview.crown.at(-1)?.shape, today.block.shape)

  const activeShare: ShareResponse = await (
    await request(Endpoint.Share, {method: 'POST'})
  ).json()
  assert.equal(activeShare.status, 'copy')
  assert.equal(comments.length, 0)
  await runDrop(1, 102)
  const share: ShareResponse = await (
    await request(Endpoint.Share, {method: 'POST'})
  ).json()
  assert.equal(share.status, 'posted')
  const comment = comments[0]
  assert.ok(comment && 'text' in comment)
  assert.equal(
    comment.text,
    [
      "I stacked 1 block on today's tower 🏗️ · 1-day streak",
      `Daily Tower · ${sunday}`,
      `Daily shapes · ${shapes.map(id => SHAPES[id].name).join(' · ')}`,
      'Calm',
      'I hold the gold block!',
    ].join('\n'),
  )
})

test('the server commits wind drift using the post date and returns the landing position', async () => {
  const date = '2026-12-15'
  openRun(date)
  const today = await getBuild()
  assert.deepEqual(today.weather, {kind: 'wind', offset: 7})
  const calm = landingWindow(today.community.tower, today.block)
  assert.ok(calm)
  assert.deepEqual(
    today.target,
    calm.map(x => x - 7),
  )
  const x = Math.round((calm[0] + calm[1]) / 2) - 7
  const submitted = await runDrop(0, x)
  assert.equal(submitted.result.x, x)
  assert.equal(submitted.result.landingX, x + 7)
  assert.equal(submitted.result.outcome, 'placed')
  assert.equal(submitted.today.community.tower.at(-1)?.x, x + 7)
  const next = await getBuild()
  const second = await runDrop(1, centerAim(next))
  assert.equal(second.result.outcome, 'placed')
  assert.equal(second.result.landingX, second.result.x + 7)

  const preview: Preview = await (await request(Endpoint.Preview)).json()
  assert.deepEqual(preview.weather, today.weather)
  const ending = await runDrop(2, 102)
  assert.equal(ending.result.landingX, 109)
  assert.equal(ending.today.status, 'played')
  await request(Endpoint.Share, {method: 'POST'})
  const comment = comments[0]
  assert.ok(comment && 'text' in comment)
  assert.match(comment.text, /Wind → 0\.7 m/)
})

test('December 8 uses the original ranked flow, tower state and shared receipt', async () => {
  const date = '2026-12-08'
  setValues(initialTower(postId, date))
  mock.timers.setTime(Date.parse(`${date}T10:00:00Z`))
  const foundation = generateFoundation(date)
  assert.equal((await requestCrane({join: 0})).status, 404)
  const piece = playerBlock(date, {id: alice, name: 'Alice'})
  const today: Today = await (await request(Endpoint.Today)).json()
  assert.equal(today.status, 'build')
  assert.equal(today.weather, undefined)
  assert.deepEqual(today.block, piece)
  assert.deepEqual(today.target, landingWindow(foundation, piece))
  const indexed = await request(Endpoint.Drop, {
    method: 'POST',
    payload: {x: 0, dropIndex: 0},
  })
  assert.equal(indexed.status, 400)
  assert.deepEqual(await indexed.json(), {error: 'Invalid drop position.'})
  const submitted = await drop(0)
  assert.equal(submitted.status, 'submitted')
  const expected = resolveDrop(foundation, piece, 0)
  assert.deepEqual(submitted.today.result, {
    outcome: expected.outcome,
    precision: expected.precision,
    x: 0,
    direction: expected.direction,
    delta: piece.height,
    fallen: [],
    streak: 1,
  })
  assert.deepEqual(submitted.today.community, {
    tower: expected.tower,
    height: 16 + piece.height,
    builders: 1,
    dropped: 0,
    history: [
      {owner: 'Alice', outcome: 'placed', delta: piece.height, fallen: 0},
    ],
  })
  assert.deepEqual(
    JSON.parse(keys.get(`played:${postId}:${alice}`) ?? ''),
    submitted.today.result,
  )
  assert.deepEqual(
    JSON.parse(keys.get(`tower:${postId}:blocks`) ?? ''),
    submitted.today.community,
  )
  assert.equal(keys.has(`run:${postId}:${alice}`), false)
  assert.equal(keys.has(`tower:${postId}:runs`), false)
  assert.equal(keys.has(`tower:${postId}:crane`), false)
  assert.deepEqual(broadcasts, [])
  assert.equal((await drop(102)).status, 'already-played')
  const preview: Preview = await (await request(Endpoint.Preview)).json()
  assert.deepEqual(preview, {
    date,
    height: 16 + piece.height,
    builders: 1,
    open: true,
    signedIn: true,
    played: true,
    crown: expected.tower,
  })
  await request(Endpoint.Share, {method: 'POST'})
  const comment = comments[0]
  const shapes = dailyShapeSet(date)
  assert.ok(comment && 'text' in comment && shapes)
  assert.equal(
    comment.text,
    [
      `Daily Tower · ${date}`,
      `▲ +${(piece.height / 10).toFixed(1)} m · ${expected.precision.grade} · 1-day streak`,
      `Daily shapes · ${shapes.map(id => SHAPES[id].name).join(' · ')}`,
    ].join('\n'),
  )
})

test('simultaneous crane requests grant one lease and keep a deduplicated FIFO queue per post', async () => {
  openRun()
  overlapDrops = true
  const [a, b] = await Promise.all([
    craneState({join: 0}),
    craneState({user: 'bob', join: 0}),
  ])
  const [first, second] = a.crane.queue.length ? [b, a] : [a, b]
  assert.ok(transactionConflicts > 0)
  assert.ok(first.crane.holder)
  assert.deepEqual(second.crane.holder, first.crane.holder)
  assert.equal(second.crane.queue.length, 1)
  assert.notEqual(second.crane.queue[0]?.id, first.crane.holder.player.id)
  assert.equal(first.crane.holder.expiresAt, Date.now() + CRANE_TURN_MS)
  const third = await craneState({user: 'charlie', join: 0})
  const repeated = await craneState({user: 'charlie', join: 0})
  assert.deepEqual(third.crane, repeated.crane)
  assert.deepEqual(
    third.crane.queue.map(player => player.id),
    [second.crane.queue[0]?.id, charlie],
  )
  assert.equal(broadcasts.length, 3)
  assert.ok(broadcasts.every(({channel}) => channel === postId))
  const preview: Preview = await (await request(Endpoint.Preview)).json()
  assert.equal(preview.buildingNow, 3)
  assert.equal(preview.builders, 0)

  setValues(initialTower(otherPost, runDate))
  const separate = await craneState({user: 'dana', join: 0, post: 'other'})
  assert.equal(separate.crane.holder?.player.id, dana)
  assert.deepEqual(separate.crane.queue, [])
  assert.equal(broadcasts.at(-1)?.channel, otherPost)
})

test('a solo builder gets the crane immediately and a free crane accepts an atomic drop', async t => {
  openRun()
  t.mock.method(console, 'error', () => {})
  realtimeFails = true
  const start = await craneState({join: 0})
  assert.equal(start.crane.holder?.player.id, alice)
  assert.deepEqual(start.crane.queue, [])
  assert.equal(start.community, undefined)
  const first = await runDrop(
    0,
    centerAim(await getBuild()),
    'alice',
    start.crane.holder?.lease,
  )
  assert.equal(first.result.outcome, 'placed')
  assert.equal(first.crane?.holder, null)
  const second = await runDrop(1, centerAim(await getBuild()))
  assert.equal(second.result.outcome, 'placed')
  assert.equal(second.crane?.holder, null)
  const latest = await craneState({after: 1})
  assert.deepEqual(latest.community, second.today.community)
  assert.equal(latest.drop?.player.id, alice)
  assert.equal((await craneState({after: 2})).community, undefined)
  assert.equal((await requestCrane({join: 1})).status, 409)
  assert.equal((await requestCrane({user: 'guest', join: 0})).status, 401)
})

test('a crane request racing an unreserved drop leaves one consistent handoff', async () => {
  openRun()
  overlapDrops = true
  const [claim, drop] = await Promise.all([
    craneState({join: 0, user: 'bob'}),
    requestRunDrop(0, 0, 'alice'),
  ])
  assert.ok(transactionConflicts > 0)
  assert.equal(claim.crane.holder?.player.id, bob)
  const updated = await craneState({user: 'bob'})
  assert.deepEqual(updated.crane.holder, claim.crane.holder)
  if (drop.ok) {
    const placed: RunDrop = await drop.json()
    assert.deepEqual(updated.community, placed.today.community)
  } else {
    assert.equal(drop.status, 409)
    assert.equal((await drop.json()).code, 'crane-turn')
    assert.equal(updated.crane.towerVersion, 0)
  }
})

test('the crane enforces alternating drops and replays a saved result without passing the turn', async () => {
  openRun()
  const start = await craneState({join: 0})
  await craneState({join: 0, user: 'bob'})
  const outOfTurn = await requestRunDrop(0, 0, 'bob')
  assert.equal(outOfTurn.status, 409)
  assert.equal((await outOfTurn.json()).code, 'crane-turn')
  assert.equal((await getBuild()).community.builders, 0)
  const first = await runDrop(
    0,
    centerAim(await getBuild()),
    'alice',
    start.crane.holder?.lease,
  )
  assert.equal(first.crane?.holder?.player.id, bob)
  assert.deepEqual(
    first.crane?.queue.map(player => player.id),
    [alice],
  )
  assert.equal((await requestRunDrop(1, 0, 'alice')).status, 409)

  const firstEvent = broadcasts.at(-1)?.event
  assert.equal(firstEvent?.drop?.player.id, alice)
  assert.equal(firstEvent?.change?.retained, first.before.tower.length)
  assert.deepEqual(
    firstEvent?.change?.placed,
    first.today.community.tower.at(-1),
  )
  const sent = broadcasts.length
  assert.deepEqual(
    await runDrop(0, 102, 'alice', start.crane.holder?.lease),
    first,
  )
  assert.equal(broadcasts.length, sent)
  assert.equal((await craneState({user: 'bob'})).crane.holder?.player.id, bob)

  const second = await runDrop(
    0,
    centerAim(await getBuild('bob')),
    'bob',
    first.crane?.holder?.lease,
  )
  assert.deepEqual(second.before, first.today.community)
  assert.equal(second.crane?.holder?.player.id, alice)
  assert.deepEqual(
    second.crane?.queue.map(player => player.id),
    [bob],
  )
  const third = await runDrop(
    1,
    centerAim(await getBuild()),
    'alice',
    second.crane?.holder?.lease,
  )
  assert.deepEqual(third.before, second.today.community)
  assert.equal(third.today.run?.landed, 2)
  assert.equal(third.crane?.holder?.player.id, bob)
  const fourth = await runDrop(1, 102, 'bob', third.crane?.holder?.lease)
  assert.equal(fourth.result.outcome, 'missed')
  assert.equal(fourth.today.run?.landed, 1)
  assert.equal(fourth.crane?.holder?.player.id, alice)
  assert.deepEqual(fourth.crane?.queue, [])
  assert.equal((await requestCrane({join: 2, user: 'bob'})).status, 409)
})

test('a live holder goes to the back on expiry and leaves after a second consecutive timeout', async () => {
  openRun()
  const seed = await runDrop(0, centerAim(await getBuild()))
  assert.equal(seed.result.outcome, 'placed')
  const started = Date.now()
  const start = await craneState({join: 1})
  await craneState({user: 'bob', join: 0})
  mock.timers.setTime(started + 6000)
  await craneState()
  await craneState({user: 'bob'})
  mock.timers.setTime(started + CRANE_TURN_MS)
  const passed = await craneState({user: 'bob'})
  assert.equal(passed.crane.holder?.player.id, bob)
  assert.deepEqual(
    passed.crane.queue.map(player => player.id),
    [alice],
  )
  assert.equal(
    (await requestRunDrop(1, 0, 'alice', start.crane.holder?.lease)).status,
    409,
  )

  const bobDrop = await runDrop(
    0,
    centerAim(await getBuild('bob')),
    'bob',
    passed.crane.holder?.lease,
  )
  assert.equal(bobDrop.crane?.holder?.player.id, alice)
  assert.notEqual(bobDrop.crane?.holder?.lease, start.crane.holder?.lease)
  assert.equal(
    (await requestRunDrop(1, 0, 'alice', start.crane.holder?.lease)).status,
    409,
  )
  mock.timers.setTime(started + 16_000)
  await craneState()
  await craneState({user: 'bob'})
  mock.timers.setTime(started + 2 * CRANE_TURN_MS)
  const removed = await craneState()
  assert.equal(removed.crane.holder?.player.id, bob)
  assert.deepEqual(removed.crane.queue, [])
  const resume = await getBuild()
  assert.equal(resume.run?.landed, 1)
  assert.equal(resume.run.dropIndex, 1)
  const rejoined = await craneState({join: 1})
  assert.deepEqual(
    rejoined.crane.queue.map(player => player.id),
    [alice],
  )
})

test('abandoned waiters expire and an abandoned holder passes without rejoining', async () => {
  openRun()
  const started = Date.now()
  await craneState({join: 0})
  await craneState({join: 0, user: 'charlie'})
  await craneState({join: 0, user: 'bob'})
  mock.timers.setTime(started + 6000)
  await craneState({user: 'bob'})
  mock.timers.setTime(started + 8000)
  const pruned = await craneState({user: 'bob'})
  assert.equal(pruned.crane.holder?.player.id, alice)
  assert.deepEqual(
    pruned.crane.queue.map(player => player.id),
    [bob],
  )
  mock.timers.setTime(started + CRANE_TURN_MS)
  const passed = await craneState({user: 'bob'})
  assert.equal(passed.crane.holder?.player.id, bob)
  assert.deepEqual(passed.crane.queue, [])
  const preview: Preview = await (
    await request(Endpoint.Preview, {user: 'bob'})
  ).json()
  assert.equal(preview.buildingNow, undefined)
})

test('December 9 runs continue, resume with the same next piece, and end on a miss', async () => {
  openRun()
  const start = await getBuild()
  assert.ok(start.run)
  assert.equal(start.run.landed, 0)
  assert.equal(start.run.dropIndex, 0)
  assert.equal(start.weather?.kind, 'calm')
  for (const [payload, status] of [
    [{x: 0}, 400],
    [{x: 0, dropIndex: -1}, 400],
    [{x: 0, dropIndex: 0.5}, 400],
    [{x: 0, dropIndex: 2}, 409],
  ] as const) {
    const response = await request(Endpoint.Drop, {method: 'POST', payload})
    assert.equal(response.status, status)
  }
  assert.equal(keys.has(`run:${postId}:${alice}`), false)

  const first = await runDrop(0, centerAim(start))
  assert.equal(first.today.status, 'build')
  assert.equal(first.today.run?.landed, 1)
  assert.deepEqual(first.today.block, start.run.nextBlock)
  const resume = await getBuild()
  assert.deepEqual(resume, first.today)
  const active: Preview = await (await request(Endpoint.Preview)).json()
  assert.equal(active.played, false)
  assert.equal(active.runActive, true)
  assert.deepEqual(active.leaderboard, {top: [], rank: null})

  const second = await runDrop(1, centerAim(resume))
  assert.equal(second.today.status, 'build')
  assert.equal(second.today.run?.landed, 2)
  assert.equal(second.today.community.builders, 1)
  assert.equal(second.result.streak, 1)
  assert.deepEqual(await runDrop(0, 102), first)
  assert.deepEqual(await getBuild(), second.today)

  const ending = await runDrop(2, 102)
  assert.equal(ending.result.outcome, 'missed')
  assert.equal(ending.today.status, 'played')
  assert.equal(ending.today.run?.landed, 2)
  assert.equal(ending.today.community.history[0]?.runLanded, 2)
  assert.equal(ending.today.community.dropped, 1)
  const retry = await request(Endpoint.Drop, {
    method: 'POST',
    payload: {x: 0, dropIndex: 3},
  })
  assert.equal(retry.status, 409)
  assert.deepEqual(await runDrop(2, 0), ending)
  assert.deepEqual(await runDrop(0, 102), first)
  assert.deepEqual(await (await request(Endpoint.Today)).json(), ending.today)
})

test('a slip ends an active run without removing its landed blocks', async () => {
  openRun()
  const first = await runDrop(0, centerAim(await getBuild()))
  const nextBuild = await getBuild()
  assert.ok(nextBuild.target)
  const ending = await runDrop(1, nextBuild.target[0] - 1)
  assert.equal(ending.result.outcome, 'slipped')
  assert.equal(ending.today.status, 'played')
  assert.equal(ending.today.run?.landed, 1)
  assert.deepEqual(ending.today.community.tower, first.today.community.tower)
  const next = await request(Endpoint.Drop, {
    method: 'POST',
    payload: {x: 0, dropIndex: 2},
  })
  assert.equal(next.status, 409)
})

test('an unfinished run counts for the streak and expires at UTC midnight', async () => {
  openRun()
  const first = await runDrop(0, centerAim(await getBuild()))
  assert.equal(first.today.status, 'build')
  mock.timers.setTime(Date.parse('2026-12-10T00:00:00Z'))
  const duplicate = await runDrop(0, 102)
  assert.deepEqual(duplicate, first)
  const closed = await request(Endpoint.Drop, {
    method: 'POST',
    payload: {x: 0, dropIndex: 1},
  })
  assert.equal((await closed.json()).status, 'closed')
  assert.equal((await (await request(Endpoint.Today)).json()).status, 'closed')
  setValues(initialTower(otherPost, '2026-12-10'))
  const next = await request(Endpoint.Drop, {
    post: 'other',
    method: 'POST',
    payload: {x: 102, dropIndex: 0},
  })
  const reset: DropResponse = await next.json()
  assert.equal(reset.status, 'run-drop')
  assert.equal(reset.today.status, 'played')
  assert.equal(reset.today.run?.landed, 0)
  assert.equal(reset.result.streak, 2)
})

test('concurrent copies of the same run index commit once and return the same response', async () => {
  openRun()
  overlapDrops = true
  const [first, second] = await Promise.all([runDrop(0, 0), runDrop(0, 102)])
  assert.deepEqual(first, second)
  assert.ok(transactionConflicts >= 1)
  assert.equal(first.today.community.builders, 1)
  assert.equal(first.today.community.history.length, 1)
})

test('interleaved runs use the tower at each commit and keep independent scores', async () => {
  openRun()
  overlapDrops = true
  const [a, b] = await Promise.all([runDrop(0, 0), runDrop(0, 0, 'bob')])
  const [early, late] = a.before.builders === 0 ? [a, b] : [b, a]
  assert.ok(transactionConflicts >= 1)
  assert.equal(late.before.builders, 1)
  assert.deepEqual(late.before.tower, early.today.community.tower)
  const expected = resolveDrop(
    late.before.tower,
    late.block,
    0,
    dailyWeather(runDate),
    true,
  )
  assert.equal(expected.outcome, 'placed')
  assert.deepEqual(late.today.community.tower, expected.tower)
  assert.equal(a.today.status, 'build')
  assert.equal(b.today.status, 'build')
  const nextA = await getBuild()
  assert.deepEqual(nextA.block, a.today.block)
  assert.deepEqual(nextA.community.tower, late.today.community.tower)
  const again = await runDrop(1, centerAim(nextA))
  assert.equal(again.today.status, 'build')
  assert.equal(again.today.run?.landed, 2)
  assert.equal(again.today.community.builders, 2)
  const bobRun = await runDrop(1, 102, 'bob')
  assert.equal(bobRun.today.status, 'played')
  assert.equal(bobRun.today.run?.landed, 1)
  assert.deepEqual(bobRun.before.tower, again.today.community.tower)
  assert.deepEqual((await getBuild()).run, again.today.run)
})

test('the leaderboard ranks finished scores and breaks ties by finish order', async () => {
  openRun()
  await runDrop(0, 102, 'bob')
  await runDrop(0, 102)
  await runDrop(0, centerAim(await getBuild('charlie')), 'charlie')
  const charlie = await runDrop(1, 102, 'charlie')
  assert.equal(charlie.today.leaderboard?.rank, 1)
  const dana = await runDrop(0, 102, 'dana')
  const top = [
    {id: 't2_charlie', name: 'Charlie', landed: 1},
    {id: bob, name: 'Bob', landed: 0},
    {id: alice, name: 'Alice', landed: 0},
  ]
  assert.deepEqual(dana.today.leaderboard, {top, rank: 4})
  const {leaderboard}: Preview = await (await request(Endpoint.Preview)).json()
  assert.deepEqual(leaderboard, {top, rank: 3})
  const reopened: Played = await (await request(Endpoint.Today)).json()
  assert.deepEqual(reopened.leaderboard, {top, rank: 3})
  const guest: Preview = await (
    await request(Endpoint.Preview, {user: 'guest'})
  ).json()
  assert.deepEqual(guest.leaderboard, {top, rank: null})
})

test('gold crowns a specific block when a builder has multiple surviving drops', async () => {
  openRun()
  const first = await runDrop(0, centerAim(await getBuild()))
  assert.equal(first.today.community.tower.at(-1)?.precisionOffset, 0)
  const gold = {id: alice, name: 'Alice', blockId: first.block.id}
  assert.deepEqual(first.today.community.gold, gold)

  const second = await runDrop(1, centerAim(await getBuild()))
  assert.equal(second.result.outcome, 'placed')
  assert.notEqual(second.block.id, first.block.id)
  assert.equal(second.block.builderId, alice)
  assert.deepEqual(second.before.gold, gold)
  assert.deepEqual(second.today.community.gold, gold)
  const preview: Preview = await (await request(Endpoint.Preview)).json()
  assert.deepEqual(preview.gold, gold)

  await runDrop(2, 102)
  await request(Endpoint.Share, {method: 'POST'})
  const comment = comments[0]
  assert.ok(comment && 'text' in comment)
  assert.match(comment.text, /I hold the gold block!/)
})

test('a better drop moves gold and a former holder shares the current state', async () => {
  openRun()
  const first = await runDrop(0, 14)
  assert.equal(first.today.community.gold?.id, alice)
  const ending = await runDrop(1, 102)
  const second = await runDrop(0, centerAim(await getBuild('bob')), 'bob')
  assert.equal(second.today.community.gold?.id, bob)
  const remnant = second.today.community.tower.find(
    block => block.id === first.block.id,
  )
  assert.ok(remnant)
  assert.equal(remnant.grade, first.result.precision?.grade)
  const reopened: Played = await (await request(Endpoint.Today)).json()
  assert.equal(reopened.community.gold?.id, bob)
  assert.deepEqual(reopened.result, ending.result)
  await request(Endpoint.Share, {method: 'POST'})
  const comment = comments[0]
  assert.ok(comment && 'text' in comment)
  assert.doesNotMatch(comment.text, /gold block/)
})

test('a collapse crowns the best surviving block in the same transaction', async () => {
  const date = '2026-12-09'
  const second: Block = {
    shape: 'keystone',
    width: 76,
    height: 16,
    tone: 0,
    id: 't2_second',
    owner: 'Second',
    x: -30,
    precisionOffset: 10,
  }
  const leader: Block = {
    ...second,
    shape: 'sliver',
    width: 24,
    height: 24,
    id: 't2_leader',
    owner: 'Leader',
    x: -1,
    precisionOffset: 0,
  }
  setValues(initialTower(postId, date))
  setValue(
    `tower:${postId}:blocks`,
    JSON.stringify({
      tower: [...generateFoundation(date), second, leader],
      height: 56,
      builders: 2,
      dropped: 0,
      history: [],
      gold: {id: leader.id, name: 'Leader'},
    } satisfies Community),
  )
  mock.timers.setTime(Date.parse(`${date}T10:00:00Z`))
  const result = await runDrop(0, 34)
  assert.equal(result.result.outcome, 'toppled')
  assert.equal(result.today.status, 'played')
  assert.equal(result.today.run?.landed, 0)
  assert.deepEqual(
    result.result.fallen.map(row => row.id),
    [leader.id],
  )
  assert.deepEqual(result.today.community.gold, {id: second.id, name: 'Second'})
  const preview: Preview = await (await request(Endpoint.Preview)).json()
  assert.deepEqual(preview.gold, result.today.community.gold)
  const next = await request(Endpoint.Drop, {
    method: 'POST',
    payload: {x: 0, dropIndex: 1},
  })
  assert.equal(next.status, 409)
})

function setMilestoneFixture(date: string) {
  const tower: Block[] = [
    ...generateFoundation(date),
    ...Array.from(
      {length: 6},
      (_, i): Block => ({
        shape: 'keystone',
        width: 76,
        height: 13,
        tone: 0,
        id: `t2_crew${i}`,
        owner: `Crew${i}`,
        x: i === 5 ? 35 : 0,
      }),
    ),
  ]
  setValues(initialTower(postId, date))
  setValue(
    `tower:${postId}:blocks`,
    JSON.stringify({
      tower,
      height: 94,
      builders: 6,
      dropped: 0,
      history: [],
    } satisfies Community),
  )
  mock.timers.setTime(Date.parse(`${date}T10:00:00Z`))
}

test('the run receipt keeps each milestone after a collapse below it', async () => {
  openRun()
  let today = await getBuild()
  const milestones = []
  while (today.community.height < 400) {
    assert.ok(today.run && today.run.dropIndex < 40)
    // Offset a lower block so its joint can give way after both crossings.
    const offset = today.run.dropIndex === 1 ? -15 : 0
    const drop = await runDrop(today.run.dropIndex, centerAim(today) + offset)
    assert.equal(drop.result.outcome, 'placed')
    assert.equal(drop.today.status, 'build')
    if (drop.result.milestone) {
      milestones.push(drop.result.milestone)
      assert.equal(
        drop.today.community.history[0]?.milestone,
        drop.result.milestone,
      )
    }
    today = drop.today
  }
  assert.deepEqual(milestones, [150, 400])
  assert.ok(today.run)

  const collapse = await runDrop(today.run.dropIndex, -74)
  assert.equal(collapse.result.outcome, 'toppled')
  assert.equal(collapse.result.milestone, undefined)
  assert.ok(collapse.today.community.height < 150)
  assert.equal(collapse.today.community.highestMilestone, 400)
  assert.equal(collapse.today.status, 'played')
  assert.deepEqual(collapse.today.run, {landed: today.run.landed, milestones})
  const preview: Preview = await (await request(Endpoint.Preview)).json()
  assert.equal(preview.highestMilestone, 400)
  const reopened: Played = await (await request(Endpoint.Today)).json()
  assert.deepEqual(reopened.run, collapse.today.run)
  await request(Endpoint.Share, {method: 'POST'})
  const comment = comments[0]
  assert.ok(comment && 'text' in comment)
  assert.ok(
    comment.text.startsWith(
      `I stacked ${today.run.landed} blocks on today's tower 🏗️`,
    ),
  )
  assert.match(comment.text, /I reached Treetops and Rooftops!/)
})

test('crossing 10 metres on December 8 creates no milestone or gold state', async () => {
  setMilestoneFixture('2026-12-08')
  const result = await drop(19)
  assert.equal(result.status, 'submitted')
  assert.ok(result.today.community.height >= 100)
  assert.deepEqual(
    result.today.community.tower,
    resolveDrop(result.before.tower, result.block, 19).tower,
  )
  assert.equal(result.today.community.gold, undefined)
  assert.equal(result.today.community.highestMilestone, undefined)
  assert.equal(result.today.community.history[0]?.milestone, undefined)
  assert.equal(result.today.result.milestone, undefined)
  const preview: Preview = await (await request(Endpoint.Preview)).json()
  assert.equal(preview.highestMilestone, undefined)
})

test('share offers copy if Reddit denies consent or returns the app as author', async t => {
  t.mock.method(console, 'error', () => {})
  await drop(0)
  for (const mode of ['denied', 'app'] as const) {
    commentMode = mode
    const response: ShareResponse = await (
      await request(Endpoint.Share, {method: 'POST'})
    ).json()
    assert.equal(response.status, 'copy')
  }
  assert.equal(appCommentsDeleted, 1)
})

test('guests get no join prompt and cannot subscribe', async () => {
  const prompt = await request(Endpoint.Join, {user: 'guest'})
  assert.equal(prompt.status, 200)
  assert.deepEqual(await prompt.json(), {subreddit: null})
  const join = await request(Endpoint.Join, {user: 'guest', method: 'POST'})
  assert.equal(join.status, 401)
  assert.equal(subscriptionAttempts, 0)
})

test('a successful join hides the prompt across posts for the same builder', async () => {
  const prompt = await request(Endpoint.Join)
  assert.equal(prompt.status, 200)
  assert.deepEqual(await prompt.json(), {subreddit: 'theyard'})
  assert.equal(subscriptionAttempts, 0)

  const join = await request(Endpoint.Join, {method: 'POST'})
  assert.equal(join.status, 200)
  assert.deepEqual(await join.json(), {status: 'joined'})
  assert.equal(subscriptionAttempts, 1)

  const sameCommunity = await request(Endpoint.Join, {post: 'other'})
  assert.deepEqual(await sameCommunity.json(), {subreddit: null})
  const otherBuilder = await request(Endpoint.Join, {user: 'bob'})
  assert.deepEqual(await otherBuilder.json(), {subreddit: 'theyard'})

  const repeat = await request(Endpoint.Join, {method: 'POST', post: 'other'})
  assert.equal(repeat.status, 200)
  assert.deepEqual(await repeat.json(), {status: 'joined'})
  assert.equal(subscriptionAttempts, 1)
})

test('a rejected subscription leaves the join prompt available for retry', async t => {
  t.mock.method(console, 'error', () => {})
  subscriptionDenied = true
  const denied = await request(Endpoint.Join, {method: 'POST'})
  assert.equal(denied.status, 502)
  assert.equal(subscriptionAttempts, 1)
  const prompt = await request(Endpoint.Join)
  assert.deepEqual(await prompt.json(), {subreddit: 'theyard'})

  subscriptionDenied = false
  const retry = await request(Endpoint.Join, {method: 'POST'})
  assert.equal(retry.status, 200)
  assert.deepEqual(await retry.json(), {status: 'joined'})
  assert.equal(subscriptionAttempts, 2)
})

test('wrong methods and unknown paths return 404', async () => {
  assert.equal((await request(Endpoint.Drop)).status, 404)
  assert.equal((await request('/')).status, 404)
})
