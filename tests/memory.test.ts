import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { MemoryManager, memoryConfigFromEnv } from '../src/memory/manager.js'
import { SqliteMemoryRepository } from '../src/storage/sqlite-repository.js'

const config = { enabled: true, dbPath: ':memory:', retentionDays: 30, maxTurns: 3, contextBudgetChars: 1000 }

test('memoryConfigFromEnv validates and stays off by default', () => {
	assert.equal(memoryConfigFromEnv({}), undefined)
	assert.equal(memoryConfigFromEnv({ MEMORY_ENABLED: '' }), undefined)
	const cfg = memoryConfigFromEnv({ MEMORY_ENABLED: 'true' })!
	assert.equal(cfg.dbPath, 'data/memory.sqlite')
	assert.equal(cfg.maxTurns, 10)
	assert.throws(() => memoryConfigFromEnv({ MEMORY_ENABLED: 'true', MEMORY_RETENTION_DAYS: '0' }), /MEMORY_RETENTION_DAYS/)
	assert.throws(() => memoryConfigFromEnv({ MEMORY_ENABLED: 'true', MEMORY_MAX_TURNS: '99' }), /MEMORY_MAX_TURNS/)
})

test('conversation history persists per user across calls and respects maxTurns', () => {
	const memory = new MemoryManager(new SqliteMemoryRepository(':memory:'), config)
	try {
		for (let i = 0; i < 5; i++) memory.recordTurn('14155550123', `user ${i}`, `reply ${i}`)
		const seeded = memory.seedContext('14155550123')
		assert.equal(seeded.length, 6, 'maxTurns=3 → 6 messages')
		assert.equal(seeded[0]!.content, 'user 2')
		assert.equal(seeded.at(-1)!.content, 'reply 4')
		assert.deepEqual(memory.seedContext('99999999999'), [], 'users are isolated')
		assert.deepEqual(memory.seedContext(undefined), [])
	} finally {
		memory.close()
	}
})

test('preferences and long-term memories are injected into system prompt and deletable', () => {
	const memory = new MemoryManager(new SqliteMemoryRepository(':memory:'), config)
	try {
		const base = 'Kamu AI.'
		assert.equal(memory.composeSystemPrompt(base, '14155550123', 'halo'), base)
		memory.setPreference('14155550123', 'name', 'Arif')
		memory.saveMemory('14155550123', 'Suka kopi tanpa gula', 'fact')
		const prompt = memory.composeSystemPrompt(base, '14155550123', 'saya mau kopi')
		assert.match(prompt, /Preferensi name: Arif/)
		assert.match(prompt, /Ingatan \(fact\): Suka kopi tanpa gula/)
		assert.equal(memory.composeSystemPrompt(base, '99999999999', 'kopi'), base, 'no cross-user leak')
		assert.throws(() => memory.setPreference('14155550123', 'bad key!', 'x'), /Invalid preference key/)
		assert.equal(memory.getPreference('14155550123', 'name'), 'Arif')

		const removed = memory.clearUser('14155550123')
		assert.equal(removed, 2, 'one preference + one memory')
		assert.equal(memory.getPreference('14155550123', 'name'), undefined)
		assert.deepEqual(memory.searchMemories('14155550123', 'kopi'), [])
		assert.deepEqual(memory.seedContext('14155550123'), [])
	} finally {
		memory.close()
	}
})

test('retention prunes expired messages and memories; sqlite persists to file', async () => {
	const dir = await mkdtemp(join(tmpdir(), 'akane-memory-'))
	const path = join(dir, 'memory.sqlite')
	try {
		const repo = new SqliteMemoryRepository(path)
		const memory = new MemoryManager(repo, { ...config, dbPath: path })
		memory.recordTurn('14155550123', 'lama', 'jawaban lama')
		memory.saveMemory('14155550123', 'catatan lama', 'note')
		memory.close()

		const reopened = new MemoryManager(new SqliteMemoryRepository(path), { ...config, dbPath: path })
		assert.equal(reopened.seedContext('14155550123').length, 2, 'persisted to disk')
		const old = Date.now() - 40 * 86_400_000
		;(reopened as unknown as { repo: SqliteMemoryRepository }).repo['db'].prepare('UPDATE messages SET created_at = ?').run(old)
		;(reopened as unknown as { repo: SqliteMemoryRepository }).repo['db'].prepare('UPDATE memories SET created_at = ?').run(old)
		assert.deepEqual(reopened.pruneExpired(), { messages: 2, memories: 1 })
		assert.deepEqual(reopened.seedContext('14155550123'), [])
		reopened.close()
	} finally {
		await rm(dir, { recursive: true, force: true })
	}
})

test('memory stores no audio and truncates long text', () => {
	const memory = new MemoryManager(new SqliteMemoryRepository(':memory:'), config)
	try {
		memory.recordTurn('14155550123', 'x'.repeat(5000), 'y'.repeat(5000))
		const seeded = memory.seedContext('14155550123')
		assert.equal(seeded[0]!.content.length, 2000)
		assert.equal(seeded[1]!.content.length, 2000)
		const saved = memory.saveMemory('14155550123', 'z'.repeat(3000), 'note')
		assert.equal(saved.text.length, 1000)
	} finally {
		memory.close()
	}
})
