import assert from 'node:assert/strict'
import test from 'node:test'
import { MemoryManager } from '../src/memory/manager.js'
import { SqliteMemoryRepository } from '../src/storage/sqlite-repository.js'
import { UserSettingsService } from '../src/user-settings.js'

const config = { enabled: true, dbPath: ':memory:', retentionDays: 30, maxTurns: 5, contextBudgetChars: 1000 }

test('UserSettingsService stores, reads, clears and isolates per-user overrides', () => {
	const memory = new MemoryManager(new SqliteMemoryRepository(':memory:'), config)
	try {
		const settings = new UserSettingsService(memory)
		assert.deepEqual(settings.get('14155550123'), { personality: undefined, voice: undefined, model: undefined })
		settings.set('14155550123', 'personality', 'casual')
		settings.set('14155550123', 'voice', 'flux-fitri-id')
		settings.set('14155550123', 'model', 'gemini-3.1-flash-lite')
		assert.deepEqual(settings.get('14155550123'), { personality: 'casual', voice: 'flux-fitri-id', model: 'gemini-3.1-flash-lite' })
		assert.deepEqual(settings.get('99999999999'), { personality: undefined, voice: undefined, model: undefined })
		settings.set('14155550123', 'model', undefined)
		assert.equal(settings.get('14155550123').model, undefined)
		assert.match(memory.summary('14155550123'), /personality: casual/)
		assert.throws(() => new UserSettingsService(undefined).set('14155550123', 'voice', 'x'), /Memory is disabled/)
	} finally {
		memory.close()
	}
})
