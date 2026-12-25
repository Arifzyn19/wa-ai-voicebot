import assert from 'node:assert/strict'
import { createServer, type IncomingMessage } from 'node:http'
import test from 'node:test'
import { FRAME_SAMPLES, FRAME_MS } from 'baileys-voip'
import { wavToPcm } from '../src/tts/audio.js'
import { createTtsProvider, ttsConfigFromEnv, TtsManager } from '../src/tts/manager.js'
import { OpenAICompatibleTts } from '../src/tts/providers/openai-compatible.js'
import { QueuedPcmResource } from '../src/tts/queue.js'
import { TtsError } from '../src/tts/types.js'
import { pcmToWav } from '../src/stt/wav.js'

const logs: string[] = []
const silentLog = (m: string) => { logs.push(m) }
const samples = new Int16Array(FRAME_SAMPLES * 2)
for (let i = 0; i < samples.length; i++) samples[i] = (i % 100) * 100
const pcm = Buffer.from(samples.buffer)

async function withServer(
	handler: (req: IncomingMessage, body: Buffer) => void | Promise<void>,
	run: (baseUrl: string) => Promise<void>
) {
	const server = createServer((req, res) => {
		const chunks: Buffer[] = []
		req.on('data', c => chunks.push(c))
		req.on('end', () => void Promise.resolve(handler(req, Buffer.concat(chunks))).catch(() => { res.statusCode = 500; res.end() }))
	})
	await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
	const addr = server.address()
	if (!addr || typeof addr === 'string') throw new Error('no address')
	try {
		await run(`http://127.0.0.1:${addr.port}/v1`)
	} finally {
		await new Promise<void>(r => server.close(() => r()))
	}
}

function wavResponse(wav: Buffer): string {
	return `HTTP/1.1 200 OK\r\nContent-Type: audio/wav\r\nContent-Length: ${wav.length}\r\n\r\n`
}

test('wavToPcm round-trips 16 kHz mono PCM and rejects invalid audio', () => {
	assert.deepEqual(wavToPcm(pcmToWav(pcm)), pcm)
	assert.throws(() => wavToPcm(Buffer.alloc(100)), (e: unknown) => e instanceof TtsError && e.code === 'audio_format')
	const wav8k = pcmToWav(pcm.subarray(0, FRAME_SAMPLES), 8000)
	assert.equal(wavToPcm(wav8k, 16_000).length, FRAME_SAMPLES * 2)
	// Streaming WAV with placeholder data size 0x7fff0000 (Deepgram /v1/speak)
	const streamingWav = pcmToWav(pcm)
	streamingWav.writeUInt32LE(0x7fff0024, 4)
	streamingWav.writeUInt32LE(0x7fff0000, 40)
	assert.deepEqual(wavToPcm(streamingWav), pcm)
})

test('ttsConfigFromEnv validates provider, speed, timeout and maxChars', () => {
	assert.equal(ttsConfigFromEnv({}), undefined)
	assert.throws(() => ttsConfigFromEnv({ TTS_PROVIDER: 'fake' }), (e: unknown) => e instanceof TtsError && e.code === 'config')
	assert.throws(() => ttsConfigFromEnv({ TTS_PROVIDER: 'openai-compatible', TTS_SPEED: '9' }), (e: unknown) => e instanceof TtsError && e.code === 'config')
	const cfg = ttsConfigFromEnv({ TTS_PROVIDER: 'openai-compatible', TTS_API_KEY: 'k', TTS_VOICE: 'nova', TTS_SPEED: '1.2' })
	assert.equal(cfg?.model, 'gpt-4o-mini-tts')
	assert.equal(cfg?.voice, 'nova')
	assert.equal(cfg?.speed, 1.2)
	assert.ok(createTtsProvider(cfg!))
})

test('blank TTS env values fall back to defaults', () => {
	const cfg = ttsConfigFromEnv({ TTS_PROVIDER: 'openai-compatible', TTS_API_KEY: 'k', TTS_BASE_URL: '', TTS_MODEL: '', TTS_VOICE: '', TTS_TIMEOUT_MS: '', TTS_MAX_CHARS: '' })!
	assert.equal(cfg.baseUrl, 'https://api.openai.com/v1')
	assert.equal(cfg.model, 'gpt-4o-mini-tts')
	assert.equal(cfg.voice, 'alloy')
	assert.equal(cfg.timeoutMs, 15_000)
	assert.equal(cfg.maxChars, 1_000)
})

test('OpenAI-compatible /audio/speech sends JSON + auth and returns raw PCM', async () => {
	await withServer(async (req, body) => {
		assert.equal(req.url, '/v1/audio/speech')
		assert.equal(req.headers.authorization, 'Bearer test-key')
		const payload = JSON.parse(body.toString('utf8')) as Record<string, unknown>
		assert.equal(payload.input, 'Halo, saya AI')
		assert.equal(payload.response_format, 'wav')
		assert.equal(payload.voice, 'nova')
		assert.equal(payload.speed, 1.2)
		req.socket.write(wavResponse(pcmToWav(pcm)))
		req.socket.end(pcmToWav(pcm))
	}, async baseUrl => {
		const cfg = ttsConfigFromEnv({ TTS_PROVIDER: 'openai-compatible', TTS_API_KEY: 'test-key', TTS_BASE_URL: baseUrl, TTS_VOICE: 'nova', TTS_SPEED: '1.2' })!
		const manager = new TtsManager(createTtsProvider(cfg), cfg.maxChars, silentLog)
		const out = await manager.synthesize('Halo, saya AI')
		assert.deepEqual(out, pcm)
		assert.match(logs.at(-1)!, /PCM bytes/)
	})
})

test('HTTP error, timeout, empty/too-long text and abort are isolated as TtsError codes', async () => {
	await withServer(async req => {
		req.socket.end('HTTP/1.1 401 Unauthorized\r\nContent-Length: 9\r\n\r\nbad-token')
	}, async baseUrl => {
		const cfg = ttsConfigFromEnv({ TTS_PROVIDER: 'openai-compatible', TTS_API_KEY: 'secret', TTS_BASE_URL: baseUrl })!
		const manager = new TtsManager(createTtsProvider(cfg), cfg.maxChars, silentLog)
		await assert.rejects(manager.synthesize('halo'), (e: unknown) => e instanceof TtsError && e.code === 'http' && e.status === 401)
	})
	await withServer(async () => {}, async baseUrl => {
		const cfg = ttsConfigFromEnv({ TTS_PROVIDER: 'openai-compatible', TTS_API_KEY: 'k', TTS_BASE_URL: baseUrl, TTS_TIMEOUT_MS: '600' })!
		await assert.rejects(createTtsProvider(cfg).synthesize('halo'), (e: unknown) => e instanceof TtsError && e.code === 'timeout')
	})
	const cfg = ttsConfigFromEnv({ TTS_PROVIDER: 'openai-compatible', TTS_API_KEY: 'k', TTS_BASE_URL: 'http://127.0.0.1:1', TTS_MAX_CHARS: '60' })!
	const manager = new TtsManager(createTtsProvider(cfg), cfg.maxChars, silentLog)
	await assert.rejects(manager.synthesize('   '), (e: unknown) => e instanceof TtsError && e.code === 'empty_text')
	await assert.rejects(manager.synthesize('a'.repeat(61)), (e: unknown) => e instanceof TtsError && e.code === 'text_too_long')
	const controller = new AbortController()
	controller.abort()
	await assert.rejects(manager.synthesize('halo', { signal: controller.signal }), (e: unknown) => e instanceof TtsError && e.code === 'aborted')
})

test('QueuedPcmResource plays queued frames then endless silence, and clear drops stale audio', () => {
	const resource = new QueuedPcmResource()
	assert.equal(resource.ended, false)
	assert.equal(resource.readable, true)
	assert.equal(resource.read().some(v => v !== 0), false, 'silence when queue empty')
	resource.enqueue(pcm)
	assert.equal(resource.pendingFrames, 2)
	const first = resource.read()!
	assert.equal(first.length, FRAME_SAMPLES)
	assert.equal(first.some(v => v !== 0), true)
	assert.equal(resource.playbackDuration, FRAME_MS)
	resource.enqueue(pcmToWav(pcm).subarray(44)) // odd tail remains buffered until flush
	resource.clear()
	assert.equal(resource.pendingFrames, 0)
	assert.equal(resource.read().some(v => v !== 0), false)
})
