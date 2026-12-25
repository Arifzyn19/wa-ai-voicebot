import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import test from 'node:test'
import { CallStatus, type Call, type CallManager, type IncomingCall } from 'baileys-voip'
import { VoiceCallService } from '../src/calls/manager.js'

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
