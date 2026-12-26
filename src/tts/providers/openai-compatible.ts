import { TtsError, type SynthesisOptions, type TtsProvider } from '../types.js'
import { fetchWithRetry } from '../../retry.js'
import { wavToPcm } from '../audio.js'

export interface OpenAICompatibleTtsOptions {
	apiKey: string
	baseUrl: string
	model: string
	voice: string
	speed?: number
	timeoutMs: number
	fetchImpl?: typeof fetch
}

/** OpenAI-compatible /audio/speech provider; requests WAV and converts to raw 16 kHz mono PCM. */
export class OpenAICompatibleTts implements TtsProvider {
	readonly name = 'openai-compatible'
	private readonly fetchImpl: typeof fetch

	constructor(private readonly options: OpenAICompatibleTtsOptions) {
		if (!options.apiKey) throw new TtsError('config', 'TTS_API_KEY is required')
		if (!options.model) throw new TtsError('config', 'TTS_MODEL is required')
		if (!options.voice) throw new TtsError('config', 'TTS_VOICE is required')
		if (options.speed !== undefined && (options.speed < 0.25 || options.speed > 4)) {
			throw new TtsError('config', 'TTS_SPEED must be between 0.25 and 4')
		}
		if (!Number.isSafeInteger(options.timeoutMs) || options.timeoutMs < 500) {
			throw new TtsError('config', 'TTS_TIMEOUT_MS must be >= 500')
		}
		this.fetchImpl = options.fetchImpl ?? fetch
	}

	async synthesize(text: string, options: SynthesisOptions = {}): Promise<Buffer> {
		if (!text.trim()) throw new TtsError('empty_text', 'Empty TTS text')
		if (options.signal?.aborted) throw new TtsError('aborted', 'TTS request aborted')
		const body: Record<string, unknown> = {
			model: this.options.model,
			input: text,
			voice: options.voice ?? this.options.voice,
			response_format: 'wav',
			speed: options.speed ?? this.options.speed ?? 1
		}
		const timeout = AbortSignal.timeout(this.options.timeoutMs)
		const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout
		const url = `${this.options.baseUrl.replace(/\/$/, '')}/audio/speech`
		let response: Response
		try {
			response = await fetchWithRetry(() => this.fetchImpl(url, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.options.apiKey}` },
				body: JSON.stringify(body),
				signal
			}), { signal: options.signal })
		} catch (error) {
			if (options.signal?.aborted || (signal.aborted && !timeout.aborted)) throw new TtsError('aborted', 'TTS request aborted')
			if (timeout.aborted) throw new TtsError('timeout', `TTS timed out after ${this.options.timeoutMs} ms`)
			throw new TtsError('network', `TTS network error: ${(error as Error).message}`)
		}
		if (!response.ok) {
			const detail = (await response.text().catch(() => '')).slice(0, 200)
			throw new TtsError('http', `TTS HTTP ${response.status}${detail ? `: ${detail}` : ''}`, response.status)
		}
		let bytes: Buffer
		try {
			bytes = Buffer.from(await response.arrayBuffer())
		} catch (error) {
			if (options.signal?.aborted) throw new TtsError('aborted', 'TTS request aborted')
			if (timeout.aborted) throw new TtsError('timeout', 'TTS download timed out')
			throw new TtsError('network', `TTS download failed: ${(error as Error).message}`)
		}
		return wavToPcm(bytes)
	}
}
