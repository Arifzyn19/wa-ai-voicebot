import { SAMPLE_RATE } from 'baileys-voip'

/** Wraps raw s16le, mono, 16 kHz PCM in a minimal RIFF/WAVE container for STT APIs. */
export function pcmToWav(pcm: Buffer, sampleRate = SAMPLE_RATE): Buffer {
	const wav = Buffer.alloc(44 + pcm.length)
	wav.write('RIFF', 0)
	wav.writeUInt32LE(36 + pcm.length, 4)
	wav.write('WAVE', 8)
	wav.write('fmt ', 12)
	wav.writeUInt32LE(16, 16) // PCM chunk size
	wav.writeUInt16LE(1, 20) // PCM format
	wav.writeUInt16LE(1, 22) // mono
	wav.writeUInt32LE(sampleRate, 24)
	wav.writeUInt32LE(sampleRate * 2, 28) // byte rate: sampleRate * channels * bits/8
	wav.writeUInt16LE(2, 32) // block align
	wav.writeUInt16LE(16, 34) // bits per sample
	wav.write('data', 36)
	wav.writeUInt32LE(pcm.length, 40)
	pcm.copy(wav, 44)
	return wav
}
