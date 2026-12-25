import { VOICE_CATALOG } from './catalog.js'
import type { ResolvedVoice, VoiceDefinition, VoiceProviderId } from './types.js'

/** Validates voice selection against the active TTS provider; no fallback to invented voices. */
export class VoiceManager {
	private readonly byId = new Map<string, VoiceDefinition>()

	constructor(catalog: readonly VoiceDefinition[] = VOICE_CATALOG) {
		for (const voice of catalog) {
			if (this.byId.has(voice.voice_id)) throw new Error(`Duplicate voice_id: ${voice.voice_id}`)
			this.byId.set(voice.voice_id, voice)
		}
	}

	list(provider?: VoiceProviderId): VoiceDefinition[] {
		return [...this.byId.values()].filter(v => !provider || v.provider === provider)
	}

	get(voiceId: string): VoiceDefinition | undefined {
		return this.byId.get(voiceId)
	}

	/** Resolves a voice for the running TTS provider, throwing if unavailable. */
	resolve(voiceId: string, provider: VoiceProviderId, speedOverride?: number): ResolvedVoice {
		const voice = this.byId.get(voiceId)
		if (!voice) throw new Error(`Unknown voice_id: ${voiceId}`)
		if (voice.provider !== provider) {
			throw new Error(`Voice ${voiceId} belongs to ${voice.provider}, not ${provider}`)
		}
		return {
			voice: voice.voice_id,
			provider,
			speed: speedOverride ?? voice.default_speed
		}
	}
}
