import {context, reddit, redis} from '@devvit/web/server'
import type {T3} from '@devvit/web/shared'
import {DAY_MS, dayStart, utcDate} from '../shared/api.ts'
import {hasDailyFeatures} from '../shared/tower.ts'
import {initialTower} from './db.ts'

type DailyPost = {id: T3; url: string}
type Publication = DailyPost | {pending: true}

const FIRST_DATE = 'tower:first-date'
const publicationKey = (date: string) => `tower:post:${date}`

export async function getDailyPost(date: string): Promise<DailyPost | null> {
  const raw = await redis.get(publicationKey(date))
  const record: Publication | null = raw ? JSON.parse(raw) : null
  return record && 'id' in record ? record : null
}

const titleFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: 'UTC',
  weekday: 'short',
  month: 'short',
  day: 'numeric',
})

function dailyTitle(date: string, firstDate: string) {
  const edition =
    Math.round((dayStart(date) - dayStart(firstDate)) / DAY_MS) + 1
  return `Daily Tower #${edition} — ${titleFormat.format(dayStart(date)).replace(',', '')}`
}

export async function createDailyPost(
  date = utcDate(),
): Promise<DailyPost | null> {
  const existing = await getDailyPost(date)
  if (existing) return existing

  // The lease exceeds Devvit's 30-second request lifetime. Keep it on failure
  // so a retry can find a post whose submit call timed out after publishing it.
  const lock = `tower:publish-lock:${date}`
  const locked = await redis.set(lock, '1', {
    nx: true,
    expiration: new Date(Date.now() + 45_000),
  })
  if (!locked) return getDailyPost(date)

  const key = publicationKey(date)
  const raw = await redis.get(key)
  const record: Publication | null = raw ? JSON.parse(raw) : null
  if (record && 'id' in record) return record

  await redis.set(FIRST_DATE, date, {nx: true})
  const firstDate = await redis.get(FIRST_DATE)
  if (!firstDate) throw new Error('Daily Tower first date is missing')
  const title = dailyTitle(date, firstDate)
  const {appSlug, subredditName} = context

  let post: DailyPost | undefined
  if (record?.pending) {
    const recent = await reddit.getNewPosts({subredditName, limit: 100}).all()
    for (const candidate of recent) {
      if (
        candidate.title !== title ||
        candidate.authorName.toLowerCase() !== appSlug
      )
        continue
      const data = await candidate.getPostData()
      if (data?.dailyTowerDate !== date) continue
      post = {id: candidate.id, url: candidate.url}
      break
    }
  }

  if (!post) {
    await redis.set(key, JSON.stringify({pending: true} satisfies Publication))
    const created = await reddit.submitCustomPost({
      subredditName,
      runAs: 'APP',
      entry: 'default',
      title,
      postData: {dailyTowerDate: date},
      textFallback: {
        text: hasDailyFeatures(date)
          ? 'Keep stacking on the shared tower until a block falls. One ranked run per builder each day.'
          : 'Build one shared tower, one block per builder each day.',
      },
    })
    post = {id: created.id, url: created.url}
  }

  await redis.mSet({
    ...initialTower(post.id, date),
    [key]: JSON.stringify(post),
  })
  return post
}
