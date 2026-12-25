import assert from 'node:assert/strict'
import test from 'node:test'
import { FRAME_MS, FRAME_SAMPLES, SAMPLE_RATE } from 'baileys-voip'
import { LiveTone } from '../src/audio/tone.js'

test('live tone never ends and emits full 16 kHz PCM frames', () => {
	const first = new LiveTone()
	assert.equal(SAMPLE_RATE, 16_000)
	assert.equal(FRAME_SAMPLES, 960)
	assert.equal(FRAME_MS, 60)
	for (let i = 0; i < 200; i++) assert.notEqual(first.read()!.length, 0)
	assert.equal(first.ended, false)
	assert.equal(first.readable, true)
	assert.equal(first.playbackDuration, 200 * FRAME_MS)
	assert.ok(first.read()!.some(sample => sample !== 0))
})
