/**
 * Menu rendering (inspired by moon-bot's boxed category layout).
 * Pure: no I/O, no randomness unless an `rng` is injected.
 */

export interface MenuEntry {
	command: string
	usage?: string
	description: string
}

export interface MenuCategory {
	id: string
	title: string
	entries: MenuEntry[]
}

export const MENU: MenuCategory[] = [
	{
		id: 'umum',
		title: 'Umum',
		entries: [
			{ command: '/menu', usage: '[kategori]', description: 'menu ini' },
			{ command: '/status', description: 'status koneksi dan panggilan' }
		]
	},
	{
		id: 'panggilan',
		title: 'Panggilan',
		entries: [
			{ command: '/call', usage: '<number>', description: 'panggil nomor di allowlist' },
			{ command: '/hangup', description: 'akhiri panggilan aktif' }
		]
	},
	{
		id: 'suara',
		title: 'Suara',
		entries: [
			{ command: '/personality', usage: '[id]', description: 'lihat atau ganti kepribadian' },
			{ command: '/voice', usage: '[id]', description: 'lihat atau ganti suara TTS' },
			{ command: '/model', usage: '[nama]', description: 'override model LLM' }
		]
	},
	{
		id: 'memori',
		title: 'Memori',
		entries: [
			{ command: '/memory', usage: '[teks]', description: 'lihat memori atau simpan catatan' },
			{ command: '/history', description: 'turns terakhir kamu' },
			{ command: '/forget', description: 'hapus semua data kamu' }
		]
	}
]

/** Opening lines rotated at random so the menu does not look identical every time. No emoji. */
export const GREETINGS = [
	'Halo, aku asisten suara AI di WhatsApp ini.',
	'Hai, ini bot suara AI. Boleh tanya apa saja.',
	'Menu siap. Aku bot AI, bukan manusia.',
	'Selamat datang. Pilih menu atau ketik perintahnya.'
]

const FOOTER = 'Bot otomatis. Semua data hanya untuk pemilik dan admin.'

function pick<T>(list: readonly T[], rng: () => number): T {
	return list[Math.min(list.length - 1, Math.floor(rng() * list.length))]
}

function box(index: number, total: number): string {
	if (total === 1) return '–'
	if (index === 0) return '┌'
	if (index === total - 1) return '└'
	return '│'
}

function entryLine(entry: MenuEntry, index: number, total: number): string {
	const usage = entry.usage ? ` ${entry.usage}` : ''
	return `${box(index, total)}  ◦  ${entry.command}${usage}`
}

function spaced(title: string): string {
	return title.toUpperCase().split('').join(' ')
}

/** Full menu, or a single category when `category` matches an id (case-insensitive). */
export function renderMenu(options: { category?: string; rng?: () => number } = {}): string {
	const rng = options.rng ?? Math.random
	const wanted = options.category?.trim().toLowerCase()
	if (wanted) {
		const category = MENU.find(c => c.id === wanted)
		if (!category) {
			return `Kategori ${wanted} tidak ada. Pilihan: ${MENU.map(c => c.id).join(', ')}.`
		}
		const lines = category.entries.map((e, i) => entryLine(e, i, category.entries.length))
		return [`乂  *${spaced(category.title)}*`, '', ...lines].join('\n')
	}
	const total = MENU.reduce((sum, c) => sum + c.entries.length, 0)
	const blocks = MENU.map(category => {
		const lines = category.entries.map((e, i) => entryLine(e, i, category.entries.length))
		return [`乂  *${spaced(category.title)}*`, '', ...lines].join('\n')
	})
	return [
		'乂  *A K A N E  A I*',
		'',
		pick(GREETINGS, rng),
		'',
		blocks.join('\n\n'),
		'',
		`${total} perintah. Ketik /menu <kategori> untuk detail.`,
		FOOTER
	].join('\n')
}

/** True when a command line should render the button menu. */
export function wantsMenu(commandText: string): boolean {
	const cmd = commandText.trim().split(/\s+/)[0]?.toLowerCase()
	return cmd === '/help' || cmd === '/menu'
}

export const MENU_CATEGORIES = MENU.map(c => c.id)
