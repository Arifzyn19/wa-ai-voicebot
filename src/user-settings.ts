import type { MemoryManager } from './memory/manager.js'

export interface UserSettings {
	personality?: string
	voice?: string
	model?: string
}

/** Per-user overrides stored in memory preferences (requires MEMORY_ENABLED=true). */
export class UserSettingsService {
	constructor(private readonly memory?: MemoryManager) {}

	get(userId: string): UserSettings {
		return {
			personality: this.memory?.getPreference(userId, 'personality') || undefined,
			voice: this.memory?.getPreference(userId, 'voice') || undefined,
			model: this.memory?.getPreference(userId, 'model') || undefined
		}
	}

	set(userId: string, key: keyof UserSettings, value: string | undefined): void {
		if (!this.memory) throw new Error('Memory is disabled; set MEMORY_ENABLED=true for per-user settings')
		this.memory.setPreference(userId, key, value ?? '')
	}
}
