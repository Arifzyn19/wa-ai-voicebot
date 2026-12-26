import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import test from 'node:test'
import { CallStatus, FRAME_SAMPLES, type Call, type CallManager, type IncomingCall } from 'baileys-voip'
import { VoiceCallService } from '../src/calls/manager.js'
import { SttManager } from '../src/stt/manager.js'
import type { LlmManager } from '../src/ai/llm.js'

function createFakeCall() {
	const call = new EventEmitter() as EventEmitter & Record<string, unknown>
	const receiver = new PassThrough()
	const state = { status: CallStatus.Ringing as CallStatus, hangupCalls: 0 }
	Object.assign(call, {
		id: 'call-1',
		peer: '14155550123@s.whatsapp.net',
		get status() { return state.status },
		get state() { return { status: state.status } },
		stats: () => ({ rtpReceived: 0 }),
		receiver: { subscribe: () => receiver },
		subscribe: () => ({ unsubscribe: () => {} }),
		hangup: async () => {
			state.hangupCalls++
			state.status = CallStatus.Ended
			call.emit('stateChange', { status: CallStatus.Active }, { status: CallStatus.Ended })
			call.emit(CallStatus.Ended, { status: CallStatus.Active }, { status: CallStatus.Ended, endReason: { by: 'local' } })
		}
	})
	const activate = () => {
		state.status = CallStatus.Active
		call.emit('stateChange', { status: CallStatus.Ringing }, { status: CallStatus.Active })
		call.emit(CallStatus.Active, { status: CallStatus.Ringing }, { status: CallStatus.Active })
	}
	return { call: call as unknown as Call, receiver, state, activate, raw: call }
}

function fakeManager() {
	const events = new EventEmitter()
	let created: ReturnType<typeof createFakeCall> | undefined
	const manager = Object.assign(events, {
		place: async () => {
			created = createFakeCall()
			setTimeout(created.activate, 5)
			return created.call
		}
	}) as unknown as CallManager
	return { manager, events, last: () => created }
}

function offerFor(pn: string, opts: { isGroup?: boolean; isVideo?: boolean } = {}) {
	let accepted = false
	let rejected = false
	let created: ReturnType<typeof createFakeCall> | undefined
	const offer = Object.assign(new EventEmitter(), {
		callerPn: pn,
		isGroup: opts.isGroup ?? false,
		isVideo: opts.isVideo ?? false,
		accept: async () => {
			accepted = true
			created = createFakeCall()
			setTimeout(created.activate, 5)
			return created.call
		},
		reject: async () => { rejected = true }
	})
	return { offer: offer as unknown as IncomingCall, wasAccepted: () => accepted, wasRejected: () => rejected, last: () => created }
}

const opts = { allowed: new Set(['14155550123']), timeoutMs: 60_000, activeTimeoutMs: 500, log: () => {} }
const tick = (ms: number) => new Promise(r => setTimeout(r, ms))

test('incoming from non-allowlisted caller, group, or video is rejected', async () => {
	const { manager, events } = fakeManager()
	new VoiceCallService(manager, opts)
	for (const [pn, extra] of [
		['99999999999', {}],
		['14155550123', { isGroup: true }],
		['14155550123', { isVideo: true }]
	] as const) {
		const offer = offerFor(pn, extra)
		events.emit('incoming', offer.offer)
		await tick(10)
		assert.equal(offer.wasAccepted(), false)
		assert.equal(offer.wasRejected(), true)
	}
})

test('outgoing: non-allowlisted throws, busy rejects second incoming, timeout hangs up and releases slot', async () => {
	const { manager, events } = fakeManager()
	const service = new VoiceCallService(manager, { ...opts, timeoutMs: 120 })
	await assert.rejects(service.place('99999999999'), /not in ALLOWED_TEST_NUMBERS/)
	await service.place('14155550123')
	assert.equal(service.busy, true)
	const second = offerFor('14155550123')
	events.emit('incoming', second.offer)
	await tick(10)
	assert.equal(second.wasRejected(), true, 'second call while busy is rejected')
	await tick(200)
	assert.equal(service.active, undefined)
	assert.equal(service.busy, false)
})

test('incoming call is accepted, counts received PCM in memory, and hangup clears session', async () => {
	const { manager, events } = fakeManager()
	const service = new VoiceCallService(manager, opts)
	const offer = offerFor('14155550123')
	events.emit('incoming', offer.offer)
	await tick(30)
	assert.equal(offer.wasAccepted(), true)
	assert.equal(offer.wasRejected(), false)
	assert.ok(service.active)
	const active = offer.last()!
	active.receiver.emit('data', Buffer.alloc(320))
	assert.equal(service.active!.receivedBytes, 320)
	await service.hangup()
	assert.equal(active.state.hangupCalls, 1)
	await tick(10)
	assert.equal(service.active, undefined)
})

test('STT → LLM turn completes with custom log callback (no unbound this.log)', async () => {
	const { manager } = fakeManager()
	const logs: string[] = []
	const stt = new SttManager({
		provider: { name: 'fake-stt', supportsStreaming: false, transcribe: async () => 'halo' },
		log: () => {}
	})
	const llm = { provider: { name: 'fake-llm' }, complete: async () => 'Halo, saya AI' } as unknown as LlmManager
	const service = new VoiceCallService(manager, {
		...opts, stt, llm, log: m => { logs.push(m) }
	})
	await service.place('14155550123')
	await tick(30)
	const active = service.active!
	const receiver = (active.call as unknown as { receiver: { subscribe: () => PassThrough } }).receiver.subscribe()
	const voiced = Buffer.alloc(FRAME_SAMPLES * 2)
	for (let i = 0; i < FRAME_SAMPLES; i++) voiced.writeInt16LE(Math.round(Math.sin(i * 0.1) * 0.2 * 32767), i * 2)
	receiver.write(Buffer.concat(Array.from({ length: 5 }, () => voiced)))
	receiver.write(Buffer.concat(Array.from({ length: 10 }, () => Buffer.alloc(FRAME_SAMPLES * 2))))
	await tick(50)
	assert.ok(logs.some(m => m.startsWith('STT transcript ready')))
	assert.ok(logs.some(m => m.startsWith('conversation turn: reply 13 chars')), logs.join('\n'))
	assert.ok(!logs.some(m => m.startsWith('AI pipeline failed')))
	await service.hangup()
})

test('memory seeds prior turns and records the completed turn', async () => {
	const { manager } = fakeManager()
	const { MemoryManager } = await import('../src/memory/manager.js')
	const { SqliteMemoryRepository } = await import('../src/storage/sqlite-repository.js')
	const memory = new MemoryManager(new SqliteMemoryRepository(':memory:'), { enabled: true, dbPath: ':memory:', retentionDays: 30, maxTurns: 5, contextBudgetChars: 1000 })
	memory.recordTurn('14155550123', 'nama saya Arif', 'Halo Arif')
	const prompts: string[] = []
	const stt = new SttManager({ provider: { name: 'fake-stt', supportsStreaming: false, transcribe: async () => 'siapa nama saya' }, log: () => {} })
	const llm = {
		provider: { name: 'fake-llm' },
		complete: async (messages: Array<{ role: string; content: string }>) => {
			prompts.push(messages.map(m => `${m.role}:${m.content}`).join('|'))
			return 'Nama Anda Arif'
		}
	} as unknown as LlmManager
	const service = new VoiceCallService(manager, { ...opts, stt, llm, memory, log: () => {} })
	try {
		await service.place('14155550123')
		await tick(30)
		const receiver = (service.active!.call as unknown as { receiver: { subscribe: () => PassThrough } }).receiver.subscribe()
		const voiced = Buffer.alloc(FRAME_SAMPLES * 2)
		for (let i = 0; i < FRAME_SAMPLES; i++) voiced.writeInt16LE(Math.round(Math.sin(i * 0.1) * 0.2 * 32767), i * 2)
		receiver.write(Buffer.concat(Array.from({ length: 5 }, () => voiced)))
		receiver.write(Buffer.concat(Array.from({ length: 10 }, () => Buffer.alloc(FRAME_SAMPLES * 2))))
		await tick(80)
		assert.ok(prompts.at(-1)!.includes('user:nama saya Arif'), 'prior turn seeded into context')
		const stored = memory.seedContext('14155550123')
		assert.ok(stored.some(m => m.content === 'siapa nama saya'))
		assert.ok(stored.some(m => m.content === 'Nama Anda Arif'))
		await service.hangup()
	} finally {
		memory.close()
	}
})

test('per-user personality/voice/model overrides are applied on the call', async () => {
	const { manager } = fakeManager()
	const { MemoryManager } = await import('../src/memory/manager.js')
	const { SqliteMemoryRepository } = await import('../src/storage/sqlite-repository.js')
	const { VoiceManager } = await import('../src/voices/manager.js')
	const { PersonalityManager } = await import('../src/personality/manager.js')
	const { UserSettingsService } = await import('../src/user-settings.js')
	const memory = new MemoryManager(new SqliteMemoryRepository(':memory:'), { enabled: true, dbPath: ':memory:', retentionDays: 30, maxTurns: 5, contextBudgetChars: 1000 })
	const voices = new VoiceManager()
	const personalities = new PersonalityManager(voices)
	const settings = new UserSettingsService(memory)
	settings.set('14155550123', 'personality', 'casual')
	settings.set('14155550123', 'voice', 'flux-fitri-id')
	settings.set('14155550123', 'model', 'gemini-3.1-flash-lite')
	const seen: Array<{ system: string; model?: string; temperature?: number }> = []
	const stt = new SttManager({ provider: { name: 'fake-stt', supportsStreaming: false, transcribe: async () => 'halo' }, log: () => {} })
	const llm = {
		provider: { name: 'fake-llm' },
		complete: async (messages: Array<{ role: string; content: string }>, options: { model?: string; temperature?: number }) => {
			seen.push({ system: messages[0]!.content, model: options.model, temperature: options.temperature })
			return 'Hai juga'
		}
	} as unknown as LlmManager
	const service = new VoiceCallService(manager, {
		...opts, stt, llm, memory, personalities, voices, ttsProvider: 'deepgram', userSettings: settings, log: () => {}
	})
	try {
		await service.place('14155550123')
		await tick(30)
		const receiver = (service.active!.call as unknown as { receiver: { subscribe: () => PassThrough } }).receiver.subscribe()
		const voiced = Buffer.alloc(FRAME_SAMPLES * 2)
		for (let i = 0; i < FRAME_SAMPLES; i++) voiced.writeInt16LE(Math.round(Math.sin(i * 0.1) * 0.2 * 32767), i * 2)
		receiver.write(Buffer.concat(Array.from({ length: 5 }, () => voiced)))
		receiver.write(Buffer.concat(Array.from({ length: 10 }, () => Buffer.alloc(FRAME_SAMPLES * 2))))
		await tick(80)
		const turn = seen.at(-1)!
		assert.equal(turn.model, 'gemini-3.1-flash-lite')
		assert.equal(turn.temperature, 0.9, 'casual personality temperature')
		assert.match(turn.system, /santai dan hangat/, 'casual system prompt')
		await service.hangup()
	} finally {
		memory.close()
	}
})
