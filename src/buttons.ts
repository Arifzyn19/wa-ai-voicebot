/** Builds reply-button payloads and maps button taps back to command text. */

export interface ReplyButtonDef {
	id: string
	text: string
}

const PREFIX = 'cmd:'

/**
 * Quick-reply menu shown for /menu and /help (WhatsApp allows up to 10 quick replies).
 * Only no-arg commands are offered; destructive /forget stays typed-only.
 */
export function menuButtons(): ReplyButtonDef[] {
	return [
		{ id: PREFIX + '/status', text: '📶 Status' },
		{ id: PREFIX + '/personality', text: '🎭 Personality' },
		{ id: PREFIX + '/voice', text: '🗣️ Voice' },
		{ id: PREFIX + '/memory', text: '🧠 Memory' },
		{ id: PREFIX + '/history', text: '🕘 History' }
	]
}

/** Converts a button/native-flow response id back to a command line; returns undefined for foreign ids. */
export function commandFromButtonId(id: string | undefined): string | undefined {
	if (!id?.startsWith(PREFIX)) return undefined
	const command = id.slice(PREFIX.length).trim()
	return command.startsWith('/') ? command : undefined
}

/** True when a parsed command should be rendered with the quick-reply menu. */
export function wantsMenu(commandText: string): boolean {
	const cmd = commandText.trim().split(/\s+/)[0]?.toLowerCase()
	return cmd === '/help' || cmd === '/menu'
}
