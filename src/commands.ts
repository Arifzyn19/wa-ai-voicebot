import { allowedNumbers, normalizePhone } from './config.js'

export type CommandId = 'help' | 'status' | 'call' | 'hangup'

export interface CommandEnv {
	allowed: Set<string>
	admins: Set<string>
	/** Digits of the connected account, used for /call to itself and for admin self-config. */
	selfNumber?: string
	callTimeoutMs: number
	connected: boolean
	activeCall?: { id: string; peer?: string }
}

export interface CommandResult {
	reply: string
	action?: { kind: 'call'; to: string } | { kind: 'hangup' }
}

const HELP = [
	'Phase 01 commands (text only):',
	'/help — this list',
	'/status — connection and call state',
	'/call <number> — place an allowlisted voice call',
	'/hangup — end the active call',
	'This is an automated bot. More commands ship in later phases.'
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
		return { reply: 'Commands are restricted to the bot owner and admins. Write to the bot account normally or wait for a call instead (AI replies are coming in a later phase).' }
	}
	switch (cmd) {
		case '/help':
			return { reply: HELP }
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
