import assert from 'node:assert/strict'
import { createServer, type IncomingMessage } from 'node:http'
import test from 'node:test'
import { createSttProvider, sttConfigFromEnv, SttManager } from '../src/stt/manager.js'
import { DeepgramStt } from '../src/stt/providers/deepgram.js'
import { SttError } from '../src/stt/types.js'

const logs: string[] = []
const silentLog = (m: string) => { logs.push(m) }
const pcm = Buffer.alloc(960 * 2 * 3, 0)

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

test('sttConfigFromEnv supports deepgram defaults and DEEPGRAM_API_KEY fallback', () => {
	const cfg = sttConfigFromEnv({ STT_PROVIDER: 'deepgram', DEEPGRAM_API_KEY: 'dg-key', STT_LANGUAGE: 'id-ID' })
	assert.ok(cfg)
	assert.equal(cfg?.provider, 'deepgram')
	assert.equal(cfg?.apiKey, 'dg-key')
	assert.equal(cfg?.baseUrl, 'https://api.deepgram.com/v1')
	assert.equal(cfg?.model, 'nova-3')
	assert.equal(cfg?.language, 'id-ID')
	assert.equal(cfg?.streaming, false)
	const provider = createSttProvider(cfg!)
	assert.equal(provider.name, 'deepgram')
	assert.equal(provider.supportsStreaming, false)
	// OpenAI-compatible defaults remain unchanged.
	const openai = sttConfigFromEnv({ STT_PROVIDER: 'openai-compatible', STT_API_KEY: 'k' })!
	assert.equal(openai.baseUrl, 'https://api.openai.com/v1')
	assert.equal(openai.model, 'gpt-4o-mini-transcribe')
})

test('blank STT env values fall back to provider defaults', () => {
	const cfg = sttConfigFromEnv({ STT_PROVIDER: 'deepgram', DEEPGRAM_API_KEY: 'dg-key', STT_BASE_URL: '', STT_MODEL: '', STT_TIMEOUT_MS: '' })!
	assert.equal(cfg.baseUrl, 'https://api.deepgram.com/v1')
	assert.equal(cfg.model, 'nova-3')
	assert.equal(cfg.timeoutMs, 15_000)
	const provider = createSttProvider(cfg) as DeepgramStt
	assert.equal(provider.name, 'deepgram')
})

test('Deepgram POST /v1/listen sends Token auth, params, WAV and extracts transcript', async () => {
	await withServer(async (req, body) => {
		const url = new URL(req.url!, 'http://127.0.0.1')
		assert.equal(url.pathname, '/v1/listen')
		assert.equal(url.searchParams.get('model'), 'nova-3')
		assert.equal(url.searchParams.get('smart_format'), 'true')
		assert.equal(url.searchParams.get('language'), 'id-ID')
		assert.equal(url.searchParams.get('keyterm'), 'Akane')
		assert.equal(req.headers.authorization, 'Token dg-secret')
		assert.equal(req.headers['content-type'], 'audio/wav')
		assert.equal(body.toString('ascii', 0, 4), 'RIFF')
		const payload = JSON.stringify({ results: { channels: [{ alternatives: [{ transcript: '  halo, saya AI  ' }] }] } })
		req.socket.end(`HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(payload)}\r\n\r\n${payload}`)
	}, async baseUrl => {
		const cfg = sttConfigFromEnv({ STT_PROVIDER: 'deepgram', STT_API_KEY: 'dg-secret', STT_BASE_URL: baseUrl, STT_LANGUAGE: 'id-ID', STT_PROMPT: 'Akane' })!
		const manager = new SttManager({ provider: createSttProvider(cfg), log: silentLog })
		assert.equal(await manager.transcribe(pcm), 'halo, saya AI')
		assert.match(logs.at(-1)!, /STT deepgram: 13 chars/)
	})
})

test('Deepgram isolates HTTP error, timeout, missing transcript, empty audio and abort', async () => {
	await withServer(async req => {
		req.socket.end('HTTP/1.1 401 Unauthorized\r\nContent-Length: 24\r\n\r\n{"err_code":"INVALID_AUTH"}')
	}, async baseUrl => {
		const provider = new DeepgramStt({ apiKey: 'dg-secret', baseUrl, timeoutMs: 2000 })
		await assert.rejects(provider.transcribe(pcm), (e: unknown) => e instanceof SttError && e.code === 'http' && e.status === 401)
	})
	await withServer(async () => {}, async baseUrl => {
		const provider = new DeepgramStt({ apiKey: 'k', baseUrl, timeoutMs: 600 })
		await assert.rejects(provider.transcribe(pcm), (e: unknown) => e instanceof SttError && e.code === 'timeout')
	})
	await withServer(async req => {
		const payload = JSON.stringify({ results: { channels: [] } })
		req.socket.end(`HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(payload)}\r\n\r\n${payload}`)
	}, async baseUrl => {
		const provider = new DeepgramStt({ apiKey: 'k', baseUrl, timeoutMs: 2000 })
		await assert.rejects(provider.transcribe(pcm), (e: unknown) => e instanceof SttError && e.code === 'parse')
	})
	const provider = new DeepgramStt({ apiKey: 'k', baseUrl: 'http://127.0.0.1:1', timeoutMs: 2000 })
	await assert.rejects(provider.transcribe(Buffer.alloc(0)), (e: unknown) => e instanceof SttError && e.code === 'empty_audio')
	const controller = new AbortController()
	controller.abort()
	await assert.rejects(provider.transcribe(pcm, { signal: controller.signal }), (e: unknown) => e instanceof SttError && e.code === 'aborted')
})
