import assert from 'node:assert/strict'
import test from 'node:test'
import { fetchWithRetry, RateLimiter, RETRYABLE_STATUS } from '../src/retry.js'

const makeResponse = (status: number) => new Response(status === 200 ? 'ok' : 'err', { status })

test('fetchWithRetry retries transient statuses once and returns the success', async () => {
	assert.equal(RETRYABLE_STATUS.has(429), true)
	assert.equal(RETRYABLE_STATUS.has(500), false)
	let calls = 0
	const res = await fetchWithRetry(async () => {
		calls++
		return makeResponse(calls === 1 ? 503 : 200)
	}, { delayMs: 1 })
	assert.equal(res.status, 200)
	assert.equal(calls, 2)
})

test('fetchWithRetry does not retry non-retryable statuses or exhaust retries', async () => {
	let calls = 0
	const notRetryable = await fetchWithRetry(async () => { calls++; return makeResponse(400) }, { delayMs: 1 })
	assert.equal(notRetryable.status, 400)
	assert.equal(calls, 1)

	let attempts = 0
	const exhausted = await fetchWithRetry(async () => { attempts++; return makeResponse(429) }, { delayMs: 1 })
	assert.equal(exhausted.status, 429)
	assert.equal(attempts, 2, 'one initial attempt + one retry')

	attempts = 0
	const custom = await fetchWithRetry(async () => { attempts++; return makeResponse(502) }, { delayMs: 1, retries: 2 })
	assert.equal(custom.status, 502)
	assert.equal(attempts, 3)
})

test('RateLimiter allows up to max per window, blocks the rest, and resets after window', () => {
	let now = 1_000
	const limiter = new RateLimiter({ max: 2, windowMs: 1_000, now: () => now })
	assert.equal(limiter.allow('A'), true)
	assert.equal(limiter.allow('A'), true)
	assert.equal(limiter.allow('A'), false, 'third command in window blocked')
	assert.equal(limiter.allow('B'), true, 'other senders unaffected')
	now += 1_000
	assert.equal(limiter.allow('A'), true, 'window reset')
	limiter.reset('A')
	assert.equal(limiter.allow('A'), true)
	limiter.reset()
	assert.equal(limiter.allow('B'), true)
})
