export type VoiceProviderId = 'deepgram' | 'openai-compatible'

export type VoiceFeature = 'speed' | 'streaming' | 'multilingual'

/** Catalog entry: only voices actually offered by implemented providers. */
export interface VoiceDefinition {
	voice_id: string
	provider: VoiceProviderId
	display_name: string
	language: string
	gender_label?: string
	description?: string
	default_speed: number
	supported_features: VoiceFeature[]
}

export interface ResolvedVoice {
	/** Value passed to TTS as `options.voice`. */
	voice: string
	speed?: number
	provider: VoiceProviderId
}
