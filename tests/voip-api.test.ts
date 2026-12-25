import assert from 'node:assert/strict'
import test from 'node:test'
import {
	AudioPlayerStatus,
	CallStatus,
	FRAME_SAMPLES,
	createAudioPlayer,
	createAudioResource,
	entersState,
	StreamType
} from 'baileys-voip'
import { Readable } from 'node:stream'
import { FrameSplitter } from '../src/audio/frames.js'

const FRAME_BYTES = FRAME_SAMPLES * 2

test('CallStatus covers every lifecycle state used by the call manager', () => {
	assert.deepEqual(
		['offering', 'ringing', 'waiting', 'connecting', 'active', 'ended'].every(s => Object.values(CallStatus).includes(s as CallStatus)),
		true
	)
})

test('FrameSplitter yields exact 60 ms frames and zero-pads the tail', () => {
	const splitter = new FrameSplitter()
	const pcm = Buffer.alloc(FRAME_BYTES * 2 + 2000, 1)
	assert.equal(splitter.push(pcm.subarray(0, 100)).length, 0)
	assert.equal(splitter.push(pcm.subarray(100)).length, 3)
	const tail = splitter.flush()
	assert.equal(tail?.length, 960)
	assert.equal(tail?.at(39), 0x0101)
	assert.equal(tail?.at(-1), 0)
	assert.equal(splitter.flush(), undefined)
})

test('player reaches Playing for a raw resource and Idle with noSubscriber stop', async () => {
	const player = createAudioPlayer({ behaviors: { noSubscriber: 'play' } })
	const pcm = Buffer.alloc(FRAME_BYTES * 5, 0)
	player.play(createAudioResource(Readable.from([pcm]), { inputType: StreamType.Raw }))
	assert.equal(player.state.status, AudioPlayerStatus.Buffering)
	await entersState(player, AudioPlayerStatus.Playing, 1000)
	player.stop()
	assert.equal(player.state.status, AudioPlayerStatus.Idle)
})
