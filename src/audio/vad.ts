import { FRAME_MS, SAMPLE_RATE } from 'baileys-voip'
import { frameToBuffer } from './frames.js'

/** RMS level of one 60 ms frame, 0..1. */
export function frameRms(frame: Int16Array): number {
	let sum = 0
	for (const sample of frame) sum += sample * sample
	return Math.sqrt(sum / Math.max(1, frame.length)) / 32768
}

export interface VadOptions {
	/** RMS above which a frame counts as voiced. */
	speechThreshold?: number
	/** Consecutive voiced frames needed before speech starts. */
	speechStartFrames?: number
	/** Consecutive silent frames before an utterance is closed. */
	silenceFrames?: number
	/** Hard cap on utterance length; older audio is dropped. */
	maxUtteranceBytes?: number
}

export type VadEvent =
	| { type: 'speechStart'; at: number }
	| { type: 'utterance'; pcm: Buffer; durationMs: number; startedAt: number; endedAt: number }

const DEFAULTS = { speechThreshold: 0.02, speechStartFrames: 2, silenceFrames: 8, maxUtteranceBytes: SAMPLE_RATE * 2 * 30 }

/** Energy-based voice activity detection over 60 ms s16le frames. No model, no dependency. */
export class Vad {
	private readonly opts: Required<VadOptions>
	private speaking = false
	private voicedRun = 0
	private silentRun = 0
	private utterance: Buffer[] = []
	private utteranceBytes = 0
	private startedAt = 0

	constructor(options: VadOptions = {}) {
		this.opts = { ...DEFAULTS, ...options }
	}

	push(frame: Int16Array, now: number): VadEvent[] {
		const events: VadEvent[] = []
		const voiced = frameRms(frame) >= this.opts.speechThreshold
		if (!this.speaking) {
			if (!voiced) {
				this.voicedRun = 0
				return events
			}
			this.voicedRun++
			if (this.voicedRun < this.opts.speechStartFrames) return events
			this.speaking = true
			this.silentRun = 0
			this.startedAt = now - (this.opts.speechStartFrames - 1) * FRAME_MS
			events.push({ type: 'speechStart', at: this.startedAt })
		} else if (voiced) {
			this.silentRun = 0
		} else {
			this.silentRun++
		}
		this.append(frameToBuffer(frame))
		if (this.silentRun >= this.opts.silenceFrames || this.utteranceBytes >= this.opts.maxUtteranceBytes) {
			const endedAt = now - this.silentRun * FRAME_MS
			const pcm = Buffer.concat(this.utterance)
			// Derive duration from PCM length: receiver chunks may batch multiple frames, so wall-clock now is not per-frame.
			const durationMs = Math.round((pcm.length / (SAMPLE_RATE * 2)) * 1000)
			events.push({
				type: 'utterance',
				pcm,
				durationMs,
				startedAt: this.startedAt,
				endedAt
			})
			this.reset()
		}
		return events
	}

	/** Clears buffered audio and returns to idle. */
	reset(): void {
		this.speaking = false
		this.voicedRun = 0
		this.silentRun = 0
		this.utterance = []
		this.utteranceBytes = 0
		this.startedAt = 0
	}

	get isSpeaking(): boolean {
		return this.speaking
	}

	private append(frame: Buffer): void {
		this.utterance.push(frame)
		this.utteranceBytes += frame.length
		while (this.utteranceBytes > this.opts.maxUtteranceBytes && this.utterance.length > 1) {
			this.utteranceBytes -= this.utterance.shift()!.length
		}
	}
}
