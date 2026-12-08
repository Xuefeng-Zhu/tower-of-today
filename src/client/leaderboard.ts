import type {Leaderboard} from '../shared/api.ts'

export function showLeaderboard(
  panel: HTMLElement,
  board?: Leaderboard,
  bestLine?: HTMLElement,
) {
  const list = panel.querySelector('ol')
  const rank = panel.querySelector<HTMLElement>('.your-rank')
  if (!list || !rank) return

  const top = board?.top ?? []
  const best = top[0]
  if (bestLine) {
    bestLine.textContent = best
      ? `Best run today: u/${best.name} · ${best.landed} in a row`
      : ''
    bestLine.hidden = !best
  }
  const entries = bestLine ? top.slice(1) : top
  list.hidden = !entries.length
  list.replaceChildren(
    ...entries.map(entry => {
      const item = document.createElement('li')
      const row = document.createElement('div')
      const name = document.createElement('span')
      const score = document.createElement('strong')
      name.textContent = `u/${entry.name}`
      name.title = name.textContent
      score.textContent = String(entry.landed)
      score.setAttribute('aria-label', `${entry.landed} in a row`)
      row.append(name, score)
      item.append(row)
      return item
    }),
  )
  rank.hidden = board?.rank == null
  rank.textContent = board?.rank == null ? '' : `Your rank #${board.rank}`
  panel.hidden = !entries.length && rank.hidden
}
