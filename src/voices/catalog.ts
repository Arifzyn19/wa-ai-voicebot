import type { VoiceDefinition } from './types.js'

/**
 * Only real voices verified from Deepgram `/v2/models`, Deepgram Aura docs,
 * and OpenAI `/v1/audio/speech` docs. Do not add fictional IDs.
 */
export const VOICE_CATALOG: readonly VoiceDefinition[] = [
	// Deepgram Flux — Bahasa Indonesia (verified live via /v2/models)
	{ voice_id: 'flux-dewi-id', provider: 'deepgram', display_name: 'Dewi (Flux)', language: 'id', gender_label: 'Female', description: 'Indonesian, Young Adult — clear, polite, energetic (Early Access)', default_speed: 1, supported_features: [] },
	{ voice_id: 'flux-fajar-id', provider: 'deepgram', display_name: 'Fajar (Flux)', language: 'id', gender_label: 'Male', description: 'Indonesian, Adult — clear, calm, patient (Early Access)', default_speed: 1, supported_features: [] },
	{ voice_id: 'flux-fitri-id', provider: 'deepgram', display_name: 'Fitri (Flux)', language: 'id', gender_label: 'Female', description: 'Indonesian, Young Adult — smooth, approachable, clear (Early Access)', default_speed: 1, supported_features: [] },
	{ voice_id: 'flux-rizky-id', provider: 'deepgram', display_name: 'Rizky (Flux)', language: 'id', gender_label: 'Male', description: 'Indonesian, Adult — clear, calm, engaging (Early Access)', default_speed: 1, supported_features: [] },
	{ voice_id: 'flux-teguh-id', provider: 'deepgram', display_name: 'Teguh (Flux)', language: 'id', gender_label: 'Male', description: 'Indonesian, Adult — deep, clear, calm (Early Access)', default_speed: 1, supported_features: [] },
	// Deepgram Aura — English (documented models on /v1/speak)
	{ voice_id: 'aura-2-thalia-en', provider: 'deepgram', display_name: 'Thalia (Aura-2)', language: 'en', description: 'Aura-2 English voice', default_speed: 1, supported_features: [] },
	{ voice_id: 'aura-2-asteria-en', provider: 'deepgram', display_name: 'Asteria (Aura-2)', language: 'en', description: 'Aura-2 English voice', default_speed: 1, supported_features: [] },
	{ voice_id: 'aura-2-luna-en', provider: 'deepgram', display_name: 'Luna (Aura-2)', language: 'en', description: 'Aura-2 English voice', default_speed: 1, supported_features: [] },
	{ voice_id: 'aura-2-orion-en', provider: 'deepgram', display_name: 'Orion (Aura-2)', language: 'en', description: 'Aura-2 English voice', default_speed: 1, supported_features: [] },
	// OpenAI-compatible /v1/audio/speech built-in voices
	{ voice_id: 'alloy', provider: 'openai-compatible', display_name: 'Alloy', language: 'en', default_speed: 1, supported_features: ['speed'] },
	{ voice_id: 'ash', provider: 'openai-compatible', display_name: 'Ash', language: 'en', default_speed: 1, supported_features: ['speed'] },
	{ voice_id: 'coral', provider: 'openai-compatible', display_name: 'Coral', language: 'en', default_speed: 1, supported_features: ['speed'] },
	{ voice_id: 'echo', provider: 'openai-compatible', display_name: 'Echo', language: 'en', default_speed: 1, supported_features: ['speed'] },
	{ voice_id: 'nova', provider: 'openai-compatible', display_name: 'Nova', language: 'en', default_speed: 1, supported_features: ['speed'] },
	{ voice_id: 'onyx', provider: 'openai-compatible', display_name: 'Onyx', language: 'en', default_speed: 1, supported_features: ['speed'] },
	{ voice_id: 'sage', provider: 'openai-compatible', display_name: 'Sage', language: 'en', default_speed: 1, supported_features: ['speed'] },
	{ voice_id: 'shimmer', provider: 'openai-compatible', display_name: 'Shimmer', language: 'en', default_speed: 1, supported_features: ['speed'] }
]
