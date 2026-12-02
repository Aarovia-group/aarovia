import assert from 'node:assert'
import { normalizeLeadMobile } from './lead-duplicate.service'

assert.equal(normalizeLeadMobile('9187654321'), '+919187654321')
assert.equal(normalizeLeadMobile('0 9187654321'), '+919187654321')
assert.equal(normalizeLeadMobile('+91 91876 54321'), '+919187654321')
assert.equal(normalizeLeadMobile('+1 (415) 555-0123'), '+14155550123')

console.log('Lead duplicate normalization tests passed.')
