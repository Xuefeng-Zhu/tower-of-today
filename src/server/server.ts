import type {IncomingMessage, ServerResponse} from 'node:http'
import {context, reddit, redis, type TaskResponse} from '@devvit/web/server'
import type {T3, TriggerResponse, UiResponse} from '@devvit/web/shared'
import {
  type DropInput,
  Endpoint,
  type ErrorRsp,
  type JoinPrompt,
  type JoinResponse,
  type NextTower,
  resultShareText,
  type ShareResponse,
  utcDate,
} from '../shared/api.ts'
import {type Builder, TRAVEL} from '../shared/tower.ts'
import {
  getPreview,
  getReceipt,
  getToday,
  shareKey,
  submitDrop,
  updateCrane,
} from './db.ts'
import {createDailyPost, getDailyPost} from './posts.ts'

export async function onReq(
  req: IncomingMessage,
  rsp: ServerResponse,
): Promise<void> {
  try {
    await route(req, rsp)
  } catch (error) {
    console.error('Daily Tower request failed', {
      method: req.method,
      url: req.url,
      error,
    })
    if (!rsp.headersSent) fail(rsp, 500, 'The yard is temporarily unavailable.')
  }
}

async function route(req: IncomingMessage, rsp: ServerResponse): Promise<void> {
  const path = req.url?.split('?', 1)[0]
  switch (`${req.method} ${path}`) {
    case `GET ${Endpoint.Preview}`: {
      const postId = context.postId
      const preview = postId && (await getPreview(postId, context.userId))
      if (!preview) return fail(rsp, 404, 'Tower not found.')
      return writeJson(rsp, preview)
    }
    case `GET ${Endpoint.Today}`: {
      const postId = context.postId
      const today = postId && (await getToday(postId, await currentBuilder()))
      if (!today) return fail(rsp, 404, 'Tower not found.')
      return writeJson(rsp, today)
    }
    case `POST ${Endpoint.Crane}`: {
      const postId = context.postId
      if (!postId) return fail(rsp, 404, 'Tower not found.')
      const player = await currentBuilder()
      if (!player) return fail(rsp, 401, 'Log in to build.')
      const query = new URLSearchParams(req.url?.split('?', 2)[1])
      const join = query.has('join') ? Number(query.get('join')) : undefined
      const after = query.has('after') ? Number(query.get('after')) : undefined
      if (
        (join !== undefined && !isDropIndex(join)) ||
        (after !== undefined && !isDropIndex(after))
      )
        return fail(rsp, 400, 'Invalid crane request.')
      const response = await updateCrane(postId, player, join, after)
      if (!response) return fail(rsp, 404, 'Tower not found.')
      if ('error' in response)
        return fail(rsp, response.statusCode, response.error)
      return writeJson(rsp, response)
    }
    case `POST ${Endpoint.Drop}`: {
      const postId = context.postId
      if (!postId) return fail(rsp, 404, 'Tower not found.')
      const player = await currentBuilder()
      if (!player) return fail(rsp, 401, 'Log in to build.')
      const drop = await readAim(req)
      if (!drop) return fail(rsp, 400, 'Invalid drop position.')
      const response = await submitDrop(postId, player, drop)
      if (!response) return fail(rsp, 404, 'Tower not found.')
      if ('error' in response) {
        const {statusCode, ...error} = response
        return writeJson<ErrorRsp>(rsp, error, statusCode)
      }
      return writeJson(rsp, response)
    }
    case `POST ${Endpoint.Share}`: {
      const {postId, userId} = context
      if (!postId) return fail(rsp, 404, 'Tower not found.')
      if (!userId) return fail(rsp, 401, 'Log in to post your result.')
      return writeJson<ShareResponse>(rsp, await shareReceipt(postId, userId))
    }
    case `GET ${Endpoint.Join}`:
    case `POST ${Endpoint.Join}`: {
      const {subredditId, subredditName, userId} = context
      const key = subredditId && userId && `joined:${subredditId}:${userId}`
      if (req.method === 'GET') {
        const canJoin = key && subredditName && !(await redis.get(key))
        return writeJson<JoinPrompt>(rsp, {
          subreddit: canJoin ? subredditName : null,
        })
      }

      if (!userId) return fail(rsp, 401, 'Log in to join the community.')
      if (!key || !subredditName) return fail(rsp, 404, 'Community not found.')
      if (!(await redis.get(key))) {
        try {
          await reddit.subscribeToCurrentSubreddit()
        } catch (error) {
          console.error('Daily Tower could not join the community', {
            subredditId,
            error,
          })
          return fail(rsp, 502, 'Couldn’t join the community. Try again.')
        }
        // Devvit keeps membership private, so remember joins confirmed by the app.
        await redis.set(key, '1').catch(error => {
          console.error('Daily Tower could not save the join confirmation', {
            subredditId,
            error,
          })
        })
      }
      return writeJson<JoinResponse>(rsp, {status: 'joined'})
    }
    case `GET ${Endpoint.Next}`: {
      const post = await getDailyPost(utcDate())
      return writeJson<NextTower>(rsp, {
        url: post?.id !== context.postId ? (post?.url ?? null) : null,
      })
    }
    case `POST ${Endpoint.OnMenuNewPost}`: {
      const post = await createDailyPost()
      if (!post) {
        return writeJson<UiResponse>(rsp, {
          showToast: {text: 'Today’s tower is opening. Try again in a moment.'},
        })
      }
      return writeJson<UiResponse>(rsp, {
        showToast: {text: 'Today’s tower is open.', appearance: 'success'},
        navigateTo: post.url,
      })
    }
    case `POST ${Endpoint.OnAppInstall}`:
      await createDailyPost()
      return writeJson<TriggerResponse>(rsp, {})
    case `POST ${Endpoint.OnDailyPost}`:
      await createDailyPost()
      return writeJson<TaskResponse>(rsp, {status: 'ok'})
    default:
      return fail(rsp, 404, 'Not found.')
  }
}

async function currentBuilder(): Promise<Builder | null> {
  const {userId, username} = context
  if (!userId) return null
  const name = username ?? (await reddit.getCurrentUsername())
  return name ? {id: userId, name} : null
}

async function shareReceipt(
  postId: T3,
  userId: string,
): Promise<ShareResponse> {
  const receipt = await getReceipt(postId, userId)
  if (!receipt) return {status: 'copy'}

  const key = shareKey(postId, userId)
  const claimed = await redis.set(key, 'posting', {
    nx: true,
    expiration: new Date(Date.now() + 45_000),
  })
  if (!claimed)
    return {status: (await redis.get(key)) === 'posted' ? 'posted' : 'copy'}

  let posted = false
  try {
    const comment = await reddit.submitComment({
      id: postId,
      text: resultShareText(
        receipt.date,
        receipt.result,
        receipt.holdsGold,
        receipt.run,
      ),
      runAs: 'USER',
    })
    const matches = comment.authorId
      ? comment.authorId === userId
      : Boolean(
          context.username &&
            comment.authorName.toLowerCase() === context.username.toLowerCase(),
        )
    if (!matches) {
      // Some unapproved Devvit builds fall back to posting as the app.
      await comment.delete()
      return {status: 'copy'}
    }
    posted = true
    await redis.set(key, 'posted')
    return {status: 'posted'}
  } catch (error) {
    console.error('Daily Tower could not post a receipt', {postId, error})
    return {status: posted ? 'posted' : 'copy'}
  } finally {
    if (!posted) await redis.del(key).catch(() => {})
  }
}

async function readAim(req: IncomingMessage): Promise<DropInput | null> {
  const chunks: Buffer[] = []
  let bytes = 0
  for await (const chunk of req) {
    bytes += chunk.length
    if (bytes <= 128) chunks.push(chunk)
  }
  if (bytes > 128) return null
  try {
    const input: unknown = JSON.parse(Buffer.concat(chunks).toString())
    if (!input || typeof input !== 'object' || !('x' in input)) return null
    const keys = Object.keys(input)
    const {x} = input
    if (typeof x !== 'number' || !Number.isInteger(x) || Math.abs(x) > TRAVEL)
      return null
    if (keys.length === 1) return {x: x || 0}
    if (!('dropIndex' in input) || !isDropIndex(input.dropIndex)) return null
    const {dropIndex} = input
    if (keys.length === 2) return {x: x || 0, dropIndex}
    if (keys.length !== 3 || !('lease' in input) || !isDropIndex(input.lease))
      return null
    return {x: x || 0, dropIndex, lease: input.lease}
  } catch {
    return null
  }
}

function isDropIndex(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value >= 0 &&
    value < Number.MAX_SAFE_INTEGER
  )
}

function fail(rsp: ServerResponse, status: number, error: string) {
  writeJson<ErrorRsp>(rsp, {error}, status)
}

function writeJson<T>(rsp: ServerResponse, json: T, status = 200): void {
  const body = JSON.stringify(json)
  rsp.writeHead(status, {
    'Content-Length': Buffer.byteLength(body),
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
  })
  rsp.end(body)
}
