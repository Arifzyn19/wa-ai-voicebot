export interface Personality {
	id: string
	name: string
	description: string
	systemPrompt: string
	speakingStyle: string
	language: string
	/** Must exist in the voice catalog for the active TTS provider. */
	defaultVoiceId: string
	temperature?: number
	/** Optional per-personality model override (must be supported by the configured LLM provider). */
	modelOverride?: string
}

/** Custom personality JSON validation; rejects unknown/malformed fields rather than silently ignoring. */
export function validatePersonality(input: unknown): Personality {
	if (!input || typeof input !== 'object') throw new Error('Personality must be an object')
	const p = input as Record<string, unknown>
	const str = (key: string) => {
		const value = p[key]
		if (typeof value !== 'string' || !value.trim()) throw new Error(`Personality.${key} must be a non-empty string`)
		return value.trim()
	}
	const temperature = p.temperature === undefined ? undefined : Number(p.temperature)
	if (temperature !== undefined && (!Number.isFinite(temperature) || temperature < 0 || temperature > 2)) {
		throw new Error('Personality.temperature must be between 0 and 2')
	}
	const modelOverride = p.modelOverride === undefined ? undefined : str('modelOverride')
	return {
		id: str('id'),
		name: str('name'),
		description: str('description'),
		systemPrompt: str('systemPrompt'),
		speakingStyle: str('speakingStyle'),
		language: str('language'),
		defaultVoiceId: str('defaultVoiceId'),
		temperature,
		modelOverride
	}
}
