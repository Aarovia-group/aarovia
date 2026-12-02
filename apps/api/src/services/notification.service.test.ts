import assert from 'node:assert'
import { getIndiaCalendarDayRange } from './notification.service'

const beforeIndiaMidnight = getIndiaCalendarDayRange(new Date('2026-04-04T18:29:59.999Z'))
assert.equal(beforeIndiaMidnight.date, '2026-04-04')
assert.equal(beforeIndiaMidnight.start.toISOString(), '2026-04-03T18:30:00.000Z')
assert.equal(beforeIndiaMidnight.end.toISOString(), '2026-04-04T18:30:00.000Z')

const atIndiaMidnight = getIndiaCalendarDayRange(new Date('2026-04-04T18:30:00.000Z'))
assert.equal(atIndiaMidnight.date, '2026-04-05')
assert.equal(atIndiaMidnight.start.toISOString(), '2026-04-04T18:30:00.000Z')

console.log('Follow-up reminder date-boundary tests passed.')
