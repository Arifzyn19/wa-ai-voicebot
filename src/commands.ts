import { allowedNumbers, normalizePhone } from './config.js'

export type CommandId = 'help' | 'menu' | 'status' | 'call' | 'hangup' | 'personality' | 'voice' | 'memory' | 'model' | 'forget' | 'history'

export interface CommandEnv {
	allowed: Set<string>
	admins: Set<string>
	/** Digits of the connected account, used for /call to itself and for admin self-config. */
	selfNumber?: string
	callTimeoutMs: number
	connected: boolean
	activeCall?: { id: string; peer?: string }
	/** Per-user config context (Phase 10). */
	personalities?: { active: string; list: string[] }
	voices?: { active?: string; list: string[] }
	memoryEnabled?: boolean
	/** Recent stored turns for /history (already sanitized to text only). */
	history?: string[]
	/** Stored preferences + notes summary for /memory (no args). */
	memorySummary?: string
}

export interface CommandResult {
	reply: string
	action?:
		| { kind: 'call'; to: string }
		| { kind: 'hangup' }
		| { kind: 'personality'; id: string }
		| { kind: 'voice'; voice: string }
		| { kind: 'model'; model: string }
		| { kind: 'remember'; text: string }
		| { kind: 'forget' }
		| { kind: 'menu' }
}

const HELP = [
	'Commands (owner/admin only):',
	'/help — this list',
	'/menu — this list with buttons',
	'/status — connection and call state',
	'/call <number> — place an allowlisted voice call',
	'/hangup — end the active call',
	'/personality [id] — list or set your personality',
	'/voice [id] — list or set your TTS voice',
	'/model [name] — show or set your LLM model override',
	'/memory [text] — show your saved memory or save a long-term note',
	'/history — show your last stored turns',
	'/forget — delete all your stored history, preferences and notes',
	'This is an automated AI bot.'
].join('\n')

/** Bot commands are gated to the bot owner (self) and the admin list; admins are not implied by the call allowlist. */
export function isAuthorized(from: string | null | undefined, env: CommandEnv): boolean {
	if (!from) return false
	if (env.selfNumber && from === env.selfNumber) return true
	return env.admins.has(from)
}

export function handleCommand(input: string, fromJid: string, env: CommandEnv): CommandResult {
	const text = input.trim()
	const [rawCmd, ...args] = text.split(/\s+/)
	const cmd = rawCmd?.toLowerCase() ?? ''
	if (!cmd.startsWith('/')) return { reply: 'Unsupported command. Send /help.' }
	if (!isAuthorized(fromJid, env)) {
		return { reply: 'Commands are restricted to the bot owner and admins. Call the bot account to talk to the AI instead.' }
	}
	switch (cmd) {
		case '/help':
		case '/menu':
			return { reply: HELP, action: { kind: 'menu' } }
		case '/status': {
			const lines = [env.connected ? 'WhatsApp: connected' : 'WhatsApp: disconnected']
			if (env.activeCall) lines.push(`Call: active (${env.activeCall.id})`)
			else lines.push('Call: none')
			lines.push(`Call timeout: ${env.callTimeoutMs} ms`)
			return { reply: lines.join('\n') }
		}
		case '/call': {
			const arg = args[0]
			if (!arg) return { reply: 'Usage: /call <E.164 digits>' }
			if (env.activeCall) return { reply: 'A call is already active. Send /hangup first.' }
			let to: string
			try {
				to = normalizePhone(arg.replace(/^\+/, ''))
			} catch (error) {
				return { reply: (error as Error).message }
			}
			if (!env.allowed.has(to)) return { reply: 'That number is not in ALLOWED_TEST_NUMBERS.' }
			return { reply: `Placing call…`, action: { kind: 'call', to } }
		}
		case '/hangup':
			if (!env.activeCall) return { reply: 'No active call.' }
			return { reply: 'Ending the active call.', action: { kind: 'hangup' } }
		case '/personality': {
			if (!args[0]) {
				const p = env.personalities
				if (!p) return { reply: 'No personalities loaded.' }
				return { reply: `Personality: ${p.active}\nAvailable: ${p.list.join(', ')}` }
			}
			const id = args[0].toLowerCase()
			if (!env.personalities?.list.includes(id)) {
				return { reply: `Unknown personality ${id}. Available: ${env.personalities?.list.join(', ') ?? '-'}` }
			}
			if (!env.memoryEnabled) return { reply: 'Per-user settings need memory. Set MEMORY_ENABLED=true.' }
			return { reply: `Personality set to ${id}.`, action: { kind: 'personality', id } }
		}
		case '/voice': {
			if (!args[0]) {
				const v = env.voices
				if (!v) return { reply: 'TTS is not enabled.' }
				return { reply: `Voice: ${v.active ?? '-'}\nAvailable: ${v.list.join(', ')}` }
			}
			const voice = args[0]
			if (!env.voices?.list.includes(voice)) {
				return { reply: `Voice ${voice} is not available on the active TTS provider. Available: ${env.voices?.list.join(', ') ?? '-'}` }
			}
			if (!env.memoryEnabled) return { reply: 'Per-user settings need memory. Set MEMORY_ENABLED=true.' }
			return { reply: `Voice set to ${voice}.`, action: { kind: 'voice', voice } }
		}
		case '/model': {
			if (!args[0]) return { reply: 'Usage: /model <model-name>. Send /model default to clear.' }
			if (!env.memoryEnabled) return { reply: 'Per-user settings need memory. Set MEMORY_ENABLED=true.' }
			if (args[0].toLowerCase() === 'default') return { reply: 'Model override cleared.', action: { kind: 'model', model: '' } }
			if (!/^[A-Za-z0-9._:/-]{2,80}$/.test(args[0])) return { reply: 'Invalid model name.' }
			return { reply: `Model override set to ${args[0]}.`, action: { kind: 'model', model: args[0] } }
		}
		case '/memory': {
			if (!env.memoryEnabled) return { reply: 'Memory is disabled. Set MEMORY_ENABLED=true.' }
			const text = args.join(' ').trim()
			if (!text) return { reply: env.memorySummary || 'No saved memory. Send /memory <text> to save a note.' }
			if (text.length > 1000) return { reply: 'Note is too long (max 1000 chars).' }
			return { reply: 'Saved to your memory.', action: { kind: 'remember', text } }
		}
		case '/history': {
			if (!env.memoryEnabled) return { reply: 'Memory is disabled. Set MEMORY_ENABLED=true.' }
			if (!env.history?.length) return { reply: 'No stored history for you.' }
			return { reply: env.history.join('\n').slice(0, 3500) }
		}
		case '/forget': {
			if (!env.memoryEnabled) return { reply: 'Memory is disabled. Set MEMORY_ENABLED=true.' }
			return { reply: 'All your stored history, preferences and notes will be deleted.', action: { kind: 'forget' } }
		}
		default:
			return { reply: `Unknown command ${cmd}. Send /help.` }
	}
}

export function commandEnv(overrides: Partial<CommandEnv> = {}): CommandEnv {
	return {
		allowed: allowedNumbers(process.env.ALLOWED_TEST_NUMBERS),
		admins: allowedNumbers(process.env.ADMIN_NUMBERS ?? process.env.ALLOWED_TEST_NUMBERS),
		callTimeoutMs: 45_000,
		connected: false,
		...overrides
	}
}
