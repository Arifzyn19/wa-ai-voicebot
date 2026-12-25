import { FRAME_SAMPLES } from 'baileys-voip'

/** Bytes of one engine frame: s16le, mono, 16 kHz, 960 samples. */
export const FRAME_BYTES = FRAME_SAMPLES * 2

/** Splits an s16le byte stream into exact 960-sample frames (own copy: baileys-voip does not export FrameSplitter). */
export class FrameSplitter {
	private pending: Buffer = Buffer.alloc(0)

	push(chunk: Buffer): Int16Array[] {
		this.pending = this.pending.length ? Buffer.concat([this.pending, chunk]) : chunk
		const frames: Int16Array[] = []
		while (this.pending.length >= FRAME_BYTES) {
			frames.push(this.decode(this.pending, FRAME_BYTES))
			this.pending = this.pending.subarray(FRAME_BYTES)
		}
		return frames
	}

	/** Remainder zero-padded to a full frame, or undefined when fewer than one sample is left. */
	flush(): Int16Array | undefined {
		if (this.pending.length < 2) {
			this.pending = Buffer.alloc(0)
			return undefined
		}
		const frame = this.decode(this.pending, this.pending.length)
		this.pending = Buffer.alloc(0)
		return frame
	}

	private decode(bytes: Buffer, length: number): Int16Array {
		const frame = new Int16Array(FRAME_SAMPLES)
		for (let i = 0; i < length && i / 2 < FRAME_SAMPLES; i += 2) frame[i / 2] = bytes.readInt16LE(i)
		return frame
	}
}

export function frameToBuffer(frame: Int16Array): Buffer {
	const buffer = Buffer.alloc(frame.length * 2)
	for (let i = 0; i < frame.length; i++) buffer.writeInt16LE(frame[i]!, i * 2)
	return buffer
}
