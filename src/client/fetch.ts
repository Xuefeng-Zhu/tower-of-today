import {
  type CraneUpdate,
  type DropInput,
  type DropResponse,
  Endpoint,
  type ErrorRsp,
  type JoinPrompt,
  type JoinResponse,
  type NextTower,
  type Preview,
  type ShareResponse,
  type Today,
} from '../shared/api.ts'

async function request<T>(endpoint: string, init?: RequestInit): Promise<T> {
  const response = await fetch(endpoint, init)
  if (!response.ok)
    throw new Error(`Daily Tower request returned ${response.status}`)
  return response.json()
}

export const getPreview = () => request<Preview>(Endpoint.Preview)
export const getToday = () => request<Today>(Endpoint.Today)
export const getNextTower = () => request<NextTower>(Endpoint.Next)
export const getJoinPrompt = () => request<JoinPrompt>(Endpoint.Join)
export const joinCommunity = () =>
  request<JoinResponse>(Endpoint.Join, {method: 'POST'})
export const postReceipt = () =>
  request<ShareResponse>(Endpoint.Share, {method: 'POST'})
export const syncCrane = (after: number, dropIndex?: number) => {
  const query = new URLSearchParams({after: String(after)})
  if (dropIndex !== undefined) query.set('join', String(dropIndex))
  return request<CraneUpdate>(`${Endpoint.Crane}?${query}`, {method: 'POST'})
}
export const submitResult = (drop: DropInput) =>
  fetch(Endpoint.Drop, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(drop),
  }).then(async (response): Promise<DropResponse | {status: 'crane-turn'}> => {
    if (response.ok) return response.json()
    if (response.status === 409) {
      const error: ErrorRsp & {code?: string} = await response.json()
      if (error.code === 'crane-turn') return {status: 'crane-turn'}
    }
    throw new Error(`Daily Tower request returned ${response.status}`)
  })
