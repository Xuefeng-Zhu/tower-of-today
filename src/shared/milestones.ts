export const MILESTONES = [
  {height: 150, name: 'Treetops'},
  {height: 400, name: 'Rooftops'},
  {height: 800, name: 'Clouds'},
  {height: 1500, name: 'Stratosphere'},
] as const

export type MilestoneHeight = (typeof MILESTONES)[number]['height']

export function milestoneName(height?: MilestoneHeight) {
  return MILESTONES.find(mark => mark.height === height)?.name
}

export function crossedMilestone(
  before: number,
  after: number,
  highest?: MilestoneHeight,
) {
  return MILESTONES.findLast(
    mark =>
      mark.height > Math.max(before, highest ?? 0) && mark.height <= after,
  )?.height
}

export function milestoneProgress(height: number, highest?: MilestoneHeight) {
  const reached =
    highest ?? MILESTONES.findLast(mark => mark.height <= height)?.height ?? 0
  const next = MILESTONES.find(mark => mark.height > reached)
  return {
    reached: MILESTONES.find(mark => mark.height === reached)?.name,
    next: next?.name,
    distance: next ? next.height - height : 0,
    value: Math.max(0, height - reached),
    max: next ? next.height - reached : 0,
  }
}
