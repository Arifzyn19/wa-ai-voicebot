import assert from 'node:assert/strict'
import test from 'node:test'
import { handleCommand, isAuthorized, type CommandEnv } from '../src/commands.js'
import { digitsFromJid } from '../src/config.js'

const env: CommandEnv = {
	allowed: new Set(['14155550123', '442071838750']),
	admins: new Set(['14155550123']),
	selfNumber: '15550000000',
	callTimeoutMs: 45_000,
	connected: true
}

test('digitsFromJid extracts user digits, rejects groups and short ids', () => {
	assert.equal(digitsFromJid('14155550123@s.whatsapp.net'), '14155550123')
	assert.equal(digitsFromJid('14155550123:12@s.whatsapp.net'), '14155550123')
	assert.equal(digitsFromJid('120363000000000000@g.us'), undefined)
	assert.equal(digitsFromJid(undefined), undefined)
})

test('authorization is owner + admins only, never plain allowlist members', () => {
	assert.equal(isAuthorized('15550000000', env), true)
	assert.equal(isAuthorized('14155550123', env), true)
	assert.equal(isAuthorized('442071838750', env), false)
	assert.equal(isAuthorized('', env), false)
})

test('help/status work for authorized sender', () => {
	assert.match(handleCommand('/help', '14155550123', env).reply, /\/call <number>/)
	assert.match(handleCommand('/status', '14155550123', env).reply, /connected/)
	assert.match(handleCommand('/status', '14155550123', { ...env, activeCall: { id: 'c1' } }).reply, /Call: active \(c1\)/)
})

test('/call validates: usage, format, allowlist, busy', () => {
	assert.match(handleCommand('/call', '14155550123', env).reply, /Usage/)
	assert.match(handleCommand('/call 123', '14155550123', env).reply, /8–15/)
	assert.match(handleCommand('/call 99999999999', '14155550123', env).reply, /not in ALLOWED_TEST_NUMBERS/)
	assert.match(handleCommand('/call 442071838750', '14155550123', { ...env, activeCall: { id: 'c1' } }).reply, /already active/)
	const ok = handleCommand('/call +442071838750', '14155550123', env)
	assert.deepEqual(ok.action, { kind: 'call', to: '442071838750' })
})

test('/hangup and errors', () => {
	assert.match(handleCommand('/hangup', '14155550123', env).reply, /No active call/)
	assert.deepEqual(handleCommand('/hangup', '14155550123', { ...env, activeCall: { id: 'c1' } }).action, { kind: 'hangup' })
	assert.match(handleCommand('/nope', '14155550123', env).reply, /Unknown command/)
	assert.match(handleCommand('/help', '442071838750', env).reply, /restricted/)
	assert.match(handleCommand('hello', '14155550123', env).reply, /Unsupported/)
})
