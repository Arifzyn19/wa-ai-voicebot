import { OpenAICompatibleStt } from './providers/openai-compatible.js'
import { DeepgramStt } from './providers/deepgram.js'
import { SttError, type TranscribeOptions, type TranscriptionProvider } from './types.js'

export interface SttManagerOptions {
	provider: TranscriptionProvider
	/** Max PCM bytes sent per utterance (30 s @ 16 kHz mono s16le). */
	maxBytes?: number
	language?: string
	/** Whether to log transcript text; off by default to avoid storing user speech. */
	logText?: boolean
	log?: (message: string) => void
}

export interface SttEnvConfig {
	provider: 'openai-compatible' | 'deepgram'
	apiKey: string
	baseUrl: string
	model: string
	language?: string
	timeoutMs: number
	streaming: boolean
	prompt?: string
}

const DEFAULT_MAX_BYTES = 16_000 * 2 * 30

/** Validates STT configuration from environment; undefined means STT is not enabled. */
export function sttConfigFromEnv(env: NodeJS.ProcessEnv = process.env): SttEnvConfig | undefined {
	const provider = (env.STT_PROVIDER ?? '').trim()
	if (!provider) return undefined
	if (provider !== 'openai-compatible' && provider !== 'deepgram') {
		throw new SttError('config', `Unknown STT_PROVIDER: ${provider}`)
	}
	const timeoutMs = Number(env.STT_TIMEOUT_MS?.trim() || 15_000)
	if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 500 || timeoutMs > 120_000) {
		throw new SttError('config', 'STT_TIMEOUT_MS must be between 500 and 120000')
	}
	const isDeepgram = provider === 'deepgram'
	return {
		provider,
		apiKey: (env.STT_API_KEY?.trim() || (isDeepgram ? env.DEEPGRAM_API_KEY?.trim() : '') || ''),
		baseUrl: env.STT_BASE_URL?.trim() || (isDeepgram ? 'https://api.deepgram.com/v1' : 'https://api.openai.com/v1'),
		model: env.STT_MODEL?.trim() || (isDeepgram ? 'nova-3' : 'gpt-4o-mini-transcribe'),
		language: env.STT_LANGUAGE?.trim() || undefined,
		timeoutMs,
		streaming: !isDeepgram && (env.STT_STREAMING ?? 'false').trim().toLowerCase() === 'true',
		prompt: env.STT_PROMPT?.trim() || undefined
	}
}

export function createSttProvider(config: SttEnvConfig, fetchImpl?: typeof fetch): TranscriptionProvider {
	switch (config.provider) {
		case 'deepgram':
			return new DeepgramStt({
				apiKey: config.apiKey,
				baseUrl: config.baseUrl,
				model: config.model,
				language: config.language,
				prompt: config.prompt,
				timeoutMs: config.timeoutMs,
				fetchImpl
			})
		case 'openai-compatible':
			return new OpenAICompatibleStt({
				apiKey: config.apiKey,
				baseUrl: config.baseUrl,
				model: config.model,
				language: config.language,
				prompt: config.prompt,
				timeoutMs: config.timeoutMs,
				streaming: config.streaming,
				fetchImpl
			})
		default:
			throw new SttError('config', `Unknown STT_PROVIDER: ${config.provider}`)
	}
}

/** Wraps any STT provider with input validation and safe, isolated errors. */
export class SttManager {
	readonly provider: TranscriptionProvider
	private readonly maxBytes: number
	private readonly language?: string
	private readonly logText: boolean
	private readonly log: (message: string) => void

	constructor(options: SttManagerOptions) {
		this.provider = options.provider
		this.maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES
		this.language = options.language
		this.logText = options.logText ?? false
		this.log = options.log ?? console.log
	}

	async transcribe(pcm: Buffer, options: TranscribeOptions = {}): Promise<string> {
		if (!pcm.length) throw new SttError('empty_audio', 'Empty PCM audio')
		if (pcm.length > this.maxBytes) {
			throw new SttError('config', `Audio too large for STT: ${pcm.length} > ${this.maxBytes} bytes`)
		}
		const text = await this.provider.transcribe(pcm, { ...options, language: options.language ?? this.language })
		this.log(`STT ${this.provider.name}: ${text.length} chars${this.logText && text ? ` | ${text}` : ''}`)
		return text
	}
}
