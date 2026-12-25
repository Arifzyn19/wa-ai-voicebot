import { OpenAICompatibleTts } from './providers/openai-compatible.js'
import { DeepgramTts } from './providers/deepgram.js'
import { TtsError, type SynthesisOptions, type TtsProvider } from './types.js'

export interface TtsEnvConfig {
	provider: 'openai-compatible' | 'deepgram'
	apiKey: string
	baseUrl: string
	model: string
	voice: string
	speed?: number
	timeoutMs: number
	maxChars: number
}

/** Validates TTS configuration from environment; undefined means TTS is not enabled. */
export function ttsConfigFromEnv(env: NodeJS.ProcessEnv = process.env): TtsEnvConfig | undefined {
	const provider = (env.TTS_PROVIDER ?? '').trim()
	if (!provider) return undefined
	if (provider !== 'openai-compatible' && provider !== 'deepgram') throw new TtsError('config', `Unknown TTS_PROVIDER: ${provider}`)
	const timeoutMs = Number(env.TTS_TIMEOUT_MS?.trim() || 15_000)
	if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 500 || timeoutMs > 120_000) {
		throw new TtsError('config', 'TTS_TIMEOUT_MS must be between 500 and 120000')
	}
	const speed = env.TTS_SPEED?.trim() ? Number(env.TTS_SPEED) : undefined
	if (speed !== undefined && (!Number.isFinite(speed) || speed < 0.25 || speed > 4)) {
		throw new TtsError('config', 'TTS_SPEED must be between 0.25 and 4')
	}
	const maxChars = Number(env.TTS_MAX_CHARS?.trim() || 1_000)
	if (!Number.isSafeInteger(maxChars) || maxChars < 50 || maxChars > 4_096) {
		throw new TtsError('config', 'TTS_MAX_CHARS must be between 50 and 4096')
	}
	const isDeepgram = provider === 'deepgram'
	return {
		provider,
		apiKey: isDeepgram
			? env.DEEPGRAM_API_KEY?.trim() || env.STT_API_KEY?.trim() || env.TTS_API_KEY?.trim() || ''
			: env.TTS_API_KEY?.trim() || '',
		baseUrl: env.TTS_BASE_URL?.trim() || (isDeepgram ? 'https://api.deepgram.com/v1' : 'https://api.openai.com/v1'),
		model: env.TTS_MODEL?.trim() || (isDeepgram ? 'aura-2-thalia-en' : 'gpt-4o-mini-tts'),
		voice: env.TTS_VOICE?.trim() || (isDeepgram ? 'aura-2-thalia-en' : 'alloy'),
		speed,
		timeoutMs,
		maxChars
	}
}

export function createTtsProvider(config: TtsEnvConfig, fetchImpl?: typeof fetch): TtsProvider {
	switch (config.provider) {
		case 'deepgram':
			return new DeepgramTts({
				apiKey: config.apiKey,
				baseUrl: config.baseUrl,
				model: config.model,
				timeoutMs: config.timeoutMs,
				fetchImpl
			})
		case 'openai-compatible':
			return new OpenAICompatibleTts({
				apiKey: config.apiKey,
				baseUrl: config.baseUrl,
				model: config.model,
				voice: config.voice,
				speed: config.speed,
				timeoutMs: config.timeoutMs,
				fetchImpl
			})
		default:
			throw new TtsError('config', `Unknown TTS_PROVIDER: ${config.provider}`)
	}
}

/** Provider wrapper: text length validation and safe, isolated errors. */
export class TtsManager {
	constructor(
		readonly provider: TtsProvider,
		private readonly maxChars = 1_000,
		private readonly log: (message: string) => void = console.log
	) {}

	async synthesize(text: string, options: SynthesisOptions = {}): Promise<Buffer> {
		const trimmed = text.trim()
		if (!trimmed) throw new TtsError('empty_text', 'Empty TTS text')
		if (trimmed.length > this.maxChars) {
			throw new TtsError('text_too_long', `TTS text exceeds ${this.maxChars} chars`)
		}
		const pcm = await this.provider.synthesize(trimmed, options)
		this.log(`TTS ${this.provider.name}: ${pcm.length} PCM bytes`)
		return pcm
	}
}
