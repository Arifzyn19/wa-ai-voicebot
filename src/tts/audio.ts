import { SAMPLE_RATE } from 'baileys-voip'
import { TtsError } from './types.js'

/** Converts a PCM WAV response into raw s16le, mono, 16 kHz PCM; supports linear resampling. */
export function wavToPcm(wav: Buffer, targetRate = SAMPLE_RATE): Buffer {
	if (wav.length < 44 || wav.toString('ascii', 0, 4) !== 'RIFF' || wav.toString('ascii', 8, 12) !== 'WAVE') {
		throw new TtsError('audio_format', 'TTS did not return a RIFF/WAVE audio file')
	}
	let offset = 12
	let format = 0
	let channels = 0
	let sampleRate = 0
	let bits = 0
	let data: Buffer | undefined
	while (offset + 8 <= wav.length) {
		const id = wav.toString('ascii', offset, offset + 4)
		const size = wav.readUInt32LE(offset + 4)
		const start = offset + 8
		if (id === 'fmt ' && size >= 16 && start + 16 <= wav.length) {
			format = wav.readUInt16LE(start)
			channels = wav.readUInt16LE(start + 2)
			sampleRate = wav.readUInt32LE(start + 4)
			bits = wav.readUInt16LE(start + 14)
		} else if (id === 'data') {
			// Deepgram streams WAV with a placeholder data size (0x7fff0000); clamp to received bytes.
			const length = Math.min(size, wav.length - start)
			data = wav.subarray(start, start + length)
			break
		}
		offset = start + size + (size % 2)
	}
	if (!data) throw new TtsError('audio_format', 'TTS WAV has no data chunk')
	if (format !== 1 || bits !== 16 || channels < 1 || sampleRate < 8000) {
		throw new TtsError('audio_format', `Unsupported WAV format: format=${format} bits=${bits} channels=${channels} rate=${sampleRate}`)
	}
	// Downmix to mono by averaging channels.
	const frames = Math.floor(data.length / (channels * 2))
	const mono = new Int16Array(frames)
	for (let i = 0; i < frames; i++) {
		let sum = 0
		for (let ch = 0; ch < channels; ch++) sum += data.readInt16LE((i * channels + ch) * 2)
		mono[i] = Math.round(sum / channels)
	}
	if (sampleRate === targetRate) return Buffer.from(mono.buffer)
	return resampleLinear(mono, sampleRate, targetRate)
}

function resampleLinear(input: Int16Array, from: number, to: number): Buffer {
	const outLength = Math.max(1, Math.round((input.length * to) / from))
	const out = new Int16Array(outLength)
	for (let i = 0; i < outLength; i++) {
		const pos = (i * from) / to
		const left = Math.min(Math.floor(pos), input.length - 1)
		const right = Math.min(left + 1, input.length - 1)
		const frac = pos - left
		out[i] = Math.round(input[left]! * (1 - frac) + input[right]! * frac)
	}
	return Buffer.from(out.buffer)
}
