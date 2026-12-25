import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer, type IncomingMessage } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createLlmProvider, llmConfigFromEnv } from '../src/ai/llm.js'
import { PersonalityManager } from '../src/personality/manager.js'
import { validatePersonality } from '../src/personality/types.js'
import { DeepgramTts } from '../src/tts/providers/deepgram.js'
import { VoiceManager } from '../src/voices/manager.js'

test('VoiceManager resolves only catalog voices for the active provider', () => {
	const voices = new VoiceManager()
	assert.ok(voices.list('deepgram').some(v => v.voice_id === 'flux-dewi-id'))
	assert.ok(voices.list('openai-compatible').some(v => v.voice_id === 'nova'))
	assert.deepEqual(voices.resolve('flux-dewi-id', 'deepgram'), { voice: 'flux-dewi-id', provider: 'deepgram', speed: 1 })
	assert.throws(() => voices.resolve('voice-not-real', 'deepgram'), /Unknown voice_id/)
	assert.throws(() => voices.resolve('nova', 'deepgram'), /belongs to openai-compatible/)
	assert.throws(() => new VoiceManager([...voices.list(), voices.list()[0]!]), /Duplicate voice_id/)
})

test('PersonalityManager loads 4 presets, switches active, and validates custom JSON', async () => {
	const voices = new VoiceManager()
	const manager = new PersonalityManager(voices)
	assert.equal(manager.list().length, 4)
	assert.equal(manager.active.id, 'friendly')
	assert.match(manager.active.systemPrompt, /AI/)
	assert.equal(manager.setActive('anime').speakingStyle, 'ekspresif, energetik')
	assert.throws(() => manager.setActive('nope'), /Unknown personality/)

	const override = new PersonalityManager(voices, { id: 'professional', voiceId: 'flux-rizky-id' })
	assert.equal(override.active.defaultVoiceId, 'flux-rizky-id')
	assert.throws(() => new PersonalityManager(voices, { voiceId: 'fake-voice' }), /Unknown VOICE_ID/)

	const dir = await mkdtemp(join(tmpdir(), 'akane-personality-'))
	try {
		const file = join(dir, 'custom.json')
		await writeFile(file, JSON.stringify([{
			id: 'akane', name: 'Akane', description: 'Custom', systemPrompt: 'Kamu AI bernama Akane.',
			speakingStyle: 'hangat', language: 'id', defaultVoiceId: 'flux-dewi-id', temperature: 0.6,
			modelOverride: 'gemini-3.1-flash-lite'
		}]))
		assert.equal(await manager.loadCustomFile(file), 1)
		assert.equal(manager.setActive('akane').modelOverride, 'gemini-3.1-flash-lite')
	} finally {
		await rm(dir, { recursive: true, force: true })
	}
})

test('validatePersonality rejects malformed custom entries', () => {
	assert.throws(() => validatePersonality({ id: 'x' }), /Personality.name/)
	assert.throws(() => validatePersonality({ id: 'x', name: 'X', description: 'd', systemPrompt: 'p', speakingStyle: 's', language: 'id', defaultVoiceId: 'v', temperature: 5 }), /temperature/)
})

test('LLM accepts per-request model and temperature overrides', async () => {
	const server = createServer((req, res) => {
		const chunks: Buffer[] = []
		req.on('data', c => chunks.push(c))
		req.on('end', () => {
			const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>
			assert.equal(body.model, 'custom-model')
			assert.equal(body.temperature, 0.2)
			const payload = 'data: {"choices":[{"delta":{"content":"Siap"}}]}\n\ndata: [DONE]\n\n'
			res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Content-Length': Buffer.byteLength(payload) })
			res.end(payload)
		})
	})
	await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
	const addr = server.address()!
	const cfg = llmConfigFromEnv({ LLM_PROVIDER: 'openai-compatible', LLM_API_KEY: 'k', LLM_BASE_URL: `http://127.0.0.1:${typeof addr === 'string' ? 0 : addr.port}/v1` })!
	try {
		const text = await createLlmProvider(cfg).complete([{ role: 'user', content: 'hi' }], { model: 'custom-model', temperature: 0.2 })
		assert.equal(text, 'Siap')
	} finally {
		await new Promise<void>(r => server.close(() => r()))
	}
})

test('DeepgramTts options.voice overrides model and selects /v2/speak for flux', async () => {
	let seen = ''
	const server = createServer((req: IncomingMessage, res) => {
		seen = req.url ?? ''
		res.statusCode = 400
		res.end('stop')
	})
	await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
	const addr = server.address()!
	const provider = new DeepgramTts({ apiKey: 'k', baseUrl: `http://127.0.0.1:${typeof addr === 'string' ? 0 : addr.port}/v1`, model: 'flux-dewi-id', timeoutMs: 2000 })
	try {
		await provider.synthesize('halo', { voice: 'aura-2-thalia-en' })
	} catch {
		// expected 400 from stub
	} finally {
		await new Promise<void>(r => server.close(() => r()))
	}
	assert.match(seen, /\/v1\/speak\?.*model=aura-2-thalia-en/)
})
