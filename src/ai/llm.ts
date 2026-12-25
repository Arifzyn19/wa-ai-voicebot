import { OpenAICompatibleLlm } from './providers/openai-compatible.js'
import { LlmError, type ChatMessage, type LlmOptions, type LlmProvider } from './types.js'

export interface LlmEnvConfig {
	provider: string
	apiKey: string
	baseUrl: string
	model: string
	temperature?: number
	maxCompletionTokens?: number
	timeoutMs: number
	systemPrompt: string
}

export const DEFAULT_SYSTEM_PROMPT =
	'Kamu adalah asisten AI pada panggilan suara WhatsApp. Jawab singkat, natural, dan cocok untuk didengarkan. ' +
	'Bila ditanya, sampaikan dengan jelas bahwa kamu adalah AI. Jangan mengaku sebagai manusia.'

/** Validates LLM configuration from environment; undefined means LLM is not enabled. */
export function llmConfigFromEnv(env: NodeJS.ProcessEnv = process.env): LlmEnvConfig | undefined {
	const provider = (env.LLM_PROVIDER ?? '').trim()
	if (!provider) return undefined
	if (provider !== 'openai-compatible') throw new LlmError('config', `Unknown LLM_PROVIDER: ${provider}`)
	const timeoutMs = Number(env.LLM_TIMEOUT_MS?.trim() || 20_000)
	if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 500 || timeoutMs > 120_000) {
		throw new LlmError('config', 'LLM_TIMEOUT_MS must be between 500 and 120000')
	}
	const temperature = env.LLM_TEMPERATURE ? Number(env.LLM_TEMPERATURE) : undefined
	if (temperature !== undefined && (!Number.isFinite(temperature) || temperature < 0 || temperature > 2)) {
		throw new LlmError('config', 'LLM_TEMPERATURE must be between 0 and 2')
	}
	const maxCompletionTokens = env.LLM_MAX_COMPLETION_TOKENS ? Number(env.LLM_MAX_COMPLETION_TOKENS) : undefined
	if (maxCompletionTokens !== undefined && (!Number.isSafeInteger(maxCompletionTokens) || maxCompletionTokens < 1)) {
		throw new LlmError('config', 'LLM_MAX_COMPLETION_TOKENS must be a positive integer')
	}
	return {
		provider,
		apiKey: env.LLM_API_KEY?.trim() || '',
		baseUrl: env.LLM_BASE_URL?.trim() || 'https://api.openai.com/v1',
		model: env.LLM_MODEL?.trim() || 'gpt-4o-mini',
		temperature,
		maxCompletionTokens,
		timeoutMs,
		systemPrompt: env.LLM_SYSTEM_PROMPT?.trim() || DEFAULT_SYSTEM_PROMPT
	}
}

export function createLlmProvider(config: LlmEnvConfig, fetchImpl?: typeof fetch): LlmProvider {
	switch (config.provider) {
		case 'openai-compatible':
			return new OpenAICompatibleLlm({
				apiKey: config.apiKey,
				baseUrl: config.baseUrl,
				model: config.model,
				temperature: config.temperature,
				maxCompletionTokens: config.maxCompletionTokens,
				timeoutMs: config.timeoutMs,
				fetchImpl
			})
		default:
			throw new LlmError('config', `Unknown LLM_PROVIDER: ${config.provider}`)
	}
}

/** Provider wrapper: validates input, logs char count only, isolates provider errors. */
export class LlmManager {
	constructor(
		readonly provider: LlmProvider,
		private readonly log: (message: string) => void = console.log
	) {}

	async complete(messages: ChatMessage[], options: LlmOptions = {}): Promise<string> {
		const last = messages.at(-1)
		if (!last?.content.trim()) throw new LlmError('empty_text', 'Empty prompt')
		const text = await this.provider.complete(messages, options)
		this.log(`LLM ${this.provider.name}: ${text.length} chars`)
		return text
	}
}
