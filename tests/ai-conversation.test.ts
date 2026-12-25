import assert from 'node:assert/strict'
import test from 'node:test'
import { TextChunker } from '../src/ai/chunk.js'
import { runConversationTurn } from '../src/ai/conversation.js'
import { ConversationContext } from '../src/ai/context.js'
import type { LlmManager } from '../src/ai/llm.js'
import type { TtsManager } from '../src/tts/manager.js'
import { LlmError } from '../src/ai/types.js'
import { TtsError } from '../src/tts/types.js'

const logs: string[] = []
const silentLog = (m: string) => { logs.push(m) }

test('TextChunker never splits words and flushes tail', () => {
	const chunker = new TextChunker(30)
	const deltas = ['Halo, saya ', 'asisten AI ', 'untuk panggilan ', 'suara WhatsApp. ', 'Ada yang bisa dibantu?']
	const chunks: string[] = []
	for (const d of deltas) chunks.push(...chunker.push(d))
	const tail = chunker.flush()
	if (tail) chunks.push(tail)
	assert.equal(chunks.join(' ').replace(/\s+/g, ' ').trim(), deltas.join(' ').replace(/\s+/g, ' ').trim())
	for (const chunk of chunks) assert.equal(chunk.endsWith(' '), false)
})

test('TextChunker emits long single words only at hard limit', () => {
	const chunker = new TextChunker(20)
	assert.deepEqual(chunker.push('a'.repeat(10)), [])
	const out = chunker.push('a'.repeat(30))
	assert.equal(out.join('').length, 40)
	assert.equal(chunker.flush(), undefined)
})

test('runConversationTurn streams LLM → ordered TTS chunks and updates context', async () => {
	const context = new ConversationContext({ systemPrompt: 'AI' })
	context.add('user', 'siapa kamu')
	const chunks = ['Halo, ', 'saya asisten AI. ', 'Ada yang bisa dibantu?']
	const llm = {
		provider: { name: 'fake-llm' },
		complete: async (_messages: unknown, opts?: { onDelta?: (d: string) => void }) => {
			for (const c of chunks) opts?.onDelta?.(c)
			return chunks.join('')
		}
	} as unknown as LlmManager
	const synthesized: string[] = []
	const tts = {
		synthesize: async (text: string) => {
			synthesized.push(text)
			return Buffer.alloc(text.length * 2, 1)
		}
	} as unknown as TtsManager
	const audio: Buffer[] = []
	const { reply, latency } = await runConversationTurn({
		context, llm, tts, userText: 'siapa kamu', signal: new AbortController().signal,
		onAudio: pcm => audio.push(pcm), log: silentLog
	})
	assert.equal(reply, chunks.join(''))
	assert.equal(audio.length, synthesized.length)
	assert.ok(audio.length >= 1)
	assert.ok(latency.llmFirstDeltaMs !== undefined)
	assert.ok(latency.firstAudioMs !== undefined)
	assert.ok(latency.totalMs >= 0)
	assert.equal(context.messages().at(-1)!.content, reply)
	assert.equal(context.messages()[0]!.content, 'AI')
	assert.match(logs.at(-1)!, /conversation turn:/)
})

test('runConversationTurn handles LLM failure without hanging', async () => {
	const context = new ConversationContext({ systemPrompt: 'AI' })
	const llm = {
		provider: { name: 'fake-llm' },
		complete: async () => { throw new LlmError('timeout', 'LLM timed out') }
	} as unknown as LlmManager
	const tts = { synthesize: async () => Buffer.alloc(10) } as unknown as TtsManager
	await assert.rejects(
		runConversationTurn({ context, llm, tts, userText: 'hi', signal: new AbortController().signal, onAudio: () => {}, log: silentLog }),
		(e: unknown) => e instanceof LlmError && e.code === 'timeout'
	)
})

test('runConversationTurn stops when aborted (barge-in)', async () => {
	const context = new ConversationContext({ systemPrompt: 'AI' })
	const controller = new AbortController()
	const llm = {
		provider: { name: 'fake-llm' },
		complete: async (_m: unknown, opts?: { onDelta?: (d: string) => void; signal?: AbortSignal }) => {
			opts?.onDelta?.('Halo, ini kalimat pertama. ')
			controller.abort()
			opts?.onDelta?.(' Kalimat kedua tidak boleh diputar.')
			return 'Halo, ini kalimat pertama. Kalimat kedua tidak boleh diputar.'
		}
	} as unknown as LlmManager
	let calls = 0
	const tts = {
		synthesize: async (text: string, opts?: { signal?: AbortSignal }) => {
			calls++
			if (opts?.signal?.aborted) throw new TtsError('aborted', 'aborted')
			return Buffer.alloc(text.length * 2)
		}
	} as unknown as TtsManager
	const audio: Buffer[] = []
	await runConversationTurn({
		context, llm, tts, userText: 'hi', signal: controller.signal,
		onAudio: pcm => audio.push(pcm), log: silentLog
	}).catch(() => {})
	assert.ok(calls <= 1)
	assert.ok(audio.length <= 1)
})
