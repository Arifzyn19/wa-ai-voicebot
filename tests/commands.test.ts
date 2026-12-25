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

test('Phase 10 commands: personality, voice, model, memory, history, forget', () => {
	const env10: CommandEnv = {
		...env,
		personalities: { active: 'friendly', list: ['friendly', 'casual'] },
		voices: { active: 'flux-dewi-id', list: ['flux-dewi-id', 'flux-fitri-id'] },
		memoryEnabled: true,
		history: ['You: halo', 'AI: hai'],
		memorySummary: 'name: Arif\n(note) suka kopi'
	}
	assert.match(handleCommand('/personality', '14155550123', env10).reply, /Personality: friendly[\s\S]*casual/)
	assert.deepEqual(handleCommand('/personality casual', '14155550123', env10).action, { kind: 'personality', id: 'casual' })
	assert.match(handleCommand('/personality bogus', '14155550123', env10).reply, /Unknown personality/)
	assert.match(handleCommand('/voice', '14155550123', env10).reply, /Voice: flux-dewi-id/)
	assert.deepEqual(handleCommand('/voice flux-fitri-id', '14155550123', env10).action, { kind: 'voice', voice: 'flux-fitri-id' })
	assert.match(handleCommand('/voice fake', '14155550123', env10).reply, /not available/)
	assert.deepEqual(handleCommand('/model gemini-3.1-flash-lite', '14155550123', env10).action, { kind: 'model', model: 'gemini-3.1-flash-lite' })
	assert.deepEqual(handleCommand('/model default', '14155550123', env10).action, { kind: 'model', model: '' })
	assert.match(handleCommand('/model bad!', '14155550123', env10).reply, /Invalid model/)
	assert.match(handleCommand('/memory', '14155550123', env10).reply, /suka kopi/)
	assert.deepEqual(handleCommand('/memory saya suka teh', '14155550123', env10).action, { kind: 'remember', text: 'saya suka teh' })
	assert.match(handleCommand('/history', '14155550123', env10).reply, /You: halo[\s\S]*AI: hai/)
	assert.deepEqual(handleCommand('/forget', '14155550123', env10).action, { kind: 'forget' })
	// memory disabled: mutating commands refuse, listing still works
	const noMem = { ...env10, memoryEnabled: false }
	assert.match(handleCommand('/personality casual', '14155550123', noMem).reply, /need memory/)
	assert.match(handleCommand('/memory hi', '14155550123', noMem).reply, /disabled/)
	assert.match(handleCommand('/history', '14155550123', noMem).reply, /disabled/)
	assert.match(handleCommand('/forget', '14155550123', noMem).reply, /disabled/)
	// unauthorized sender still blocked from every new command
	assert.match(handleCommand('/forget', '442071838750', env10).reply, /restricted/)
})
