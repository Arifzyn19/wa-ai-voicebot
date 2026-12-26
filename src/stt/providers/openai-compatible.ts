import { SttError, type TranscribeOptions, type TranscriptionProvider } from '../types.js'
import { fetchWithRetry } from '../../retry.js'
import { pcmToWav } from '../wav.js'

export interface OpenAICompatibleSttOptions {
	apiKey: string
	baseUrl: string
	model: string
	language?: string
	prompt?: string
	timeoutMs: number
	/** Enable SSE streaming for models that support it (gpt-transcribe / gpt-4o-transcribe family). */
	streaming?: boolean
	fetchImpl?: typeof fetch
}

const STREAMING_MODELS = /^(gpt-transcribe|gpt-4o-transcribe)/

/** OpenAI-compatible /audio/transcriptions provider (also works with Whisper-compatible servers). */
export class OpenAICompatibleStt implements TranscriptionProvider {
	readonly name = 'openai-compatible'
	readonly supportsStreaming: boolean
	private readonly fetchImpl: typeof fetch

	constructor(private readonly options: OpenAICompatibleSttOptions) {
		if (!options.apiKey) throw new SttError('config', 'STT_API_KEY is required')
		if (!options.model) throw new SttError('config', 'STT_MODEL is required')
		if (!Number.isSafeInteger(options.timeoutMs) || options.timeoutMs < 500) {
			throw new SttError('config', 'STT_TIMEOUT_MS must be >= 500')
		}
		this.supportsStreaming = !!options.streaming && STREAMING_MODELS.test(options.model)
		this.fetchImpl = options.fetchImpl ?? fetch
	}

	async transcribe(pcm: Buffer, options: TranscribeOptions = {}): Promise<string> {
		if (!pcm.length) throw new SttError('empty_audio', 'Empty PCM audio')
		if (options.signal?.aborted) throw new SttError('aborted', 'Transcription aborted')

		const form = new FormData()
		const wav = pcmToWav(pcm)
		form.set('file', new Blob([Uint8Array.from(wav)], { type: 'audio/wav' }), 'speech.wav')
		form.set('model', this.options.model)
		const language = options.language ?? this.options.language
		if (language) form.set('language', language)
		if (this.options.prompt) form.set('prompt', this.options.prompt)
		if (this.supportsStreaming) form.set('stream', 'true')
		else form.set('response_format', 'json')

		const timeout = AbortSignal.timeout(this.options.timeoutMs)
		const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout
		const url = `${this.options.baseUrl.replace(/\/$/, '')}/audio/transcriptions`
		let response: Response
		try {
			response = await fetchWithRetry(() => this.fetchImpl(url, {
				method: 'POST',
				headers: { Authorization: `Bearer ${this.options.apiKey}` },
				body: form,
								signal
			}), { signal: options.signal })
		} catch (error) {
			if (options.signal?.aborted || signal.aborted && !timeout.aborted) throw new SttError('aborted', 'Transcription aborted')
			if (timeout.aborted) throw new SttError('timeout', `STT timed out after ${this.options.timeoutMs} ms`)
			throw new SttError('network', `STT network error: ${(error as Error).message}`)
		}
		if (!response.ok) {
			const detail = (await response.text().catch(() => '')).slice(0, 200)
			throw new SttError('http', `STT HTTP ${response.status}${detail ? `: ${detail}` : ''}`, response.status)
		}
		return this.supportsStreaming
			? this.readStream(response, options.onPartial, timeout)
			: this.readJson(response)
	}

	private async readJson(response: Response): Promise<string> {
		let data: unknown
		try {
			data = await response.json()
		} catch (error) {
			throw new SttError('parse', `STT invalid JSON: ${(error as Error).message}`)
		}
		const text = typeof (data as { text?: unknown })?.text === 'string' ? (data as { text: string }).text : ''
		return text.trim()
	}

	private async readStream(response: Response, onPartial?: (text: string) => void, timeout?: AbortSignal): Promise<string> {
		if (!response.body) throw new SttError('parse', 'STT stream has no body')
		const reader = response.body.getReader()
		const decoder = new TextDecoder()
		let buffer = ''
		let final = ''
		let delta = ''
		try {
			for (;;) {
				const { value, done } = await reader.read()
				if (done) break
				buffer += decoder.decode(value, { stream: true })
				const lines = buffer.split(/\r?\n/)
				buffer = lines.pop() ?? ''
				for (const line of lines) {
					if (!line.startsWith('data:')) continue
					const payload = line.slice(5).trim()
					if (payload === '[DONE]') continue
					let event: { type?: string; text?: string; error?: { message?: string } }
					try {
						event = JSON.parse(payload) as typeof event
					} catch {
						throw new SttError('parse', 'STT stream sent invalid JSON')
					}
					if (event.error) throw new SttError('http', `STT stream error: ${event.error.message ?? 'unknown'}`)
					if (event.type === 'transcript.text.delta' && typeof event.text === 'string') {
						delta += event.text
						onPartial?.(delta)
					} else if (event.type === 'transcript.text.done' && typeof event.text === 'string') {
						final = event.text
					}
				}
			}
		} catch (error) {
			if (error instanceof SttError) throw error
			if (timeout?.aborted) throw new SttError('timeout', 'STT stream timed out')
			throw new SttError('network', `STT stream failed: ${(error as Error).message}`)
		}
		return (final || delta).trim()
	}
}
