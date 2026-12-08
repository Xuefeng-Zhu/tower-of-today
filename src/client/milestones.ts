import {type MilestoneHeight, milestoneProgress} from '../shared/milestones.ts'

export function showMilestoneProgress(
  panel: HTMLElement,
  height: number,
  highest?: MilestoneHeight,
) {
  const label = panel.querySelector<HTMLElement>('.milestone-distance')
  const badge = panel.querySelector<HTMLElement>('.milestone-badge')
  const bar = panel.querySelector<HTMLProgressElement>('progress')
  if (!label || !badge || !bar) return

  const {reached, next, distance, value, max} = milestoneProgress(
    height,
    highest,
  )
  label.hidden = bar.hidden = !next
  label.textContent = next ? `${distance / 10} m to the ${next}` : ''
  if (next) {
    bar.max = max
    bar.value = value
    bar.setAttribute('aria-label', label.textContent)
  }
  badge.hidden = !reached
  badge.textContent = reached ? `Reached ${reached}` : ''
}
