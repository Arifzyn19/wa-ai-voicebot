import { Readable } from 'node:stream'
import { AudioResource, FRAME_SAMPLES, SAMPLE_RATE } from 'baileys-voip'

/**
 * Endless tone. A finite resource leaves the player idle and stops outgoing RTP; WhatsApp then
 * treats the call as failed and terminates it. The official tester keeps sending for this reason.
 */
export class LiveTone extends AudioResource<undefined> {
	private phase = 0

	constructor(private readonly hz = 440, private readonly amplitude = 0.2) {
		super(new Readable({ read() {} }), { metadata: undefined })
	}

	override get ended(): boolean {
		return false
	}

	override get readable(): boolean {
		return true
	}

	override read(): Int16Array {
		const frame = new Int16Array(FRAME_SAMPLES)
		const step = (2 * Math.PI * this.hz) / SAMPLE_RATE
		for (let i = 0; i < frame.length; i++) frame[i] = Math.round(Math.sin(this.phase + i * step) * this.amplitude * 32767)
		this.phase = (this.phase + frame.length * step) % (2 * Math.PI)
		this.playbackDuration += (FRAME_SAMPLES * 1000) / SAMPLE_RATE
		return frame
	}
}
