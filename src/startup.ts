import { allowedNumbers, normalizePhone } from './config.js'

export interface StartupEnv {
	allowed: Set<string>
	admins: Set<string>
	authDir: string
	callTimeoutMs: number
	pairingMode: 'code' | 'qr'
	pairingPhone?: string
	commandRatePerMinute: number
	healthPort?: number
	healthHost: string
	outgoingNumber?: string
}

/** Validates all startup environment config; throws with an actionable message on the first problem. */
export function validateStartupEnv(env: NodeJS.ProcessEnv = process.env, argv: readonly string[] = process.argv): StartupEnv {
	const allowed = allowedNumbers(env.ALLOWED_TEST_NUMBERS)
	if (!allowed.size) throw new Error('Set ALLOWED_TEST_NUMBERS in .env to an explicitly consenting test number')
	const pairingMode = env.PAIRING_MODE?.trim() || 'code'
	if (pairingMode !== 'code' && pairingMode !== 'qr') throw new Error('PAIRING_MODE must be code or qr')
	const pairingPhone = env.PAIRING_PHONE_NUMBER?.trim() || undefined
	if (pairingMode === 'code' && !pairingPhone) throw new Error('Set PAIRING_PHONE_NUMBER for pairing-code mode')
	if (pairingPhone) normalizePhone(pairingPhone)
	const callTimeoutMs = Number(env.CALL_TIMEOUT_MS ?? 45_000)
	if (!Number.isSafeInteger(callTimeoutMs) || callTimeoutMs < 5_000 || callTimeoutMs > 120_000) {
		throw new Error('CALL_TIMEOUT_MS must be between 5000 and 120000')
	}
	const commandRatePerMinute = Number(env.COMMAND_RATE_LIMIT_PER_MINUTE?.trim() || 20)
	if (!Number.isSafeInteger(commandRatePerMinute) || commandRatePerMinute < 1 || commandRatePerMinute > 600) {
		throw new Error('COMMAND_RATE_LIMIT_PER_MINUTE must be between 1 and 600')
	}
	let healthPort: number | undefined
	if (env.HEALTH_PORT?.trim()) {
		healthPort = Number(env.HEALTH_PORT)
		if (!Number.isSafeInteger(healthPort) || healthPort < 1 || healthPort > 65535) {
			throw new Error('HEALTH_PORT must be between 1 and 65535')
		}
	}
	const healthHost = env.HEALTH_HOST?.trim() || '127.0.0.1'
	const callArg = argv.indexOf('--call')
	const outgoingNumber = callArg >= 0 ? normalizePhone(argv[callArg + 1] ?? '') : undefined
	if (outgoingNumber && !allowed.has(outgoingNumber)) throw new Error('Outgoing test number is not allowlisted')
	return {
		allowed,
		admins: allowedNumbers(env.ADMIN_NUMBERS),
		authDir: env.AUTH_DIR ?? 'data/auth',
		callTimeoutMs,
		pairingMode,
		pairingPhone,
		commandRatePerMinute,
		healthPort,
		healthHost,
		outgoingNumber
	}
}
