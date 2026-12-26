import assert from 'node:assert/strict'
import { createServer, type IncomingMessage } from 'node:http'
import test from 'node:test'
import { createTtsProvider, ttsConfigFromEnv, TtsManager } from '../src/tts/manager.js'
import { DeepgramTts } from '../src/tts/providers/deepgram.js'
import { TtsError } from '../src/tts/types.js'
import { pcmToWav } from '../src/stt/wav.js'

const logs: string[] = []
const silentLog = (m: string) => { logs.push(m) }
const samples = new Int16Array(960)
for (let i = 0; i < samples.length; i++) samples[i] = Math.round(Math.sin(i * 0.1) * 8000)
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

test('ttsConfigFromEnv supports deepgram with shared Deepgram key and defaults', () => {
	const cfg = ttsConfigFromEnv({ TTS_PROVIDER: 'deepgram', DEEPGRAM_API_KEY: 'dg-key', TTS_MODEL: '', TTS_BASE_URL: '' })!
	assert.equal(cfg.provider, 'deepgram')
	assert.equal(cfg.apiKey, 'dg-key')
	assert.equal(cfg.baseUrl, 'https://api.deepgram.com/v1')
	assert.equal(cfg.model, 'flux-dewi-id')
	assert.equal(createTtsProvider(cfg).name, 'deepgram')
})

test('Deepgram POST /v1/speak sends Token auth, linear16 WAV params and returns PCM', async () => {
	await withServer(async (req, body) => {
		const url = new URL(req.url!, 'http://127.0.0.1')
		assert.equal(url.pathname, '/v1/speak')
		assert.equal(url.searchParams.get('model'), 'aura-2-thalia-en')
		assert.equal(url.searchParams.get('encoding'), 'linear16')
		assert.equal(url.searchParams.get('container'), 'wav')
		assert.equal(url.searchParams.get('sample_rate'), '16000')
		assert.equal(req.headers.authorization, 'Token dg-secret')
		assert.equal(JSON.parse(body.toString('utf8')).text, 'Halo, saya AI')
		const wav = pcmToWav(pcm)
		const header = Buffer.from(`HTTP/1.1 200 OK\r\nContent-Type: audio/wav\r\nContent-Length: ${wav.length}\r\n\r\n`)
		req.socket.end(Buffer.concat([header, wav]))
	}, async baseUrl => {
		const cfg = ttsConfigFromEnv({ TTS_PROVIDER: 'deepgram', TTS_API_KEY: 'dg-secret', TTS_BASE_URL: baseUrl, TTS_MODEL: 'aura-2-thalia-en' })!
		const manager = new TtsManager(createTtsProvider(cfg), cfg.maxChars, silentLog)
		const out = await manager.synthesize('Halo, saya AI')
		assert.deepEqual(out, pcm)
		assert.match(logs.at(-1)!, /TTS deepgram: 1920 PCM bytes/)
	})
})

test('Flux Indonesian model uses /v2/speak and returns PCM', async () => {
	await withServer(async (req, body) => {
		const url = new URL(req.url!, 'http://127.0.0.1')
		assert.equal(url.pathname, '/v2/speak')
		assert.equal(url.searchParams.get('model'), 'flux-dewi-id')
		assert.equal(url.searchParams.get('encoding'), 'linear16')
		assert.equal(JSON.parse(body.toString('utf8')).text, 'Halo, saya AI')
		const wav = pcmToWav(pcm)
		const header = Buffer.from(`HTTP/1.1 200 OK\r\nContent-Type: audio/wav\r\nContent-Length: ${wav.length}\r\n\r\n`)
		req.socket.end(Buffer.concat([header, wav]))
	}, async baseUrl => {
		const provider = new DeepgramTts({ apiKey: 'dg-secret', baseUrl, model: 'flux-dewi-id', timeoutMs: 2000 })
		assert.deepEqual(await provider.synthesize('Halo, saya AI'), pcm)
	})
})

test('Deepgram TTS isolates HTTP error, timeout, empty text and abort', async () => {
	await withServer(async req => {
		req.socket.end('HTTP/1.1 401 Unauthorized\r\nContent-Length: 9\r\n\r\nbad-token')
	}, async baseUrl => {
		const provider = new DeepgramTts({ apiKey: 'dg-secret', baseUrl, timeoutMs: 2000 })
		await assert.rejects(provider.synthesize('halo'), (e: unknown) => e instanceof TtsError && e.code === 'http' && e.status === 401)
	})
	await withServer(async () => {}, async baseUrl => {
		const provider = new DeepgramTts({ apiKey: 'k', baseUrl, timeoutMs: 600 })
		await assert.rejects(provider.synthesize('halo'), (e: unknown) => e instanceof TtsError && e.code === 'timeout')
	})
	const provider = new DeepgramTts({ apiKey: 'k', baseUrl: 'http://127.0.0.1:1', timeoutMs: 2000 })
	await assert.rejects(provider.synthesize('  '), (e: unknown) => e instanceof TtsError && e.code === 'empty_text')
	const controller = new AbortController()
	controller.abort()
	await assert.rejects(provider.synthesize('halo', { signal: controller.signal }), (e: unknown) => e instanceof TtsError && e.code === 'aborted')
})

test('Deepgram TTS retries once on 503 before returning audio', async () => {
	let hits = 0
	await withServer(async (req) => {
		hits++
		if (hits === 1) {
			req.socket.end('HTTP/1.1 503 Service Unavailable\r\nContent-Length: 4\r\n\r\nbusy')
			return
		}
		const wav = pcmToWav(pcm)
		req.socket.end(Buffer.concat([
			Buffer.from(`HTTP/1.1 200 OK\r\nContent-Type: audio/wav\r\nContent-Length: ${wav.length}\r\n\r\n`),
			wav
		]))
	}, async baseUrl => {
		const cfg = ttsConfigFromEnv({ TTS_PROVIDER: 'deepgram', TTS_API_KEY: 'k', TTS_BASE_URL: baseUrl, TTS_MODEL: 'flux-dewi-id' })!
		const out = await new TtsManager(createTtsProvider(cfg), cfg.maxChars, silentLog).synthesize('halo')
		assert.deepEqual(out, pcm)
		assert.equal(hits, 2)
	})
})
