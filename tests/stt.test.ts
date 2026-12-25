import assert from 'node:assert/strict'
import { createServer, type IncomingMessage } from 'node:http'
import test from 'node:test'
import { OpenAICompatibleStt } from '../src/stt/providers/openai-compatible.js'
import { createSttProvider, sttConfigFromEnv, SttManager } from '../src/stt/manager.js'
import { SttError } from '../src/stt/types.js'
import { pcmToWav } from '../src/stt/wav.js'

const pcm = Buffer.alloc(960 * 2 * 3, 0)
const logs: string[] = []
const silentLog = (m: string) => { logs.push(m) }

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

test('pcmToWav writes a valid 16 kHz mono s16le RIFF header', () => {
	const wav = pcmToWav(pcm)
	assert.equal(wav.toString('ascii', 0, 4), 'RIFF')
	assert.equal(wav.toString('ascii', 8, 12), 'WAVE')
	assert.equal(wav.readUInt32LE(24), 16_000)
	assert.equal(wav.readUInt16LE(22), 1)
	assert.equal(wav.readUInt16LE(34), 16)
	assert.equal(wav.readUInt32LE(40), pcm.length)
	assert.equal(wav.length, 44 + pcm.length)
})

test('sttConfigFromEnv disables when empty and validates provider/timeout', () => {
	assert.equal(sttConfigFromEnv({}), undefined)
	assert.throws(() => sttConfigFromEnv({ STT_PROVIDER: 'fake' }), (e: unknown) => e instanceof SttError && e.code === 'config')
	assert.throws(() => sttConfigFromEnv({ STT_PROVIDER: 'openai-compatible', STT_TIMEOUT_MS: '10' }), (e: unknown) => e instanceof SttError && e.code === 'config')
	const config = sttConfigFromEnv({ STT_PROVIDER: 'openai-compatible', STT_API_KEY: 'k', STT_LANGUAGE: 'id', STT_STREAMING: 'true' })
	assert.ok(config)
	assert.equal(config?.model, 'gpt-4o-mini-transcribe')
	assert.equal(config?.baseUrl, 'https://api.openai.com/v1')
	assert.equal(config?.language, 'id')
	assert.equal(config?.streaming, true)
	assert.ok(createSttProvider(config!))
})

test('OpenAI-compatible transcribe sends WAV + auth + language, returns text', async () => {
	await withServer(async (req, body) => {
		assert.equal(req.url, '/v1/audio/transcriptions')
		assert.equal(req.headers.authorization, 'Bearer test-key')
		const text = body.toString('latin1')
		assert.match(text, /name="model"\r\n\r\ngpt-4o-mini-transcribe/)
		assert.match(text, /name="language"\r\n\r\nid/)
		assert.match(text, /name="response_format"\r\n\r\njson/)
		assert.match(text, /RIFF/)
		const payload = '{"text":" halo "}'
		req.socket.end(`HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(payload)}\r\n\r\n${payload}`)
	}, async baseUrl => {
		const provider = new OpenAICompatibleStt({ apiKey: 'test-key', baseUrl, model: 'gpt-4o-mini-transcribe', timeoutMs: 2000 })
		assert.equal(provider.supportsStreaming, false)
		assert.equal(await provider.transcribe(pcm, { language: 'id' }), 'halo')
	})
})

test('streaming model emits partial transcripts via SSE', async () => {
	await withServer(async (req, body) => {
		assert.match(body.toString('latin1'), /name="stream"\r\n\r\ntrue/)
		const events = [
			'data: {"type":"transcript.text.delta","text":"halo"}',
			'data: {"type":"transcript.text.delta","text":" dunia"}',
			'data: {"type":"transcript.text.done","text":"halo dunia"}',
			'data: [DONE]'
		].join('\n\n') + '\n\n'
		req.socket.end(`HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nContent-Length: ${Buffer.byteLength(events)}\r\n\r\n${events}`)
	}, async baseUrl => {
		const provider = new OpenAICompatibleStt({ apiKey: 'k', baseUrl, model: 'gpt-4o-transcribe', timeoutMs: 2000, streaming: true })
		assert.equal(provider.supportsStreaming, true)
		const partials: string[] = []
		const text = await provider.transcribe(pcm, { onPartial: p => partials.push(p) })
		assert.equal(text, 'halo dunia')
		assert.deepEqual(partials, ['halo', 'halo dunia'])
	})
})

test('HTTP error, timeout, empty audio and abort are isolated as SttError codes', async () => {
	await withServer(async (req) => {
		req.socket.end('HTTP/1.1 401 Unauthorized\r\nContent-Length: 9\r\n\r\nbad-token')
	}, async baseUrl => {
		const provider = new OpenAICompatibleStt({ apiKey: 'secret-key', baseUrl, model: 'whisper-1', timeoutMs: 2000 })
		await assert.rejects(provider.transcribe(pcm), (e: unknown) => e instanceof SttError && e.code === 'http' && e.status === 401)
	})
	await withServer(async () => { /* intentionally hang */ }, async baseUrl => {
		const provider = new OpenAICompatibleStt({ apiKey: 'k', baseUrl, model: 'whisper-1', timeoutMs: 600 })
		await assert.rejects(provider.transcribe(pcm), (e: unknown) => e instanceof SttError && e.code === 'timeout')
	})
	const provider = new OpenAICompatibleStt({ apiKey: 'k', baseUrl: 'http://127.0.0.1:1', model: 'whisper-1', timeoutMs: 2000 })
	await assert.rejects(provider.transcribe(Buffer.alloc(0)), (e: unknown) => e instanceof SttError && e.code === 'empty_audio')
	const manager = new SttManager({ provider, maxBytes: 50_000, log: silentLog })
	await assert.rejects(manager.transcribe(Buffer.alloc(100_000)), (e: unknown) => e instanceof SttError && e.code === 'config')
	const controller = new AbortController()
	controller.abort()
	await assert.rejects(manager.transcribe(pcm, { signal: controller.signal }), (e: unknown) => e instanceof SttError && e.code === 'aborted')
})

test('SttManager logs char count only and propagates language', async () => {
	logs.length = 0
	const seen: string[] = []
	const provider = {
		name: 'fake-provider',
		supportsStreaming: false,
		transcribe: async (_pcm: Buffer, options?: { language?: string }) => {
			seen.push(options?.language ?? '')
			return 'selamat pagi'
		}
	}
	const manager = new SttManager({ provider, language: 'id', log: silentLog })
	assert.equal(await manager.transcribe(pcm), 'selamat pagi')
	assert.deepEqual(seen, ['id'])
	assert.equal(logs.length, 1)
	assert.match(logs[0]!, /12 chars/)
	assert.doesNotMatch(logs[0]!, /selamat pagi/)
})
