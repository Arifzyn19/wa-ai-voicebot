export interface MessageRecord {
	id?: number
	user_id: string
	role: 'user' | 'assistant'
	text: string
	created_at: number
}

export interface MemoryRecord {
	id?: number
	user_id: string
	kind: 'fact' | 'preference' | 'note'
	text: string
	created_at: number
}

/** Storage abstraction so SQLite can be swapped for PostgreSQL without touching MemoryManager. */
export interface MemoryRepository {
	saveMessage(record: MessageRecord): void
	getRecentMessages(userId: string, limit: number): MessageRecord[]
	getPreference(userId: string, key: string): string | undefined
	listPreferences(userId: string): Record<string, string>
	setPreference(userId: string, key: string, value: string): void
	deletePreferences(userId: string): number
	saveMemory(record: MemoryRecord): MemoryRecord
	searchMemories(userId: string, query: string, limit: number): MemoryRecord[]
	deleteMemories(userId: string): number
	/** Deletes every record belonging to a user (history, preferences, long-term memory). */
	deleteAllUserData(userId: string): number
	/** Deletes messages and memories older than cutoff timestamp (ms). */
	pruneOlderThan(cutoff: number): { messages: number; memories: number }
	close(): void
}
