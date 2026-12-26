import assert from 'node:assert/strict'
import test from 'node:test'
import { commandFromButtonId, menuButtons } from '../src/buttons.js'
import { renderMenu, wantsMenu, MENU, MENU_CATEGORIES, GREETINGS } from '../src/menu.js'
import { handleCommand, type CommandEnv } from '../src/commands.js'

const env: CommandEnv = { allowed: new Set(['14155550123']), admins: new Set(['14155550123']), selfNumber: '15550000000', callTimeoutMs: 45_000, connected: true }

test('menu buttons are unique, command-prefixed and within WhatsApp quick-reply limit', () => {
	const buttons = menuButtons()
	assert.ok(buttons.length > 0 && buttons.length <= 10)
	const ids = buttons.map(b => b.id)
	assert.equal(new Set(ids).size, ids.length)
	for (const b of buttons) {
		const cmd = commandFromButtonId(b.id)
		assert.ok(cmd?.startsWith('/'), `${b.id} maps to a command`)
		const result = handleCommand(cmd!, '14155550123', env)
		assert.ok(!/Unknown command/.test(result.reply), `${cmd} is handled`)
	}
})

test('commandFromButtonId rejects foreign or malformed ids', () => {
	assert.equal(commandFromButtonId(undefined), undefined)
	assert.equal(commandFromButtonId('yes'), undefined)
	assert.equal(commandFromButtonId('cmd:not-a-command'), undefined)
	assert.equal(commandFromButtonId('cmd:/status'), '/status')
})

test('/help and /menu return menu action; other commands do not', () => {
	assert.equal(wantsMenu('/help'), true)
	assert.equal(wantsMenu('/menu'), true)
	assert.equal(wantsMenu('/status'), false)
	assert.deepEqual(handleCommand('/menu', '14155550123', env).action, { kind: 'menu' })
	assert.deepEqual(handleCommand('/help', '14155550123', env).action, { kind: 'menu' })
	assert.match(handleCommand('/help', '14155550123', env).reply, /\/menu/)
	assert.equal(handleCommand('/status', '14155550123', env).action, undefined)
	assert.match(handleCommand('/help', '442071838750', env).reply, /restricted/)
})

test('renderMenu lists every command once with boxed layout and no emoji', () => {
	const text = renderMenu({ rng: () => 0 })
	assert.ok(text.startsWith('乂  *A K A N E  A I*'))
	for (const c of MENU) {
		assert.ok(text.includes(`*${c.title.toUpperCase().split('').join(' ')}*`), `${c.id} heading`)
		for (const e of c.entries) assert.ok(text.includes(`◦  ${e.command}`), `${e.command} listed`)
	}
	assert.equal(text.match(/┌/g)?.length, MENU.length)
	assert.equal(text.match(/└/g)?.length, MENU.length)
	assert.ok(text.includes(`${MENU.reduce((n, c) => n + c.entries.length, 0)} perintah`))
	assert.ok(!/\p{Extended_Pictographic}/u.test(text), 'no emoji')
	assert.equal(text.match(/\p{Extended_Pictographic}/gu), null)
	for (const g of GREETINGS) assert.ok(!/\p{Extended_Pictographic}/u.test(g))
	for (const b of menuButtons()) assert.ok(!/\p{Extended_Pictographic}/u.test(b.text), `${b.text} has no emoji`)
})

test('renderMenu category filter and unknown category', () => {
	const voice = renderMenu({ category: 'Suara' })
	assert.ok(voice.includes('◦  /voice') && voice.includes('◦  /personality') && !voice.includes('◦  /call'))
	assert.match(renderMenu({ category: 'nope' }), /Kategori nope tidak ada\. Pilihan: umum, panggilan, suara, memori\./)
	assert.deepEqual(MENU_CATEGORIES, ['umum', 'panggilan', 'suara', 'memori'])
})

test('greeting rotates with injected rng and stays stable at bounds', () => {
	assert.equal(renderMenu({ rng: () => 0 }).includes(GREETINGS[0]), true)
	assert.equal(renderMenu({ rng: () => 0.999999 }).includes(GREETINGS[GREETINGS.length - 1]), true)
})

test('/menu <kategori> is not a menu button action; /help is', () => {
	assert.equal(handleCommand('/menu suara', '14155550123', env).action, undefined)
	assert.match(handleCommand('/menu suara', '14155550123', env).reply, /\/voice/)
	assert.deepEqual(handleCommand('/menu', '14155550123', env).action, { kind: 'menu' })
})
