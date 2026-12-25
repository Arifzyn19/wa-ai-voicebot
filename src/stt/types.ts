export type SttErrorCode = 'empty_audio' | 'timeout' | 'http' | 'network' | 'parse' | 'config' | 'aborted'

export class SttError extends Error {
	constructor(
		readonly code: SttErrorCode,
		message: string,
		readonly status?: number
	) {
		super(message)
		this.name = 'SttError'
	}
}

export interface TranscribeOptions {
	/** ISO-639-1 language hint, when configured. */
	language?: string
	signal?: AbortSignal
	onPartial?: (text: string) => void
}

export interface TranscriptionProvider {
	readonly name: string
	/** True when this provider emits incremental partial transcripts. */
	readonly supportsStreaming: boolean
	transcribe(pcm: Buffer, options?: TranscribeOptions): Promise<string>
}
