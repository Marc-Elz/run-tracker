/** Wording of the Trends screen (#239). Pure. */

/** "16.0 km": one decimal is enough for a total, and keeps the line short */
export const formatTrendKm = (metres: number) => `${(metres / 1000).toFixed(1)} km`

/** "19 Dec", with the weekday if asked, and with the year when it isn't this one */
export function formatTrendDay(ms: number, now: number, weekday = false): string {
  const sameYear = new Date(ms).getFullYear() === new Date(now).getFullYear()
  return new Date(ms).toLocaleDateString('en-GB', {
    ...(weekday ? { weekday: 'short' as const } : {}),
    day: 'numeric',
    month: 'short',
    ...(sameYear ? {} : { year: 'numeric' as const }),
  })
}

export function streakText(weeks: number): string {
  if (weeks === 0) return 'No run this week or last week'
  return `${weeks} ${weeks === 1 ? 'week' : 'weeks'} in a row`
}
