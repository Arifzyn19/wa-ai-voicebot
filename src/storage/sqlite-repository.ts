import { chmodSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { MemoryRecord, MemoryRepository, MessageRecord } from './types.js'

/** SQLite implementation via Node's built-in node:sqlite (Node >= 22.5). Stores text only, never audio. */
export class SqliteMemoryRepository implements MemoryRepository {
	private readonly db: DatabaseSync

	constructor(path: string) {
		if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
		this.db = new DatabaseSync(path)
		if (path !== ':memory:') chmodSync(path, 0o600)
		this.db.exec('PRAGMA journal_mode = WAL')
		this.db.exec(`
			CREATE TABLE IF NOT EXISTS messages (
				id INTEGER PRIMARY KEY AUTOINCREMENT,
				user_id TEXT NOT NULL,
				role TEXT NOT NULL CHECK(role IN ('user','assistant')),
				text TEXT NOT NULL,
				created_at INTEGER NOT NULL
			);
			CREATE INDEX IF NOT EXISTS idx_messages_user_time ON messages(user_id, created_at DESC);
			CREATE TABLE IF NOT EXISTS preferences (
				user_id TEXT NOT NULL,
				key TEXT NOT NULL,
				value TEXT NOT NULL,
				PRIMARY KEY (user_id, key)
			);
			CREATE TABLE IF NOT EXISTS memories (
				id INTEGER PRIMARY KEY AUTOINCREMENT,
				user_id TEXT NOT NULL,
				kind TEXT NOT NULL CHECK(kind IN ('fact','preference','note')),
				text TEXT NOT NULL,
				created_at INTEGER NOT NULL
			);
			CREATE INDEX IF NOT EXISTS idx_memories_user_time ON memories(user_id, created_at DESC);
		`)
	}

	saveMessage(record: MessageRecord): void {
		this.db.prepare('INSERT INTO messages (user_id, role, text, created_at) VALUES (?, ?, ?, ?)')
			.run(record.user_id, record.role, record.text, record.created_at)
	}

	getRecentMessages(userId: string, limit: number): MessageRecord[] {
		const rows = this.db.prepare(
			'SELECT id, user_id, role, text, created_at FROM messages WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT ?'
		).all(userId, limit) as unknown as Array<Record<string, unknown>>
		return rows.reverse().map(r => ({
			id: Number(r.id), user_id: String(r.user_id), role: r.role as 'user' | 'assistant',
			text: String(r.text), created_at: Number(r.created_at)
		}))
	}

	getPreference(userId: string, key: string): string | undefined {
		const row = this.db.prepare('SELECT value FROM preferences WHERE user_id = ? AND key = ?')
			.get(userId, key) as unknown as { value?: string } | undefined
		return row?.value
	}

	listPreferences(userId: string): Record<string, string> {
		const rows = this.db.prepare('SELECT key, value FROM preferences WHERE user_id = ? ORDER BY key').all(userId) as unknown as Array<{ key: string; value: string }>
		const out: Record<string, string> = {}
		for (const row of rows) out[String(row.key)] = String(row.value)
		return out
	}

	setPreference(userId: string, key: string, value: string): void {
		this.db.prepare('INSERT INTO preferences (user_id, key, value) VALUES (?, ?, ?) ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value')
			.run(userId, key, value)
	}

	deletePreferences(userId: string): number {
		return Number(this.db.prepare('DELETE FROM preferences WHERE user_id = ?').run(userId).changes)
	}

	saveMemory(record: MemoryRecord): MemoryRecord {
		const createdAt = record.created_at ?? Date.now()
		const result = this.db.prepare('INSERT INTO memories (user_id, kind, text, created_at) VALUES (?, ?, ?, ?)')
			.run(record.user_id, record.kind, record.text, createdAt)
		return { ...record, id: Number(result.lastInsertRowid), created_at: createdAt }
	}

	searchMemories(userId: string, query: string, limit: number): MemoryRecord[] {
		const terms = query.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(t => t.length >= 3)
		const rows = this.db.prepare('SELECT id, user_id, kind, text, created_at FROM memories WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 200')
			.all(userId) as unknown as Array<Record<string, unknown>>
		const memories: MemoryRecord[] = rows.map(r => ({
			id: Number(r.id), user_id: String(r.user_id), kind: r.kind as MemoryRecord['kind'],
			text: String(r.text), created_at: Number(r.created_at)
		}))
		if (!terms.length) return memories.slice(0, limit)
		return memories
			.map(m => ({ m, score: terms.filter(t => m.text.toLowerCase().includes(t)).length }))
			.filter(x => x.score > 0)
			.sort((a, b) => b.score - a.score || b.m.created_at - a.m.created_at)
			.slice(0, limit)
			.map(x => x.m)
	}

	deleteMemories(userId: string): number {
		return Number(this.db.prepare('DELETE FROM memories WHERE user_id = ?').run(userId).changes)
	}

	deleteAllUserData(userId: string): number {
		const messages = Number(this.db.prepare('DELETE FROM messages WHERE user_id = ?').run(userId).changes)
		const preferences = this.deletePreferences(userId)
		const memories = this.deleteMemories(userId)
		return messages + preferences + memories
	}

	pruneOlderThan(cutoff: number): { messages: number; memories: number } {
		const messages = Number(this.db.prepare('DELETE FROM messages WHERE created_at < ?').run(cutoff).changes)
		const memories = Number(this.db.prepare('DELETE FROM memories WHERE created_at < ?').run(cutoff).changes)
		return { messages, memories }
	}

	close(): void {
		this.db.close()
	}
}
