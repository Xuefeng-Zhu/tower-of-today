import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import type {AddressInfo} from 'node:net'
import {after, afterEach, before, beforeEach, mock, test} from 'node:test'
import {type Context, reddit, redis, runWithContext} from '@devvit/web/server'
import type {T2, T3} from '@devvit/web/shared'
import {
  type Community,
  type DropResponse,
  Endpoint,
  type NextTower,
  type Played,
  type Preview,
  type Result,
  type ShareResponse,
  type Today,
} from '../shared/api.ts'
import {
  type Block,
  dailyShapeSet,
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
const keys = new Map<string, string>()
const revisions = new Map<string, number>()
let transactionConflicts = 0
let overlapDrops = false
let releaseFirstCommit: (() => void) | undefined
let posts: TestPublication[] = []
let comments: Parameters<typeof reddit.submitComment>[0][] = []
let commentMode: 'user' | 'denied' | 'app' = 'user'
let appCommentsDeleted = 0

function setValue(key: string, value: string) {
  keys.set(key, value)
  revisions.set(key, (revisions.get(key) ?? 0) + 1)
}

function setValues(values: Record<string, string>) {
  for (const [key, value] of Object.entries(values)) setValue(key, value)
}

const server = createServer(async (req, rsp) => {
  const user = req.headers['x-test-user']
  const userId = user === 'alice' ? alice : user === 'bob' ? bob : undefined
  const context: Context = {
    appName: 'daily-tower',
    appSlug: 'daily-tower',
    appVersion: '0.0.0',
    subredditId: 't5_yard',
    subredditName: 'theyard',
    postId: req.headers['x-test-post'] === 'other' ? otherPost : postId,
    userId,
    username: user === 'alice' ? 'Alice' : user === 'bob' ? 'Bob' : undefined,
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
    user?: 'alice' | 'bob' | 'guest'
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
  user: 'alice' | 'bob' = 'alice',
): Promise<DropResponse> {
  const response = await request(Endpoint.Drop, {
    method: 'POST',
    payload: {x},
    user,
  })
  assert.equal(response.status, 200)
  return response.json()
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
      payload: {x: 0},
    })
  ).json()
  assert.equal(reset.status, 'submitted')
  assert.equal(reset.today.result.streak, 1)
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

test('a ranked drop and its shared receipt use the post’s daily shapes', async () => {
  const sunday = '2026-12-13'
  setValues(initialTower(postId, sunday))
  mock.timers.setTime(Date.parse(`${sunday}T10:00:00Z`))
  const today: Today = await (await request(Endpoint.Today)).json()
  assert.equal(today.status, 'build')
  const shapes = dailyShapeSet(sunday)
  assert.ok(shapes)
  assert.ok(shapes.includes(today.block.shape))
  assert.ok(today.target)

  const submitted = await drop(
    Math.round((today.target[0] + today.target[1]) / 2),
  )
  assert.equal(submitted.status, 'submitted')
  assert.deepEqual(submitted.block, today.block)
  assert.equal(submitted.today.result.precision?.grade, 'PERFECT')
  const preview: Preview = await (await request(Endpoint.Preview)).json()
  assert.equal(preview.date, sunday)
  assert.equal(preview.crown.at(-1)?.shape, today.block.shape)

  const share: ShareResponse = await (
    await request(Endpoint.Share, {method: 'POST'})
  ).json()
  assert.equal(share.status, 'posted')
  const comment = comments[0]
  assert.ok(comment && 'text' in comment)
  assert.ok(
    comment.text
      .split('\n')
      .includes(
        `Daily shapes · ${shapes.map(id => SHAPES[id].name).join(' · ')}`,
      ),
  )
})

test('the server commits wind drift using the post date and returns the landing position', async () => {
  const date = '2026-12-15'
  setValues(initialTower(postId, date))
  mock.timers.setTime(Date.parse(`${date}T10:00:00Z`))
  const today: Today = await (await request(Endpoint.Today)).json()
  assert.equal(today.status, 'build')
  assert.deepEqual(today.weather, {kind: 'wind', offset: 7})
  const calm = landingWindow(today.community.tower, today.block)
  assert.ok(calm)
  assert.deepEqual(
    today.target,
    calm.map(x => x - 7),
  )
  const x = Math.round((calm[0] + calm[1]) / 2) - 7
  const submitted = await drop(x)
  assert.equal(submitted.status, 'submitted')
  assert.equal(submitted.today.result.x, x)
  assert.equal(submitted.today.result.landingX, x + 7)
  assert.equal(submitted.today.result.outcome, 'placed')
  assert.equal(submitted.today.community.tower.at(-1)?.x, x + 7)
  const repeated = await drop(0)
  assert.equal(repeated.status, 'already-played')
  assert.deepEqual(repeated.today.result, submitted.today.result)

  const preview: Preview = await (await request(Endpoint.Preview)).json()
  assert.deepEqual(preview.weather, today.weather)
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
  const piece = playerBlock(date, {id: alice, name: 'Alice'})
  const today: Today = await (await request(Endpoint.Today)).json()
  assert.equal(today.status, 'build')
  assert.equal(today.weather, undefined)
  assert.deepEqual(today.block, piece)
  assert.deepEqual(today.target, landingWindow(foundation, piece))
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

test('the crown commits with the first drop and an equally precise drop leaves it there', async () => {
  const date = '2026-12-09'
  setValues(initialTower(postId, date))
  mock.timers.setTime(Date.parse(`${date}T10:00:00Z`))
  const first = await drop(1)
  assert.equal(first.status, 'submitted')
  assert.equal(first.today.community.tower.at(-1)?.precisionOffset, 0)
  const gold = {id: alice, name: 'Alice'}
  assert.deepEqual(first.today.community.gold, gold)

  const second = await drop(-3, 'bob')
  assert.equal(second.status, 'submitted')
  assert.equal(second.today.community.tower.at(-1)?.precisionOffset, 0)
  assert.deepEqual(second.before.gold, gold)
  assert.deepEqual(second.today.community.gold, gold)
  const preview: Preview = await (await request(Endpoint.Preview)).json()
  assert.deepEqual(preview.gold, gold)

  await request(Endpoint.Share, {method: 'POST'})
  const comment = comments[0]
  assert.ok(comment && 'text' in comment)
  assert.match(comment.text, /I hold the gold block!/)
})

test('a better drop moves gold and a former holder shares the current state', async () => {
  const date = '2026-12-09'
  setValues(initialTower(postId, date))
  mock.timers.setTime(Date.parse(`${date}T10:00:00Z`))
  const first = await drop(10)
  assert.equal(first.status, 'submitted')
  assert.equal(first.today.community.gold?.id, alice)
  const next: Today = await (
    await request(Endpoint.Today, {user: 'bob'})
  ).json()
  assert.equal(next.status, 'build')
  assert.ok(next.target)
  const second = await drop(
    Math.round((next.target[0] + next.target[1]) / 2),
    'bob',
  )
  assert.equal(second.status, 'submitted')
  assert.equal(second.today.community.gold?.id, bob)
  const remnant = second.today.community.tower.find(block => block.id === alice)
  assert.ok(remnant)
  assert.equal(remnant.grade, first.today.result.precision?.grade)
  const reopened: Played = await (await request(Endpoint.Today)).json()
  assert.equal(reopened.community.gold?.id, bob)
  assert.deepEqual(reopened.result, first.today.result)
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
    x: -10,
    precisionOffset: 10,
  }
  const leader: Block = {
    ...second,
    shape: 'sliver',
    width: 24,
    height: 24,
    id: 't2_leader',
    owner: 'Leader',
    x: -5,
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
  const result = await drop(17)
  assert.equal(result.status, 'submitted')
  assert.equal(result.today.result.outcome, 'toppled')
  assert.deepEqual(
    result.today.result.fallen.map(row => row.id),
    [leader.id],
  )
  assert.deepEqual(result.today.community.gold, {id: second.id, name: 'Second'})
  const preview: Preview = await (await request(Endpoint.Preview)).json()
  assert.deepEqual(preview.gold, result.today.community.gold)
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

test('a milestone is awarded once and survives a collapse below it', async () => {
  setMilestoneFixture('2026-12-09')
  const crossing = await drop(19)
  assert.equal(crossing.status, 'submitted')
  assert.equal(crossing.before.highestMilestone, undefined)
  assert.equal(crossing.today.result.milestone, 100)
  assert.equal(crossing.today.community.highestMilestone, 100)
  assert.equal(crossing.today.community.height, 106)
  assert.deepEqual(crossing.today.community.history[0], {
    owner: 'Alice',
    outcome: 'placed',
    delta: 12,
    fallen: 0,
    milestone: 100,
  })

  const collapse = await drop(59, 'bob')
  assert.equal(collapse.status, 'submitted')
  assert.equal(collapse.today.result.outcome, 'toppled')
  assert.equal(collapse.today.result.milestone, undefined)
  assert.equal(collapse.today.community.height, 81)
  assert.equal(collapse.today.community.highestMilestone, 100)
  const preview: Preview = await (await request(Endpoint.Preview)).json()
  assert.equal(preview.height, 81)
  assert.equal(preview.highestMilestone, 100)
  const reopened: Played = await (await request(Endpoint.Today)).json()
  assert.equal(reopened.result.milestone, 100)
  assert.deepEqual(
    reopened.community.history[1],
    crossing.today.community.history[0],
  )
  assert.equal((await drop(19)).status, 'already-played')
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

test('wrong methods and unknown paths return 404', async () => {
  assert.equal((await request(Endpoint.Drop)).status, 404)
  assert.equal((await request('/')).status, 404)
})
