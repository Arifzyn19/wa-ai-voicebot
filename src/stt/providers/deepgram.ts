import { SttError, type TranscribeOptions, type TranscriptionProvider } from '../types.js'
import { fetchWithRetry } from '../../retry.js'
import { pcmToWav } from '../wav.js'

export interface DeepgramSttOptions {
	apiKey: string
	baseUrl?: string
	model?: string
	language?: string
	/** Sent as Deepgram `keyterm` for vocabulary boosting. */
	prompt?: string
	smartFormat?: boolean
	timeoutMs: number
	fetchImpl?: typeof fetch
}

/** Deepgram pre-recorded /v1/listen provider (raw WAV body, Authorization: Token). */
export class DeepgramStt implements TranscriptionProvider {
	readonly name = 'deepgram'
	/** Streaming WebSocket is not used here; each VAD utterance is sent as one pre-recorded request. */
	readonly supportsStreaming = false
	private readonly baseUrl: string
	private readonly model: string
	private readonly smartFormat: boolean
	private readonly fetchImpl: typeof fetch

	constructor(private readonly options: DeepgramSttOptions) {
		if (!options.apiKey) throw new SttError('config', 'STT_API_KEY / DEEPGRAM_API_KEY is required')
		if (!Number.isSafeInteger(options.timeoutMs) || options.timeoutMs < 500) {
			throw new SttError('config', 'STT_TIMEOUT_MS must be >= 500')
		}
		this.baseUrl = (options.baseUrl ?? 'https://api.deepgram.com/v1').replace(/\/$/, '')
		this.model = options.model ?? 'nova-3'
		this.smartFormat = options.smartFormat ?? true
		this.fetchImpl = options.fetchImpl ?? fetch
	}

	async transcribe(pcm: Buffer, options: TranscribeOptions = {}): Promise<string> {
		if (!pcm.length) throw new SttError('empty_audio', 'Empty PCM audio')
		if (options.signal?.aborted) throw new SttError('aborted', 'Transcription aborted')

		const params = new URLSearchParams({ model: this.model, smart_format: String(this.smartFormat) })
		const language = options.language ?? this.options.language
		if (language) params.set('language', language)
		if (this.options.prompt) params.set('keyterm', this.options.prompt)

		const timeout = AbortSignal.timeout(this.options.timeoutMs)
		const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout
		const url = `${this.baseUrl}/listen?${params.toString()}`
		let response: Response
		try {
			response = await fetchWithRetry(() => this.fetchImpl(url, {
				method: 'POST',
				headers: { Authorization: `Token ${this.options.apiKey}`, 'Content-Type': 'audio/wav' },
				body: Uint8Array.from(pcmToWav(pcm)),
								signal
			}), { signal: options.signal })
		} catch (error) {
			if (options.signal?.aborted || (signal.aborted && !timeout.aborted)) throw new SttError('aborted', 'Transcription aborted')
			if (timeout.aborted) throw new SttError('timeout', `Deepgram STT timed out after ${this.options.timeoutMs} ms`)
			throw new SttError('network', `Deepgram STT network error: ${(error as Error).message}`)
		}
		if (!response.ok) {
			const detail = (await response.text().catch(() => '')).slice(0, 200)
			throw new SttError('http', `Deepgram STT HTTP ${response.status}${detail ? `: ${detail}` : ''}`, response.status)
		}
		let data: unknown
		try {
			data = await response.json()
		} catch (error) {
			throw new SttError('parse', `Deepgram STT invalid JSON: ${(error as Error).message}`)
		}
		const transcript = (data as {
			results?: { channels?: Array<{ alternatives?: Array<{ transcript?: unknown }> }> }
		})?.results?.channels?.[0]?.alternatives?.[0]?.transcript
		if (typeof transcript !== 'string') throw new SttError('parse', 'Deepgram STT response has no transcript')
		return transcript.trim()
	}
}
