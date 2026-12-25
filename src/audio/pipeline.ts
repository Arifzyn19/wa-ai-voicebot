import { FrameSplitter } from './frames.js'
import { Vad, type VadEvent, type VadOptions } from './vad.js'

export interface PipelineHooks {
	/** True while the bot is sending audio; a speechStart then means barge-in. */
	isBotSpeaking?: () => boolean
	/** Called once per interrupted utterance; must stop current AI playback. */
	interruptPlayback?: () => void
	onSpeechStart?: (startedAt: number) => void
	onUtterance?: (utterance: Omit<Utterance, 'type'>) => void
	onBargeIn?: (latencyMs: number) => void
}

export type Utterance = Extract<VadEvent, { type: 'utterance' }>

export interface PipelineMetrics {
	bytesReceived: number
	frames: number
	utterances: number
	bargeIns: number
	/** Detection latency from first voiced frame to barge-in/interrupt, ms. */
	bargeInLatencyMs: number[]
}

/** Incoming s16le PCM → frames → VAD → utterances + barge-in. Audio lives only in memory. */
export class AudioPipeline {
	private readonly splitter = new FrameSplitter()
	private readonly vad: Vad
	private bargedIn = false
	private readonly metrics: PipelineMetrics = { bytesReceived: 0, frames: 0, utterances: 0, bargeIns: 0, bargeInLatencyMs: [] }

	constructor(private readonly hooks: PipelineHooks = {}, vadOptions: VadOptions = {}) {
		this.vad = new Vad(vadOptions)
	}

	/** Feeds an arbitrary PCM chunk. Empty or tiny chunks are ignored safely. */
	push(chunk: Buffer, now: number = Date.now()): void {
		if (!chunk.length) return
		this.metrics.bytesReceived += chunk.length
		for (const frame of this.splitter.push(chunk)) this.processFrame(frame, now)
	}

	/** Closes any buffered audio at call end; never throws on empty input. */
	flush(now: number = Date.now()): void {
		const tail = this.splitter.flush()
		if (tail) this.processFrame(tail, now)
		this.vad.reset()
		this.bargedIn = false
	}

	/** Drops buffered input without emitting (e.g. on call teardown). */
	reset(): void {
		this.splitter.flush()
		this.vad.reset()
		this.bargedIn = false
	}

	get speaking(): boolean {
		return this.vad.isSpeaking
	}

	stats(): PipelineMetrics {
		return { ...this.metrics, bargeInLatencyMs: [...this.metrics.bargeInLatencyMs] }
	}

	private processFrame(frame: Int16Array, now: number): void {
		this.metrics.frames++
		for (const event of this.vad.push(frame, now)) {
			if (event.type === 'speechStart') {
				this.hooks.onSpeechStart?.(event.at)
				if (!this.bargedIn && this.hooks.isBotSpeaking?.()) {
					this.bargedIn = true
					this.metrics.bargeIns++
					const latency = Math.max(0, now - event.at)
					this.metrics.bargeInLatencyMs.push(latency)
					this.hooks.interruptPlayback?.()
					this.hooks.onBargeIn?.(latency)
				}
				continue
			}
			this.metrics.utterances++
			this.bargedIn = false
			const { type: _type, ...utterance } = event
			this.hooks.onUtterance?.(utterance)
		}
	}
}
