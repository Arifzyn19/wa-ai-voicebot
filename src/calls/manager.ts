import {
	CallStatus,
	createAudioPlayer,
	entersState,
	type Call,
	type CallManager,
	type IncomingCall
} from 'baileys-voip'
import { LiveTone } from '../audio/tone.js'
import { AudioPipeline } from '../audio/pipeline.js'
import type { SttManager } from '../stt/manager.js'
import { SttError } from '../stt/types.js'
import type { CallSession } from './state.js'

export interface CallServiceOptions {
	/** Numbers allowed to call in or be called. */
	allowed: Set<string>
	/** Hard cap per call; the service hangs up when it elapses. */
	timeoutMs: number
	/** Answer timeout while waiting for Active. */
	activeTimeoutMs?: number
	/** Optional STT provider; when omitted, utterances are counted but not transcribed. */
	stt?: SttManager
	log?: (message: string) => void
}

/** Owns the single active call: allowlist, concurrency, timeout, tone playback, receive counting. */
export class VoiceCallService {
	private session: CallSession | undefined
	private pending = false

	constructor(private readonly calls: CallManager, private readonly options: CallServiceOptions) {
		calls.on('incoming', (offer: IncomingCall) => void this.incoming(offer).catch(error => this.log(`incoming call error: ${error.message}`)))
		calls.on('error', (error: Error) => this.log(`call manager error: ${error.message}`))
	}

	get active(): CallSession | undefined {
		return this.session
	}

	get busy(): boolean {
		return this.pending || this.session !== undefined
	}

	/** Place a call to an allowlisted number (digits only). */
	async place(to: string): Promise<void> {
		if (!this.options.allowed.has(to)) throw new Error('Number is not in ALLOWED_TEST_NUMBERS')
		if (this.busy) throw new Error('A call is already active or starting')
		this.pending = true
		try {
			const call = await this.calls.place(`${to}@s.whatsapp.net`)
			void this.run(call, 'outgoing').catch(error => this.log(`outgoing call error: ${error.message}`))
		} finally {
			this.pending = false
		}
	}

	async hangup(): Promise<void> {
		await this.session?.call.hangup()
	}

	private async incoming(offer: IncomingCall): Promise<void> {
		const caller = offer.callerPn?.replace(/\D/g, '')
		const allowed = !!caller && this.options.allowed.has(caller) && !offer.isGroup && !offer.isVideo && !this.busy
		if (!allowed) {
			this.log('incoming call rejected (not allowlisted, group/video, or busy)')
			await offer.reject().catch((error: unknown) => this.log(`call reject failed: ${(error as Error).message}`))
			return
		}
		this.pending = true
		try {
			const call = await offer.accept()
			void this.run(call, 'incoming').catch(error => this.log(`incoming call error: ${error.message}`))
		} catch (error) {
			this.log(`incoming call failed: ${(error as Error).message}`)
		} finally {
			this.pending = false
		}
	}

	private async run(call: Call, direction: CallSession['direction']): Promise<void> {
		const session: CallSession = { call, direction, startedAt: Date.now(), receivedBytes: 0 }
		this.session = session
		const player = createAudioPlayer({ behaviors: { noSubscriber: 'play' } })
		let botSpeaking = false
		let sttController: AbortController | undefined
		const pipeline = new AudioPipeline({
			isBotSpeaking: () => botSpeaking,
			onSpeechStart: () => {
				// Cancel any in-flight transcription so stale audio/results do not enter the next response.
				sttController?.abort()
				sttController = undefined
			},
			onBargeIn: latencyMs => this.log(`barge-in detected after ${latencyMs} ms`),
			interruptPlayback: () => {
				// Keep RTP flowing with an endless silent resource; stopping the player would drop the call.
				botSpeaking = false
				player.play(new LiveTone(440, 0))
				this.log('playback interrupted')
			},
			onUtterance: utterance => {
				botSpeaking = true
				player.play(new LiveTone())
				this.log(`utterance captured: ${utterance.pcm.length} bytes, ${utterance.durationMs} ms (not stored); tone resumed`)
				if (this.options.stt) {
					sttController = new AbortController()
					const controller = sttController
					void this.options.stt.transcribe(utterance.pcm, { signal: controller.signal }).catch(error => {
						if (error instanceof SttError && error.code === 'aborted') return
						this.log(`STT failed (${error instanceof SttError ? error.code : 'unknown'}): ${(error as Error).message}`)
					})
				}
			}
		})
		let receiver: ReturnType<Call['receiver']['subscribe']> | undefined
		const timeout = setTimeout(() => void call.hangup(), this.options.timeoutMs)
		call.on('stateChange', (from, to) => this.log(`call ${call.id}: ${from.status} -> ${to.status}`))
		call.once(CallStatus.Ended, (_previous, endedState) => {
			clearTimeout(timeout)
			player.stop()
			receiver?.destroy()
			pipeline.reset()
			sttController?.abort()
			this.log(
				`call ended (${direction}); received PCM bytes: ${session.receivedBytes}; reason: ${JSON.stringify(endedState.endReason)}; audio: ${JSON.stringify(pipeline.stats())}; stats: ${JSON.stringify(call.stats())} (audio not saved)`
			)
			if (this.session === session) this.session = undefined
		})
		try {
			await entersState(call, CallStatus.Active, this.options.activeTimeoutMs ?? 45_000)
			receiver = call.receiver.subscribe()
			receiver.on('data', (chunk: Buffer) => {
				session.receivedBytes += chunk.length
				pipeline.push(chunk, Date.now())
			})
			receiver.on('error', error => this.log(`incoming audio stream failed: ${error.message}`))
			call.subscribe(player)
			botSpeaking = true
			player.play(new LiveTone())
			this.log('continuous test tone playing; incoming PCM counted only, never recorded')
		} catch (error) {
			clearTimeout(timeout)
			await call.hangup().catch(() => {})
			if (this.session === session) this.session = undefined
			throw error
		}
	}

	private log(message: string): void {
		;(this.options.log ?? console.log)(message)
	}
}
