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
import { runConversationTurn } from '../ai/conversation.js'
import { DEFAULT_SYSTEM_PROMPT, type LlmManager } from '../ai/llm.js'
import { LlmError } from '../ai/types.js'
import type { TtsManager } from '../tts/manager.js'
import { TtsError } from '../tts/types.js'
import { QueuedPcmResource } from '../tts/queue.js'
import type { CallSession } from './state.js'
import type { Personality } from '../personality/types.js'
import type { ResolvedVoice } from '../voices/types.js'
import type { MemoryManager } from '../memory/manager.js'
import type { PersonalityManager } from '../personality/manager.js'
import type { VoiceManager } from '../voices/manager.js'
import type { VoiceProviderId } from '../voices/types.js'
import type { UserSettingsService } from '../user-settings.js'
import { digitsFromJid } from '../config.js'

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
	/** Active personality: supplies system prompt, voice, temperature and optional model override. */
	personality?: Personality
	/** Voice resolved against the active TTS provider for this personality. */
	resolvedVoice?: ResolvedVoice
	/** Optional persistent memory (history across calls, preferences, long-term notes). */
	memory?: MemoryManager
	/** Phase 10: per-user personality/voice/model overrides (requires memory). */
	personalities?: PersonalityManager
	voices?: VoiceManager
	ttsProvider?: VoiceProviderId
	userSettings?: UserSettingsService
	/** Opening spoken by TTS at call start so the caller knows they are talking to an AI. */
	greeting?: string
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
			void this.run(call, 'outgoing', to).catch(error => this.log(`outgoing call error: ${error.message}`))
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
			void this.run(call, 'incoming', caller).catch(error => this.log(`incoming call error: ${error.message}`))
		} catch (error) {
			this.log(`incoming call failed: ${(error as Error).message}`)
		} finally {
			this.pending = false
		}
	}

	private async run(call: Call, direction: CallSession['direction'], peerDigits: string | undefined): Promise<void> {
		const session: CallSession = { call, direction, startedAt: Date.now(), receivedBytes: 0 }
		this.session = session
		const player = createAudioPlayer({ behaviors: { noSubscriber: 'play' } })
		const ttsResource = new QueuedPcmResource()
		let botSpeaking = false
		let aiController: AbortController | undefined
		let generation = 0
		let silenceLogged = false
		const userId = peerDigits ?? digitsFromJid(call.peer)
		const user = (userId ? this.options.userSettings?.get(userId) : undefined) ?? {}
		const personality = (user.personality && this.options.personalities?.get(user.personality)) || this.options.personality
		let resolvedVoice = this.options.resolvedVoice
		if (user.voice && this.options.voices && this.options.ttsProvider) {
			try {
				resolvedVoice = this.options.voices.resolve(user.voice, this.options.ttsProvider)
			} catch (error) {
				this.log(`user voice ${user.voice} unavailable: ${(error as Error).message}; using default`)
			}
		}
		if (user.personality || user.voice || user.model) {
			this.log(`user settings active: personality=${personality?.id ?? '-'} voice=${resolvedVoice?.voice ?? '-'} model=${user.model || personality?.modelOverride || 'default'} (not logged personally or transcribed)`)
		}
		const baseSystemPrompt = personality?.systemPrompt ?? this.options.systemPrompt ?? DEFAULT_SYSTEM_PROMPT
		const context = this.options.llm
			? new ConversationContext({
				systemPrompt: baseSystemPrompt,
				initialHistory: this.options.memory?.seedContext(userId)
			})
			: undefined
		const silenceTimer = setTimeout(() => {
			if (!silenceLogged) {
				silenceLogged = true
				this.log('caller silent: no speech detected; awaiting input (RTP keepalive active)')
			}
		}, 20_000)

		const enqueueAudio = (pcm: Buffer, gen: number, signal: AbortSignal): void => {
			if (signal.aborted || gen !== generation) return
			ttsResource.enqueue(pcm)
			botSpeaking = true
			player.play(ttsResource)
		}

		const handleUtterance = async (pcm: Buffer, signal: AbortSignal, gen: number): Promise<void> => {
			if (!this.options.stt) return
			const sttStartedAt = Date.now()
			const text = await this.options.stt.transcribe(pcm, { signal })
			if (!text) {
				this.log(`STT returned empty text (${Date.now() - sttStartedAt} ms); staying silent`)
				return
			}
			this.log(`STT transcript ready in ${Date.now() - sttStartedAt} ms (${text.length} chars)`)
			if (!this.options.llm || !context || signal.aborted || gen !== generation) return
			const memory = this.options.memory
			if (memory) context.setSystemPrompt(memory.composeSystemPrompt(baseSystemPrompt, userId, text))
			else context.setSystemPrompt(baseSystemPrompt)
			context.add('user', text)
			const { reply } = await runConversationTurn({
				context,
				llm: this.options.llm,
				tts: this.options.tts,
				userText: text,
				signal,
				log: message => this.log(message),
				modelOverride: user.model || personality?.modelOverride,
				temperature: personality?.temperature,
				ttsVoice: resolvedVoice?.voice,
				ttsSpeed: resolvedVoice?.speed,
				onAudio: chunk => enqueueAudio(chunk, gen, signal)
			})
			if (memory && reply && !signal.aborted && gen === generation) memory.recordTurn(userId, text, reply)
		}

		const pipeline = new AudioPipeline({
			isBotSpeaking: () => botSpeaking,
			onSpeechStart: () => {
				// Cancel in-flight STT/LLM/TTS so stale audio or responses do not enter the next turn.
				generation++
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
				silenceLogged = true
				clearTimeout(silenceTimer)
				const gen = ++generation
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
					void handleUtterance(utterance.pcm, aiController.signal, gen).catch(error => {
						if (error instanceof SttError && error.code === 'aborted') return
						if (error instanceof LlmError && error.code === 'aborted') return
						if (error instanceof TtsError && error.code === 'aborted') return
						const detail = error instanceof Error && !(error instanceof SttError || error instanceof LlmError || error instanceof TtsError)
							? (error.stack ?? error.message)
							: (error as Error).message
						this.log(`AI pipeline failed: ${detail}`)
					})
				}
			}
		})
		let receiver: ReturnType<Call['receiver']['subscribe']> | undefined
		const timeout = setTimeout(() => void call.hangup(), this.options.timeoutMs)
		call.on('stateChange', (from, to) => this.log(`call ${call.id}: ${from.status} -> ${to.status}`))
		call.once(CallStatus.Ended, (_previous, endedState) => {
			clearTimeout(timeout)
			clearTimeout(silenceTimer)
			generation++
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
			if (this.options.tts) {
				botSpeaking = false
				player.play(new LiveTone(440, 0))
				const greeting = this.options.greeting ?? 'Halo, saya asisten AI. Silakan bicara, saya mendengarkan.'
				const greetingController = new AbortController()
				aiController = greetingController
				void this.options.tts.synthesize(greeting, { signal: greetingController.signal, voice: resolvedVoice?.voice, speed: resolvedVoice?.speed }).then(pcm => {
					enqueueAudio(pcm, generation, greetingController.signal)
				}).catch(error => {
					if (error instanceof TtsError && error.code === 'aborted') return
					this.log(`greeting TTS failed: ${(error as Error).message}`)
				})
				this.log(`AI greeting queued (${personality?.name ?? 'default'}); waiting for speech (incoming PCM counted only, never recorded)`)
			} else {
				botSpeaking = true
				player.play(new LiveTone())
				this.log('continuous test tone playing; incoming PCM counted only, never recorded')
			}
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
