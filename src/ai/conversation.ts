import { TextChunker } from './chunk.js'
import type { ConversationContext } from './context.js'
import type { LlmManager } from './llm.js'
import type { TtsManager } from '../tts/manager.js'

/** Minimal async queue so TTS synthesis starts on the first chunk while the LLM is still streaming. */
class ChunkQueue {
	private readonly items: string[] = []
	private waiting: (() => void) | undefined
	private closed = false

	push(item: string): void {
		this.items.push(item)
		this.waiting?.()
		this.waiting = undefined
	}

	close(): void {
		this.closed = true
		this.waiting?.()
		this.waiting = undefined
	}

	async next(): Promise<string | undefined> {
		for (;;) {
			if (this.items.length) return this.items.shift()
			if (this.closed) return undefined
			await new Promise<void>(resolve => { this.waiting = resolve })
		}
	}
}

export interface ConversationTurnOptions {
	context: ConversationContext
	llm: LlmManager
	tts?: TtsManager
	userText: string
	signal: AbortSignal
	/** Called with each synthesized PCM chunk in order. */
	onAudio: (pcm: Buffer) => void
	log?: (message: string) => void
	/** Personality overrides applied to every turn in this call. */
	modelOverride?: string
	temperature?: number
	ttsVoice?: string
	ttsSpeed?: number
	}

export interface TurnLatency {
	llmFirstDeltaMs?: number
	firstAudioMs?: number
	totalMs: number
}

/** Single conversation turn: STT text → streaming LLM → sentence chunking → ordered TTS playback. */
export async function runConversationTurn(options: ConversationTurnOptions): Promise<{ reply: string; latency: TurnLatency }> {
	const { context, llm, tts, userText, signal, onAudio } = options
	const log = options.log ?? console.log
	const startedAt = Date.now()
	const queue = new ChunkQueue()
	const chunker = new TextChunker()
	let firstDeltaMs: number | undefined
	let firstAudioMs: number | undefined
	let reply = ''
	let audioChunks = 0

	const produce = (async () => {
		try {
			const text = await llm.complete(context.messages(), {
				signal,
				model: options.modelOverride,
				temperature: options.temperature,
				onDelta: delta => {
					if (firstDeltaMs === undefined) firstDeltaMs = Date.now() - startedAt
					reply += delta
					for (const chunk of chunker.push(delta)) queue.push(chunk)
				}
			})
			if (text && !reply) reply = text
			const tail = chunker.flush()
			if (tail) queue.push(tail)
		} finally {
			queue.close()
		}
	})()

	try {
		if (tts) {
			// Synthesize sequentially to preserve playback order; starts as soon as chunk 1 arrives.
			for (;;) {
				const chunk = await queue.next()
				if (chunk === undefined) break
				if (signal.aborted) break
				const pcm = await tts.synthesize(chunk, { signal, voice: options.ttsVoice, speed: options.ttsSpeed })
				if (signal.aborted) break
				if (firstAudioMs === undefined) firstAudioMs = Date.now() - startedAt
				audioChunks++
				onAudio(pcm)
			}
		}
		await produce
	} finally {
		queue.close()
	}

	if (reply) context.add('assistant', reply)
	const latency: TurnLatency = {
		llmFirstDeltaMs: firstDeltaMs,
		firstAudioMs,
		totalMs: Date.now() - startedAt
	}
	log(
		`conversation turn: reply ${reply.length} chars, ${audioChunks} TTS chunks, ` +
		`llm_first_delta=${firstDeltaMs ?? '-'} ms, first_audio=${firstAudioMs ?? '-'} ms, total=${latency.totalMs} ms`
	)
	return { reply, latency }
}
