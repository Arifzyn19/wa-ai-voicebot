import { Readable } from 'node:stream'
import { AudioResource, FRAME_MS, FRAME_SAMPLES } from 'baileys-voip'
import { FrameSplitter } from '../audio/frames.js'

const SILENCE = new Int16Array(FRAME_SAMPLES)

/** Endless AudioResource: plays queued 16 kHz PCM frames, then emits silence so RTP never stops. */
export class QueuedPcmResource extends AudioResource<undefined> {
	private readonly frameSplitter = new FrameSplitter()
	private readonly queue: Int16Array[] = []

	constructor() {
		super(new Readable({ read() {} }), { metadata: undefined })
	}

	enqueue(pcm: Buffer): void {
		if (!pcm.length) return
		for (const frame of this.frameSplitter.push(pcm)) this.queue.push(frame)
	}

	/** Drops queued and buffered audio on barge-in so stale speech never reaches the caller. */
	clear(): void {
		this.frameSplitter.flush()
		this.queue.length = 0
	}

	get pendingFrames(): number {
		return this.queue.length
	}

	override get ended(): boolean {
		return false
	}

	override get readable(): boolean {
		return true
	}

	override read(): Int16Array {
		const frame = this.queue.shift()
		if (!frame) return SILENCE
		this.playbackDuration += FRAME_MS
		return frame
	}
}
