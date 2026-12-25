import type { ChatMessage, ChatRole } from './types.js'

export interface ContextOptions {
	systemPrompt: string
	/** Max conversation turns (one user + one assistant = 2 messages per turn). */
	maxTurns?: number
	/** Max total characters of history (excluding system prompt). */
	maxChars?: number
	/** Prior turns (e.g. loaded from persistent memory) to seed the rolling window. */
	initialHistory?: ChatMessage[]
}

/** Rolling per-call conversation context; always keeps the system prompt first. */
export class ConversationContext {
	private readonly history: ChatMessage[] = []
	private readonly maxTurns: number
	private readonly maxChars: number

	constructor(private readonly options: ContextOptions) {
		this.maxTurns = options.maxTurns ?? 10
		this.maxChars = options.maxChars ?? 8_000
		for (const m of options.initialHistory ?? []) {
			if (m.role === 'user' || m.role === 'assistant') this.add(m.role, m.content)
		}
	}

	/** Replaces the system prompt (e.g. to inject stored user memory for this turn). */
	setSystemPrompt(prompt: string): void {
		this.options.systemPrompt = prompt
	}

	add(role: Exclude<ChatRole, 'system' | 'developer'>, content: string): void {
		if (!content.trim()) return
		this.history.push({ role, content: content.slice(0, this.maxChars) })
		while (this.history.length > this.maxTurns * 2) this.history.shift()
		while (this.history.length > 1 && this.charCount() > this.maxChars) this.history.shift()
	}

	messages(): ChatMessage[] {
		return [{ role: 'system', content: this.options.systemPrompt }, ...this.history]
	}

	get turnCount(): number {
		return Math.ceil(this.history.length / 2)
	}

	private charCount(): number {
		return this.history.reduce((sum, m) => sum + m.content.length, 0)
	}
}
