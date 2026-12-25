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
import { ConversationContext } from '../ai/context.js'
import { DEFAULT_SYSTEM_PROMPT, type LlmManager } from '../ai/llm.js'
import { LlmError } from '../ai/types.js'
import type { TtsManager } from '../tts/manager.js'
import { TtsError } from '../tts/types.js'
import { QueuedPcmResource } from '../tts/queue.js'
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
	/** Optional LLM manager; requires STT to produce a user turn. */
	llm?: LlmManager
	/** Optional TTS manager; plays LLM replies after STT+LLM. */
	tts?: TtsManager
	/** System prompt for the per-call conversation context. */
	systemPrompt?: string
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
		const ttsResource = new QueuedPcmResource()
		let botSpeaking = false
		let aiController: AbortController | undefined
		const context = this.options.llm
			? new ConversationContext({ systemPrompt: this.options.systemPrompt ?? DEFAULT_SYSTEM_PROMPT })
			: undefined

		const handleUtterance = async (pcm: Buffer, signal: AbortSignal): Promise<void> => {
			if (!this.options.stt) return
			const text = await this.options.stt.transcribe(pcm, { signal })
			if (!text) return
			if (!this.options.llm || !context) return
			context.add('user', text)
			const reply = await this.options.llm.complete(context.messages(), { signal })
			if (!reply) return
			context.add('assistant', reply)
			if (!this.options.tts || signal.aborted) return
			const ttsPcm = await this.options.tts.synthesize(reply, { signal })
			if (signal.aborted) return
			ttsResource.enqueue(ttsPcm)
			botSpeaking = true
			player.play(ttsResource)
		}

		const pipeline = new AudioPipeline({
			isBotSpeaking: () => botSpeaking,
			onSpeechStart: () => {
				// Cancel in-flight STT/LLM/TTS so stale audio or responses do not enter the next turn.
				aiController?.abort()
				aiController = undefined
			},
			onBargeIn: latencyMs => this.log(`barge-in detected after ${latencyMs} ms`),
			interruptPlayback: () => {
				// Keep RTP flowing with an endless silent resource; stopping the player would drop the call.
				botSpeaking = false
				ttsResource.clear()
				player.play(new LiveTone(440, 0))
				this.log('playback interrupted')
			},
			onUtterance: utterance => {
				if (this.options.tts) {
					// Listen in silence so the test tone does not bleed into the caller's speech.
					botSpeaking = false
					player.play(new LiveTone(440, 0))
				} else {
					botSpeaking = true
					player.play(new LiveTone())
				}
				this.log(`utterance captured: ${utterance.pcm.length} bytes, ${utterance.durationMs} ms (not stored)`)
				if (this.options.stt) {
					aiController = new AbortController()
					void handleUtterance(utterance.pcm, aiController.signal).catch(error => {
						if (error instanceof SttError && error.code === 'aborted') return
						if (error instanceof LlmError && error.code === 'aborted') return
						if (error instanceof TtsError && error.code === 'aborted') return
						this.log(`AI pipeline failed: ${(error as Error).message}`)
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
			ttsResource.clear()
			aiController?.abort()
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
			botSpeaking = !this.options.tts
			player.play(this.options.tts ? new LiveTone(440, 0) : new LiveTone())
			this.log(this.options.tts
				? 'waiting for speech; incoming PCM counted only, never recorded'
				: 'continuous test tone playing; incoming PCM counted only, never recorded')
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
