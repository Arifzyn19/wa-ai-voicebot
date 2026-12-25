export type LlmErrorCode = 'empty_text' | 'timeout' | 'http' | 'network' | 'parse' | 'config' | 'aborted'

export class LlmError extends Error {
	constructor(
		readonly code: LlmErrorCode,
		message: string,
		readonly status?: number
	) {
		super(message)
		this.name = 'LlmError'
	}
}

export type ChatRole = 'system' | 'developer' | 'user' | 'assistant'
export interface ChatMessage {
	role: ChatRole
	content: string
}

export interface LlmOptions {
	signal?: AbortSignal
	onDelta?: (delta: string) => void
	/** Per-turn personality override; must be accepted by the upstream provider. */
	model?: string
	temperature?: number
}

export interface LlmProvider {
	readonly name: string
	/** Streams assistant text deltas and resolves with the full response. */
	complete(messages: ChatMessage[], options?: LlmOptions): Promise<string>
}
