import assert from 'node:assert/strict'
import { createServer, type IncomingMessage } from 'node:http'
import test from 'node:test'
import { ConversationContext } from '../src/ai/context.js'
import { createLlmProvider, DEFAULT_SYSTEM_PROMPT, llmConfigFromEnv, LlmManager } from '../src/ai/llm.js'
import { LlmError } from '../src/ai/types.js'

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

function sse(chunks: string[]): string {
	return chunks.map(c => `data: ${JSON.stringify({ choices: [{ delta: { content: c } }] })}`).join('\n\n') + '\n\ndata: [DONE]\n\n'
}

test('ConversationContext keeps system prompt and trims oldest turns by count and chars', () => {
	const ctx = new ConversationContext({ systemPrompt: 'AI', maxTurns: 2, maxChars: 40 })
	ctx.add('user', 'halo')
	ctx.add('assistant', 'hai')
	ctx.add('user', 'apa kabar')
	ctx.add('assistant', 'baik')
	ctx.add('user', 'terima kasih')
	assert.equal(ctx.messages()[0]!.content, 'AI')
	assert.equal(ctx.messages().length, 5)
	assert.equal(ctx.messages().at(-1)!.content, 'terima kasih')
	const small = new ConversationContext({ systemPrompt: 'AI', maxTurns: 10, maxChars: 20 })
	small.add('user', 'a'.repeat(100))
	small.add('assistant', 'b'.repeat(100))
	assert.equal(small.messages().length, 2)
	assert.equal(small.messages()[1]!.content.length, 20)
})

test('llmConfigFromEnv disables when empty and validates provider/params', () => {
	assert.equal(llmConfigFromEnv({}), undefined)
	assert.throws(() => llmConfigFromEnv({ LLM_PROVIDER: 'fake' }), (e: unknown) => e instanceof LlmError && e.code === 'config')
	assert.throws(() => llmConfigFromEnv({ LLM_PROVIDER: 'openai-compatible', LLM_TEMPERATURE: '9' }), (e: unknown) => e instanceof LlmError && e.code === 'config')
	const cfg = llmConfigFromEnv({ LLM_PROVIDER: 'openai-compatible', LLM_API_KEY: 'k', LLM_MODEL: 'gpt-4o-mini', LLM_TEMPERATURE: '0.4' })
	assert.equal(cfg?.baseUrl, 'https://api.openai.com/v1')
	assert.equal(cfg?.temperature, 0.4)
	assert.match(cfg!.systemPrompt, /asisten AI/)
	assert.ok(DEFAULT_SYSTEM_PROMPT.length > 20)
	assert.ok(createLlmProvider(cfg!))
})

test('blank LLM env values fall back to defaults', () => {
	const cfg = llmConfigFromEnv({ LLM_PROVIDER: 'openai-compatible', LLM_API_KEY: 'k', LLM_BASE_URL: '', LLM_MODEL: '', LLM_TIMEOUT_MS: '' })!
	assert.equal(cfg.baseUrl, 'https://api.openai.com/v1')
	assert.equal(cfg.model, 'gpt-4o-mini')
	assert.equal(cfg.timeoutMs, 20_000)
})

test('OpenAI-compatible streams deltas with auth and max_completion_tokens', async () => {
	await withServer(async (req, body) => {
		assert.equal(req.url, '/v1/chat/completions')
		assert.equal(req.headers.authorization, 'Bearer test-key')
		const payload = JSON.parse(body.toString('utf8')) as Record<string, unknown>
		assert.equal(payload.stream, true)
		assert.equal(payload.model, 'gpt-4o-mini')
		assert.equal(payload.max_completion_tokens, 120)
		const response = sse(['Halo', ', saya ', 'AI'])
		req.socket.end(`HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nContent-Length: ${Buffer.byteLength(response)}\r\n\r\n${response}`)
	}, async baseUrl => {
		const cfg = llmConfigFromEnv({ LLM_PROVIDER: 'openai-compatible', LLM_API_KEY: 'test-key', LLM_BASE_URL: baseUrl, LLM_MAX_COMPLETION_TOKENS: '120' })!
		const deltas: string[] = []
		const manager = new LlmManager(createLlmProvider(cfg), silentLog)
		const text = await manager.complete(
			[{ role: 'system', content: 'AI' }, { role: 'user', content: 'siapa kamu' }],
			{ onDelta: d => deltas.push(d) }
		)
		assert.equal(text, 'Halo, saya AI')
		assert.deepEqual(deltas, ['Halo', ', saya ', 'AI'])
		assert.match(logs.at(-1)!, /13 chars/)
	})
})

test('HTTP error, timeout, abort and empty prompt are isolated as LlmError codes', async () => {
	await withServer(async req => {
		req.socket.end('HTTP/1.1 429 Too Many Requests\r\nContent-Length: 10\r\n\r\nrate limit')
	}, async baseUrl => {
		const cfg = llmConfigFromEnv({ LLM_PROVIDER: 'openai-compatible', LLM_API_KEY: 'secret', LLM_BASE_URL: baseUrl })!
		const manager = new LlmManager(createLlmProvider(cfg), silentLog)
		await assert.rejects(manager.complete([{ role: 'user', content: 'hi' }]), (e: unknown) => e instanceof LlmError && e.code === 'http' && e.status === 429)
	})
	await withServer(async () => {}, async baseUrl => {
		const cfg = llmConfigFromEnv({ LLM_PROVIDER: 'openai-compatible', LLM_API_KEY: 'k', LLM_BASE_URL: baseUrl, LLM_TIMEOUT_MS: '600' })!
		await assert.rejects(createLlmProvider(cfg).complete([{ role: 'user', content: 'hi' }]), (e: unknown) => e instanceof LlmError && e.code === 'timeout')
	})
	const cfg = llmConfigFromEnv({ LLM_PROVIDER: 'openai-compatible', LLM_API_KEY: 'k', LLM_BASE_URL: 'http://127.0.0.1:1' })!
	const manager = new LlmManager(createLlmProvider(cfg), silentLog)
	await assert.rejects(manager.complete([{ role: 'user', content: '  ' }]), (e: unknown) => e instanceof LlmError && e.code === 'empty_text')
	const controller = new AbortController()
	controller.abort()
	await assert.rejects(manager.complete([{ role: 'user', content: 'hi' }], { signal: controller.signal }), (e: unknown) => e instanceof LlmError && e.code === 'aborted')
})

test('LLM retries once on 503 before succeeding', async () => {
	let hits = 0
	await withServer(async (req) => {
		hits++
		if (hits === 1) {
			req.socket.end('HTTP/1.1 503 Service Unavailable\r\nContent-Length: 9\r\n\r\ntry again')
			return
		}
		const response = sse(['Oke'])
		req.socket.end(`HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nContent-Length: ${Buffer.byteLength(response)}\r\n\r\n${response}`)
	}, async baseUrl => {
		const cfg = llmConfigFromEnv({ LLM_PROVIDER: 'openai-compatible', LLM_API_KEY: 'k', LLM_BASE_URL: baseUrl })!
		const text = await createLlmProvider(cfg).complete([{ role: 'user', content: 'hi' }])
		assert.equal(text, 'Oke')
		assert.equal(hits, 2)
	})
})
