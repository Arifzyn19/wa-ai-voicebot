import type { ChatMessage } from '../ai/types.js'
import type { MemoryRecord, MemoryRepository } from '../storage/types.js'

export interface MemoryConfig {
	enabled: boolean
	dbPath: string
	retentionDays: number
	maxTurns: number
	/** Max chars of retrieved memory injected into the system prompt. */
	contextBudgetChars: number
}

export function memoryConfigFromEnv(env: NodeJS.ProcessEnv = process.env): MemoryConfig | undefined {
	if ((env.MEMORY_ENABLED ?? '').trim().toLowerCase() !== 'true') return undefined
	const retentionDays = Number(env.MEMORY_RETENTION_DAYS?.trim() || 30)
	if (!Number.isSafeInteger(retentionDays) || retentionDays < 1 || retentionDays > 3650) {
		throw new Error('MEMORY_RETENTION_DAYS must be between 1 and 3650')
	}
	const maxTurns = Number(env.MEMORY_MAX_TURNS?.trim() || 10)
	if (!Number.isSafeInteger(maxTurns) || maxTurns < 1 || maxTurns > 50) {
		throw new Error('MEMORY_MAX_TURNS must be between 1 and 50')
	}
	return {
		enabled: true,
		dbPath: env.MEMORY_DB_PATH?.trim() || 'data/memory.sqlite',
		retentionDays,
		maxTurns,
		contextBudgetChars: 1000
	}
}

/** Business logic for conversation history, user preferences and long-term memory; storage-agnostic. */
export class MemoryManager {
	constructor(
		private readonly repo: MemoryRepository,
		private readonly config: MemoryConfig
	) {}

	/** Seed a per-call context with recent persistent turns so conversations continue across calls. */
	seedContext(userId: string | undefined): ChatMessage[] {
		if (!userId) return []
		return this.repo.getRecentMessages(userId, this.config.maxTurns * 2).map(m => ({ role: m.role, content: m.text }))
	}

	recordTurn(userId: string | undefined, userText: string, assistantText: string): void {
		if (!userId) return
		const now = Date.now()
		for (const [role, text] of [['user', userText], ['assistant', assistantText]] as const) {
			const trimmed = text.trim().slice(0, 2000)
			if (trimmed) this.repo.saveMessage({ user_id: userId, role, text: trimmed, created_at: now })
		}
		this.pruneExpired()
	}

	/** Adds stored preferences and keyword-relevant long-term memories to the system prompt. */
	composeSystemPrompt(basePrompt: string, userId: string | undefined, userText: string): string {
		if (!userId) return basePrompt
		const prefs = ['name', 'language', 'voice', 'personality']
			.map(key => ({ key, value: this.repo.getPreference(userId, key) }))
			.filter((p): p is { key: string; value: string } => !!p.value)
		const memories = this.repo.searchMemories(userId, userText, 3)
		const lines = [
			...prefs.map(p => `Preferensi ${p.key}: ${p.value}`),
			...memories.map(m => `Ingatan (${m.kind}): ${m.text}`)
		]
		if (!lines.length) return basePrompt
		const addition = lines.join('\n').slice(0, this.config.contextBudgetChars)
		return `${basePrompt}\n\nKonteks pengguna (dari memori tersimpan):\n${addition}`
	}

	setPreference(userId: string, key: string, value: string): void {
		const safeKey = key.trim().toLowerCase()
		if (!/^[a-z0-9_]{1,32}$/.test(safeKey)) throw new Error('Invalid preference key')
		this.repo.setPreference(userId, safeKey, value.trim().slice(0, 500))
	}

	getPreference(userId: string, key: string): string | undefined {
		return this.repo.getPreference(userId, key)
	}

	listPreferences(userId: string): Record<string, string> {
		return this.repo.listPreferences(userId)
	}

	/** Human-readable summary for /memory: stored preferences + long-term notes. */
	summary(userId: string): string {
		const prefs = Object.entries(this.listPreferences(userId)).filter(([, v]) => v.trim())
		const memories = this.repo.searchMemories(userId, '', 10)
		const lines = [
			...prefs.map(([k, v]) => `${k}: ${v}`),
			...memories.map(m => `(${m.kind}) ${m.text}`)
		]
		return lines.length ? lines.join('\n').slice(0, 3500) : ''
	}

	/** Recent turns formatted for /history, oldest first. */
	history(userId: string, limit = 10): string[] {
		return this.repo.getRecentMessages(userId, limit).map(m => `${m.role === 'user' ? 'You' : 'AI'}: ${m.text.slice(0, 300)}`)
	}

	saveMemory(userId: string, text: string, kind: MemoryRecord['kind'] = 'note'): MemoryRecord {
		const trimmed = text.trim().slice(0, 1000)
		if (!trimmed) throw new Error('Empty memory text')
		return this.repo.saveMemory({ user_id: userId, kind, text: trimmed, created_at: Date.now() })
	}

	searchMemories(userId: string, query: string, limit = 5): MemoryRecord[] {
		return this.repo.searchMemories(userId, query, limit)
	}

	/** User-controlled deletion of all stored history, preferences and memories. */
	clearUser(userId: string): number {
		return this.repo.deleteAllUserData(userId)
	}

	pruneExpired(): { messages: number; memories: number } {
		return this.repo.pruneOlderThan(Date.now() - this.config.retentionDays * 86_400_000)
	}

	get retentionDays(): number {
		return this.config.retentionDays
	}

	close(): void {
		this.repo.close()
	}
}
