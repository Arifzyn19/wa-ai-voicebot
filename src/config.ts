export function normalizePhone(value: string): string {
	if (!/^\d{8,15}$/.test(value)) throw new Error('Phone must be 8–15 E.164 digits without +')
	return value
}

export function allowedNumbers(value: string | undefined): Set<string> {
	return new Set((value ?? '').split(',').map(number => number.trim()).filter(Boolean).map(normalizePhone))
}

/** WhatsApp jid → bare phone digits, or undefined for non-user jids. */
export function digitsFromJid(jid: string | null | undefined): string | undefined {
	const user = jid?.split('@')[0]?.split(':')[0] ?? ''
	const digits = user.replace(/\D/g, '')
	return /^\d{8,15}$/.test(digits) ? digits : undefined
}
