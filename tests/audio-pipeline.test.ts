import assert from 'node:assert/strict'
import test from 'node:test'
import { FRAME_SAMPLES } from 'baileys-voip'
import { frameToBuffer } from '../src/audio/frames.js'
import { AudioPipeline, type Utterance } from '../src/audio/pipeline.js'
import { Vad, frameRms } from '../src/audio/vad.js'

const FRAME_MS = 60

function frame(voiced: boolean, amplitude = 0.2): Int16Array {
	const f = new Int16Array(FRAME_SAMPLES)
	if (voiced) for (let i = 0; i < f.length; i++) f[i] = Math.round(Math.sin(i * 0.1) * amplitude * 32767)
	return f
}
const pcm = (n: number, voiced: boolean) => Buffer.concat(Array.from({ length: n }, () => frameToBuffer(frame(voiced))))

test('frameRms distinguishes silence from voiced frames', () => {
	assert.equal(frameRms(frame(false)), 0)
	assert.ok(frameRms(frame(true)) > 0.02)
})

test('Vad emits speechStart after start frames and closes utterance after silence', () => {
	const vad = new Vad({ speechStartFrames: 2, silenceFrames: 4 })
	const events = []
	for (let i = 0; i < 3; i++) events.push(...vad.push(frame(true), 1000 + i * FRAME_MS))
	assert.deepEqual(events.map(e => e.type), ['speechStart'])
	assert.equal(vad.isSpeaking, true)
	for (let i = 0; i < 4; i++) events.push(...vad.push(frame(false), 2000 + i * FRAME_MS))
	const utterance = events.find(e => e.type === 'utterance')
	assert.ok(utterance && utterance.type === 'utterance')
	assert.ok(utterance.pcm.length >= FRAME_SAMPLES * 2 * 3)
	assert.equal(utterance.startedAt, 1000)
	assert.equal(utterance.endedAt, 1940)
	assert.equal(utterance.durationMs, 360)
	assert.equal(utterance.pcm.length, 6 * 1920)
	assert.equal(vad.isSpeaking, false)
})

test('Vad caps utterance size by dropping oldest audio', () => {
	const maxBytes = FRAME_SAMPLES * 2 * 6
	const vad = new Vad({ speechStartFrames: 1, silenceFrames: 1, maxUtteranceBytes: maxBytes })
	const events = []
	for (let i = 0; i < 10; i++) events.push(...vad.push(frame(true), i * FRAME_MS))
	const utterance = events.find(e => e.type === 'utterance')
	assert.ok(utterance && utterance.type === 'utterance')
	assert.ok(utterance.pcm.length <= maxBytes)
	assert.ok(utterance.pcm.length >= maxBytes - FRAME_SAMPLES * 2)
})

test('pipeline ignores empty/tiny/corrupt chunks and flushes without throwing', () => {
	const seen: Utterance[] = []
	const pipeline = new AudioPipeline({ onUtterance: u => seen.push(u as Utterance) })
	assert.doesNotThrow(() => {
		pipeline.push(Buffer.alloc(0))
		pipeline.push(Buffer.from([1]))
		pipeline.push(Buffer.from([9, 9, 9]))
		pipeline.push(Buffer.alloc(FRAME_SAMPLES * 2, 0xff))
		pipeline.flush()
		pipeline.reset()
	})
	assert.equal(pipeline.stats().bytesReceived, 1 + 3 + FRAME_SAMPLES * 2)
	assert.ok(pipeline.stats().frames >= 1)
	assert.equal(seen.length, 0)
})

test('pipeline detects barge-in once per utterance with latency and calls interrupt', () => {
	let interrupts = 0
	let latencies: number[] = []
	const utterances: Omit<Utterance, 'type'>[] = []
	const pipeline = new AudioPipeline(
		{
			isBotSpeaking: () => true,
			interruptPlayback: () => { interrupts++ },
			onBargeIn: ms => latencies.push(ms),
			onUtterance: u => { utterances.push(u) }
		},
		{ speechStartFrames: 2, silenceFrames: 2 }
	)
	pipeline.push(pcm(3, true), 10_000)
	assert.equal(interrupts, 1, 'single speechStart → single interrupt')
	assert.deepEqual(latencies, [(2 - 1) * FRAME_MS])
	pipeline.push(pcm(2, false), 10_180)
	assert.equal(utterances.length, 1)
	assert.equal(utterances[0]!.endedAt > utterances[0]!.startedAt, true)
	assert.equal(interrupts, 1, 'no second interrupt for the same utterance')
	const stats = pipeline.stats()
	assert.equal(stats.bargeIns, 1)
	assert.equal(stats.utterances, 1)
})

test('pipeline does not barge-in when bot is silent and emits utterance latency', () => {
	let interrupts = 0
	const utterances: Omit<Utterance, 'type'>[] = []
	const pipeline = new AudioPipeline(
		{ isBotSpeaking: () => false, interruptPlayback: () => { interrupts++ }, onUtterance: u => { utterances.push(u) } },
		{ speechStartFrames: 1, silenceFrames: 1 }
	)
	pipeline.push(pcm(5, true), 500)
	pipeline.push(pcm(1, false), 800)
	assert.equal(interrupts, 0)
	assert.equal(utterances.length, 1)
	assert.equal(pipeline.stats().bargeIns, 0)
})
