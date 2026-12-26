import assert from 'node:assert/strict'
import test from 'node:test'
import { startHealthServer } from '../src/health.js'
import { validateStartupEnv } from '../src/startup.js'

const base = { ALLOWED_TEST_NUMBERS: '14155550123', PAIRING_MODE: 'qr' }

test('validateStartupEnv validates allowlist, pairing, timeout, rate limit, health port and --call', () => {
	const env = validateStartupEnv(base, ['node', 'src/index.ts'])
	assert.deepEqual([...env.allowed], ['14155550123'])
	assert.equal(env.pairingMode, 'qr')
	assert.equal(env.callTimeoutMs, 45_000)
	assert.equal(env.commandRatePerMinute, 20)
	assert.equal(env.healthPort, undefined)
	assert.equal(env.healthHost, '127.0.0.1')

	assert.throws(() => validateStartupEnv({ PAIRING_MODE: 'qr' }, []), /ALLOWED_TEST_NUMBERS/)
	assert.throws(() => validateStartupEnv({ ...base, PAIRING_MODE: 'sms' }, []), /PAIRING_MODE/)
	assert.throws(() => validateStartupEnv({ ...base, PAIRING_MODE: 'code' }, []), /PAIRING_PHONE_NUMBER/)
	assert.throws(() => validateStartupEnv({ ...base, CALL_TIMEOUT_MS: '10' }, []), /CALL_TIMEOUT_MS/)
	assert.throws(() => validateStartupEnv({ ...base, COMMAND_RATE_LIMIT_PER_MINUTE: '0' }, []), /COMMAND_RATE_LIMIT_PER_MINUTE/)
	assert.throws(() => validateStartupEnv({ ...base, HEALTH_PORT: '70000' }, []), /HEALTH_PORT/)
	assert.throws(() => validateStartupEnv(base, ['node', 'x', '--call', '99999999999']), /not allowlisted/)

	const full = validateStartupEnv({ ...base, HEALTH_PORT: '8080', HEALTH_HOST: '0.0.0.0' }, ['node', 'x', '--call', '14155550123'])
	assert.equal(full.healthPort, 8080)
	assert.equal(full.healthHost, '0.0.0.0')
	assert.equal(full.outgoingNumber, '14155550123')
})

test('health server returns 200/503 snapshots, 404 for other paths and closes', async () => {
	let connected = true
	let shuttingDown = false
	const health = await startHealthServer({
		port: 0,
		snapshot: () => ({ connected, activeCall: false, uptimeSec: 5, providers: { stt: 'deepgram' }, memory: true, shuttingDown })
	})
	const address = health.server.address()
	assert.ok(address && typeof address === 'object')
	const url = `http://127.0.0.1:${address.port}`
	try {
		const ok = await fetch(`${url}/health`)
		assert.equal(ok.status, 200)
		assert.deepEqual(await ok.json(), { connected: true, activeCall: false, uptimeSec: 5, providers: { stt: 'deepgram' }, memory: true, shuttingDown: false })
		connected = false
		assert.equal((await fetch(`${url}/status`)).status, 503, 'disconnected → 503')
		connected = true
		shuttingDown = true
		assert.equal((await fetch(`${url}/health`)).status, 503, 'shutting down → 503')
		assert.equal((await fetch(`${url}/nope`)).status, 404)
		assert.equal((await fetch(`${url}/health`, { method: 'POST' })).status, 404)
	} finally {
		await health.close()
	}
})
