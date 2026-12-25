export type TtsErrorCode = 'empty_text' | 'text_too_long' | 'timeout' | 'http' | 'network' | 'parse' | 'config' | 'aborted' | 'audio_format'

export class TtsError extends Error {
	constructor(
		readonly code: TtsErrorCode,
		message: string,
		readonly status?: number
	) {
		super(message)
		this.name = 'TtsError'
	}
}

export interface SynthesisOptions {
	voice?: string
	speed?: number
	signal?: AbortSignal
}

export interface TtsProvider {
	readonly name: string
	/** Returns raw s16le, mono, 16 kHz PCM. */
	synthesize(text: string, options?: SynthesisOptions): Promise<Buffer>
}
