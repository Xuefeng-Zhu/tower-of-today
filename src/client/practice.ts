import {
  type Block,
  dailyWeather,
  generateFoundation,
  landingWindow,
  type Piece,
  randomPiece,
  resolveDrop,
  towerHeight,
} from '../shared/tower.ts'

const foundation: readonly Block[] = generateFoundation('warm-up')
export const practiceBase = {tower: foundation, height: towerHeight(foundation)}

export function practiceSwing(date: string, random = Math.random) {
  const block = {...randomPiece(date, random), id: 'warm-up', owner: 'Warm-up'}
  return {block, target: landingWindow(foundation, block, dailyWeather(date))}
}

export function practiceDrop(date: string, block: Piece, x: number) {
  const {tower, ...result} = resolveDrop(
    foundation,
    block,
    x,
    dailyWeather(date),
  )
  const height = towerHeight(tower)
  return {
    stack: {tower, height},
    result: {...result, x, delta: height - practiceBase.height},
  }
}
