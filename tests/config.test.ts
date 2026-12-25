import assert from 'node:assert/strict'
import test from 'node:test'
import { allowedNumbers, normalizePhone } from '../src/config.js'

test('phone validation accepts E.164 digits, rejects malformed input', () => {
	assert.equal(normalizePhone('14155550123'), '14155550123')
	assert.throws(() => normalizePhone('+14155550123'))
	assert.throws(() => normalizePhone('123'))
})

test('allowlist trims entries and never adds an implicit default', () => {
	assert.deepEqual([...allowedNumbers('14155550123, 442071838750')], ['14155550123', '442071838750'])
	assert.equal(allowedNumbers(undefined).size, 0)
	assert.throws(() => allowedNumbers('not-a-number'))
})
