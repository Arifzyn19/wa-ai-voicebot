import { mkdir, chmod } from 'node:fs/promises'
import qrcode from 'qrcode-terminal'
import makeWASocket, { DisconnectReason, useMultiFileAuthState } from 'baileys'
import { createCallManager } from 'baileys-voip'
import { allowedNumbers, digitsFromJid, normalizePhone } from './config.js'
import { commandEnv, handleCommand } from './commands.js'
import { VoiceCallService } from './calls/manager.js'
import { createSttProvider, sttConfigFromEnv, SttManager } from './stt/manager.js'
import { createLlmProvider, llmConfigFromEnv, LlmManager } from './ai/llm.js'
import { createTtsProvider, ttsConfigFromEnv, TtsManager } from './tts/manager.js'
import { VoiceManager } from './voices/manager.js'
import { PersonalityManager } from './personality/manager.js'
import { memoryConfigFromEnv, MemoryManager } from './memory/manager.js'
import { SqliteMemoryRepository } from './storage/sqlite-repository.js'
import { UserSettingsService } from './user-settings.js'
import { RateLimiter } from './retry.js'

const allowed = allowedNumbers(process.env.ALLOWED_TEST_NUMBERS)
const admins = allowedNumbers(process.env.ADMIN_NUMBERS)
const authDir = process.env.AUTH_DIR ?? 'data/auth'
const callTimeout = Number(process.env.CALL_TIMEOUT_MS ?? 45_000)
const commandRatePerMinute = Number(process.env.COMMAND_RATE_LIMIT_PER_MINUTE?.trim() || 20)
if (!Number.isSafeInteger(commandRatePerMinute) || commandRatePerMinute < 1 || commandRatePerMinute > 600) {
	throw new Error('COMMAND_RATE_LIMIT_PER_MINUTE must be between 1 and 600')
}
const commandLimiter = new RateLimiter({ max: commandRatePerMinute, windowMs: 60_000 })
const pairingMode = process.env.PAIRING_MODE ?? 'code'
const pairingPhone = process.env.PAIRING_PHONE_NUMBER
const targetArg = process.argv.indexOf('--call')
const outgoingNumber = targetArg >= 0 ? normalizePhone(process.argv[targetArg + 1] ?? '') : undefined
let selfNumber: string | undefined
let connected = false
let voice: VoiceCallService | undefined

if (!allowed.size) throw new Error('Set ALLOWED_TEST_NUMBERS in .env to an explicitly consenting test number')
if (pairingMode !== 'code' && pairingMode !== 'qr') throw new Error('PAIRING_MODE must be code or qr')
if (pairingMode === 'code' && !pairingPhone) throw new Error('Set PAIRING_PHONE_NUMBER for pairing-code mode')
if (pairingPhone) normalizePhone(pairingPhone)
if (!Number.isSafeInteger(callTimeout) || callTimeout < 5_000 || callTimeout > 120_000) {
	throw new Error('CALL_TIMEOUT_MS must be between 5000 and 120000')
}
if (outgoingNumber && !allowed.has(outgoingNumber)) throw new Error('Outgoing test number is not allowlisted')

const sttConfig = sttConfigFromEnv()
const stt = sttConfig ? new SttManager({ provider: createSttProvider(sttConfig), language: sttConfig.language }) : undefined
if (sttConfig) console.log(`STT enabled: provider=${sttConfig.provider} model=${sttConfig.model} streaming=${stt?.provider.supportsStreaming ?? false}`)
const llmConfig = llmConfigFromEnv()
if (llmConfig && !sttConfig) throw new Error('LLM_PROVIDER requires STT_PROVIDER to be enabled')
const llm = llmConfig ? new LlmManager(createLlmProvider(llmConfig)) : undefined
if (llmConfig) console.log(`LLM enabled: provider=${llmConfig.provider} model=${llmConfig.model}`)
const ttsConfig = ttsConfigFromEnv()
if (ttsConfig && !llmConfig) throw new Error('TTS_PROVIDER requires LLM_PROVIDER and STT_PROVIDER to be enabled')
const tts = ttsConfig ? new TtsManager(createTtsProvider(ttsConfig), ttsConfig.maxChars) : undefined
if (ttsConfig) console.log(`TTS enabled: provider=${ttsConfig.provider} model=${ttsConfig.model} voice=${ttsConfig.provider === 'deepgram' ? ttsConfig.model : ttsConfig.voice}`)

const voices = new VoiceManager()
const personalities = new PersonalityManager(voices, {
	id: process.env.PERSONALITY?.trim() || undefined,
	voiceId: process.env.VOICE_ID?.trim() || undefined
})
const customFile = process.env.PERSONALITIES_FILE?.trim()
if (customFile) console.log(`Custom personalities loaded: ${await personalities.loadCustomFile(customFile)} from ${customFile}`)
const personality = personalities.active
let resolvedVoice: ReturnType<VoiceManager['resolve']> | undefined
if (ttsConfig) {
	try {
		resolvedVoice = voices.resolve(personality.defaultVoiceId, ttsConfig.provider)
	} catch (error) {
		if (process.env.VOICE_ID?.trim()) throw error
		const fallback = voices.list(ttsConfig.provider)[0]
		if (!fallback) throw error
		console.warn(`Voice ${personality.defaultVoiceId} unavailable on ${ttsConfig.provider}; using ${fallback.voice_id}`)
		resolvedVoice = voices.resolve(fallback.voice_id, ttsConfig.provider)
	}
	console.log(`Personality: ${personality.name} (${personality.id}) | voice=${resolvedVoice.voice}`)
}

const memoryConfig = memoryConfigFromEnv()
const memory = memoryConfig ? new MemoryManager(new SqliteMemoryRepository(memoryConfig.dbPath), memoryConfig) : undefined
if (memory && memoryConfig) {
	const pruned = memory.pruneExpired()
	console.log(`Memory enabled: sqlite path=${memoryConfig.dbPath} retention=${memoryConfig.retentionDays}d maxTurns=${memoryConfig.maxTurns} pruned=${pruned.messages + pruned.memories}`)
}

const userSettings = new UserSettingsService(memory)
const ttsVoiceIds = ttsConfig ? voices.list(ttsConfig.provider).map(v => v.voice_id) : []

await mkdir(authDir, { recursive: true, mode: 0o700 })
await chmod(authDir, 0o700)

let reconnectTimer: NodeJS.Timeout | undefined
let stopping = false
let outgoingStarted = false
let pairingCodeRequested = false

async function connect(): Promise<void> {
	if (stopping) return
	const { state, saveCreds } = await useMultiFileAuthState(authDir)
	const sock = makeWASocket({ auth: state })
	const calls = createCallManager(sock)
	const callService = new VoiceCallService(calls, {
		allowed, timeoutMs: callTimeout, stt, llm, tts, personality, resolvedVoice, memory,
		personalities, voices, ttsProvider: ttsConfig?.provider, userSettings
	})
	voice = callService
	sock.ev.on('creds.update', () => void saveCreds())
	sock.ev.on('messages.upsert', async ({ messages, type }) => {
		if (type !== 'notify') return
		for (const message of messages) {
			const fromMe = message.key.fromMe
			const text = message.message?.conversation ?? message.message?.extendedTextMessage?.text
			const jid = message.key.remoteJid
			if (!text?.startsWith('/') || !jid) continue
			// Self-chat (phone messaging the bot's own account) arrives as fromMe; other fromMe messages are bot echoes/own sent texts.
			const ownIds = new Set(
				[sock.user?.id, sock.user?.lid].filter((v): v is string => !!v).map(v => v.split(':')[0] + '@' + v.split('@')[1])
			)
			const isSelfChat = ownIds.has(jid)
			const direct = jid.endsWith('@s.whatsapp.net') || jid.endsWith('@lid')
			if (direct) console.log(`command seen: ${text.split(/\s+/)[0]} fromMe=${fromMe} self=${isSelfChat} jid=${jid.endsWith('@lid') ? 'lid' : 'pn'}`)
			if (!direct || (fromMe && !isSelfChat)) continue
			const from = isSelfChat
				? (digitsFromJid(sock.user?.id) ?? '')
				: jid.endsWith('@lid')
					? (digitsFromJid(message.key.remoteJidAlt) ?? '')
					: (digitsFromJid(jid) ?? '')
			if (!commandLimiter.allow(from ?? jid)) {
				console.log('command rate limited for sender')
				await sock.sendMessage(jid, { text: 'Too many commands. Try again in a minute.' }).catch(() => {})
				continue
			}
			const active = callService.active
			const result = handleCommand(text, from ?? '', commandEnv({
				allowed,
				admins: admins.size ? admins : allowed,
				selfNumber,
				callTimeoutMs: callTimeout,
				connected,
				activeCall: active ? { id: active.call.id, peer: active.call.peer } : undefined,
				personalities: { active: personalities.active.id, list: personalities.list().map(p => p.id) },
				voices: ttsConfig ? { active: resolvedVoice?.voice, list: ttsVoiceIds } : undefined,
				memoryEnabled: !!memory,
				history: memory && from ? memory.history(from) : undefined,
				memorySummary: memory && from ? memory.summary(from) : undefined
			}))
			console.log(`command ${text.split(/\s+/)[0]} from ${from ? 'allowlisted' : 'unauthorized'} sender handled`)
			const forgetReply = result.action?.kind === 'forget'
				? `Deleted ${from && memory ? memory.clearUser(from) : 0} stored record(s) for you.`
				: undefined
			await sock.sendMessage(jid, { text: forgetReply ?? result.reply }).catch(error => console.error('command reply failed:', error.message))
			if (result.action?.kind === 'hangup') void callService.hangup()
			if (result.action?.kind === 'remember' && from) memory?.saveMemory(from, result.action.text, 'note')
			if (result.action?.kind === 'personality' && from) userSettings.set(from, 'personality', result.action.id)
			if (result.action?.kind === 'voice' && from) userSettings.set(from, 'voice', result.action.voice)
			if (result.action?.kind === 'model' && from) userSettings.set(from, 'model', result.action.model || undefined)
			if (result.action?.kind === 'call') {
				void callService.place(result.action.to).catch(error => {
					console.error('command call failed:', error)
					void sock.sendMessage(jid, { text: `Call failed: ${error.message}` }).catch(() => {})
				})
			}
		}
	})
	sock.ev.on('connection.update', ({ connection, lastDisconnect, qr }) => {
		if (qr && !sock.authState.creds.registered) {
			if (pairingMode === 'qr') qrcode.generate(qr, { small: true })
			else if (!pairingCodeRequested) {
				pairingCodeRequested = true
				void sock.requestPairingCode(pairingPhone!).then(code => {
					console.log(`WhatsApp pairing code: ${code}`)
					console.log('Enter this code on your phone under Linked devices. Do not share it.')
				}).catch(error => {
					pairingCodeRequested = false
					console.error('Could not request pairing code:', error)
				})
			}
		}
		if (connection === 'open') {
			connected = true
			selfNumber = digitsFromJid(sock.user?.id)
			const ai = [sttConfig && `STT=${sttConfig.provider}`, llmConfig && `LLM=${llmConfig.provider}`, ttsConfig && `TTS=${ttsConfig.provider}`].filter(Boolean).join(' ')
			console.log(ai
				? `WhatsApp connected. AI pipeline: ${ai} (consented allowlist; no audio recording).`
				: 'WhatsApp connected. POC only: consented allowlist, audible test tone, no AI or recording.')
			if (outgoingNumber && !outgoingStarted) {
				outgoingStarted = true
				void callService.place(outgoingNumber).catch(error => console.error('outgoing call failed:', error))
			}
		}
		if (connection === 'close') {
			connected = false
			const code = (lastDisconnect?.error as { output?: { statusCode?: number } })?.output?.statusCode
			if (code === DisconnectReason.loggedOut) {
				console.error('WhatsApp logged out; remove local auth only if you intend to pair again.')
				return
			}
			if (reconnectTimer) clearTimeout(reconnectTimer)
			reconnectTimer = setTimeout(() => void connect().catch(error => console.error('reconnect failed:', error)), 3_000)
		}
	})
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
	process.once(signal, () => {
		stopping = true
		clearTimeout(reconnectTimer)
		void voice?.hangup()
		memory?.close()
	})
}

await connect()
