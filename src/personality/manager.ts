import { readFile } from 'node:fs/promises'
import { BUILTIN_PERSONALITIES } from './presets.js'
import { validatePersonality, type Personality } from './types.js'
import type { VoiceManager } from '../voices/manager.js'

export interface PersonalityEnvOptions {
	id?: string
	voiceId?: string
	customFile?: string
}

/** Loads built-in presets plus optional custom personalities from a JSON array file. */
export class PersonalityManager {
	private readonly byId = new Map<string, Personality>()
	private activeId: string

	constructor(private readonly voices: VoiceManager, options: PersonalityEnvOptions = {}) {
		for (const preset of BUILTIN_PERSONALITIES) this.byId.set(preset.id, preset)
		this.activeId = options.id ?? 'friendly'
		if (!this.byId.has(this.activeId)) {
			throw new Error(`Unknown PERSONALITY: ${this.activeId}`)
		}
		if (options.voiceId) {
			// Validated against catalog on first use against active TTS provider.
			if (!this.voices.get(options.voiceId)) throw new Error(`Unknown VOICE_ID: ${options.voiceId}`)
			this.byId.set(this.activeId, { ...this.byId.get(this.activeId)!, defaultVoiceId: options.voiceId })
		}
	}

	async loadCustomFile(path: string): Promise<number> {
		let data: unknown
		try {
			data = JSON.parse(await readFile(path, 'utf8'))
		} catch (error) {
			throw new Error(`Cannot load personalities file ${path}: ${(error as Error).message}`)
		}
		if (!Array.isArray(data)) throw new Error('Personalities file must contain a JSON array')
		let count = 0
		for (const item of data) {
			const personality = validatePersonality(item)
			if (!this.voices.get(personality.defaultVoiceId)) {
				throw new Error(`Custom personality ${personality.id} uses unknown voice_id ${personality.defaultVoiceId}`)
			}
			this.byId.set(personality.id, personality)
			count++
		}
		return count
	}

	list(): Personality[] {
		return [...this.byId.values()]
	}

	get(id: string): Personality | undefined {
		return this.byId.get(id)
	}

	get active(): Personality {
		return this.byId.get(this.activeId)!
	}

	setActive(id: string): Personality {
		const found = this.byId.get(id)
		if (!found) throw new Error(`Unknown personality: ${id}`)
		this.activeId = id
		return found
	}
}
