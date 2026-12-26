import { TtsError, type SynthesisOptions, type TtsProvider } from '../types.js'
import { fetchWithRetry } from '../../retry.js'
import { wavToPcm } from '../audio.js'

export interface DeepgramTtsOptions {
	apiKey: string
	baseUrl?: string
	/** Aura model ID, e.g. aura-2-thalia-en (also selects the voice). */
	model?: string
	timeoutMs: number
	fetchImpl?: typeof fetch
}

/** Deepgram pre-recorded /v1/speak provider; requests linear16 WAV and converts to raw 16 kHz PCM. */
export class DeepgramTts implements TtsProvider {
	readonly name = 'deepgram'
	private readonly baseUrl: string
	private readonly model: string
	private readonly fetchImpl: typeof fetch

	constructor(private readonly options: DeepgramTtsOptions) {
		if (!options.apiKey) throw new TtsError('config', 'TTS_API_KEY / DEEPGRAM_API_KEY is required')
		if (!Number.isSafeInteger(options.timeoutMs) || options.timeoutMs < 500) {
			throw new TtsError('config', 'TTS_TIMEOUT_MS must be >= 500')
		}
		// Accept either https://api.deepgram.com or https://api.deepgram.com/v1 as baseUrl.
		this.baseUrl = (options.baseUrl ?? 'https://api.deepgram.com').replace(/\/$/, '').replace(/\/v1$/, '')
		this.model = options.model ?? 'flux-dewi-id'
		this.fetchImpl = options.fetchImpl ?? fetch
	}

	async synthesize(text: string, options: SynthesisOptions = {}): Promise<Buffer> {
		if (!text.trim()) throw new TtsError('empty_text', 'Empty TTS text')
		if (options.signal?.aborted) throw new TtsError('aborted', 'TTS request aborted')
		const model = options.voice ?? this.model
		const isFlux = model.startsWith('flux-')
		const params = new URLSearchParams({
			model,
			encoding: 'linear16',
			container: 'wav',
			sample_rate: '16000'
		})
		const timeout = AbortSignal.timeout(this.options.timeoutMs)
		const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout
		// Aura voices use /v1/speak; Flux voices (including Indonesian) require /v2/speak.
		const url = `${this.baseUrl}${isFlux ? '/v2/speak' : '/v1/speak'}?${params.toString()}`
		let response: Response
		try {
			response = await fetchWithRetry(() => this.fetchImpl(url, {
				method: 'POST',
				headers: { Authorization: `Token ${this.options.apiKey}`, 'Content-Type': 'application/json' },
				body: JSON.stringify({ text }),
				signal
			}), { signal: options.signal })
		} catch (error) {
			if (options.signal?.aborted || (signal.aborted && !timeout.aborted)) throw new TtsError('aborted', 'TTS request aborted')
			if (timeout.aborted) throw new TtsError('timeout', `Deepgram TTS timed out after ${this.options.timeoutMs} ms`)
			throw new TtsError('network', `Deepgram TTS network error: ${(error as Error).message}`)
		}
		if (!response.ok) {
			const detail = (await response.text().catch(() => '')).slice(0, 200)
			throw new TtsError('http', `Deepgram TTS HTTP ${response.status}${detail ? `: ${detail}` : ''}`, response.status)
		}
		let bytes: Buffer
		try {
			bytes = Buffer.from(await response.arrayBuffer())
		} catch (error) {
			if (options.signal?.aborted) throw new TtsError('aborted', 'TTS request aborted')
			if (timeout.aborted) throw new TtsError('timeout', 'Deepgram TTS download timed out')
			throw new TtsError('network', `Deepgram TTS download failed: ${(error as Error).message}`)
		}
		return wavToPcm(bytes)
	}
}
