import {
  type DropInput,
  type DropResponse,
  Endpoint,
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
export const postReceipt = () =>
  request<ShareResponse>(Endpoint.Share, {method: 'POST'})
export const submitResult = (drop: DropInput) =>
  request<DropResponse>(Endpoint.Drop, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(drop),
  })
