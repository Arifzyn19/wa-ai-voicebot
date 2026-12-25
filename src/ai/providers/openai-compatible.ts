import { LlmError, type ChatMessage, type LlmOptions, type LlmProvider } from '../types.js'

export interface OpenAICompatibleLlmOptions {
	apiKey: string
	baseUrl: string
	model: string
	temperature?: number
	maxCompletionTokens?: number
	timeoutMs: number
	fetchImpl?: typeof fetch
}

/** OpenAI-compatible /chat/completions provider with SSE streaming. */
export class OpenAICompatibleLlm implements LlmProvider {
	readonly name = 'openai-compatible'
	private readonly fetchImpl: typeof fetch

	constructor(private readonly options: OpenAICompatibleLlmOptions) {
		if (!options.apiKey) throw new LlmError('config', 'LLM_API_KEY is required')
		if (!options.model) throw new LlmError('config', 'LLM_MODEL is required')
		if (!Number.isSafeInteger(options.timeoutMs) || options.timeoutMs < 500) {
			throw new LlmError('config', 'LLM_TIMEOUT_MS must be >= 500')
		}
		this.fetchImpl = options.fetchImpl ?? fetch
	}

	async complete(messages: ChatMessage[], options: LlmOptions = {}): Promise<string> {
		if (!messages.length) throw new LlmError('config', 'No messages to send')
		if (options.signal?.aborted) throw new LlmError('aborted', 'LLM request aborted')
		const body: Record<string, unknown> = { model: options.model ?? this.options.model, messages, stream: true }
		const temperature = options.temperature ?? this.options.temperature
		if (temperature !== undefined) body.temperature = temperature
		if (this.options.maxCompletionTokens !== undefined) body.max_completion_tokens = this.options.maxCompletionTokens

		const timeout = AbortSignal.timeout(this.options.timeoutMs)
		const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout
		const url = `${this.options.baseUrl.replace(/\/$/, '')}/chat/completions`
		let response: Response | undefined
		for (let attempt = 0; attempt < 2; attempt++) {
			try {
				response = await this.fetchImpl(url, {
					method: 'POST',
					headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.options.apiKey}` },
					body: JSON.stringify(body),
					signal
				})
			} catch (error) {
				if (options.signal?.aborted || (signal.aborted && !timeout.aborted)) throw new LlmError('aborted', 'LLM request aborted')
				if (timeout.aborted) throw new LlmError('timeout', `LLM timed out after ${this.options.timeoutMs} ms`)
				throw new LlmError('network', `LLM network error: ${(error as Error).message}`)
			}
			if (response.ok) break
			if (attempt === 0 && [429, 502, 503, 504].includes(response.status)) {
				await response.text().catch(() => '')
				await new Promise<void>(resolve => setTimeout(resolve, 400))
				if (signal.aborted) throw new LlmError('aborted', 'LLM request aborted')
				continue
			}
			break
		}
		if (!response) throw new LlmError('network', 'LLM returned no response')
		if (!response.ok) {
			const detail = (await response.text().catch(() => '')).slice(0, 200)
			throw new LlmError('http', `LLM HTTP ${response.status}${detail ? `: ${detail}` : ''}`, response.status)
		}
		if (!response.body) throw new LlmError('parse', 'LLM stream has no body')
		return this.readStream(response, options.onDelta, timeout)
	}

	private async readStream(response: Response, onDelta?: (delta: string) => void, timeout?: AbortSignal): Promise<string> {
		const reader = response.body!.getReader()
		const decoder = new TextDecoder()
		let buffer = ''
		let full = ''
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
					if (!payload || payload === '[DONE]') continue
					let event: {
						error?: { message?: string }
						choices?: Array<{ delta?: { content?: string | null } }>
					}
					try {
						event = JSON.parse(payload) as typeof event
					} catch {
						throw new LlmError('parse', 'LLM stream sent invalid JSON')
					}
					if (event.error) throw new LlmError('http', `LLM stream error: ${event.error.message ?? 'unknown'}`)
					const content = event.choices?.[0]?.delta?.content
					if (typeof content === 'string' && content) {
						full += content
						onDelta?.(content)
					}
				}
			}
		} catch (error) {
			if (error instanceof LlmError) throw error
			if (timeout?.aborted) throw new LlmError('timeout', 'LLM stream timed out')
			throw new LlmError('network', `LLM stream failed: ${(error as Error).message}`)
		}
		return full.trim()
	}
}
