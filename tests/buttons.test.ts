import assert from 'node:assert/strict'
import test from 'node:test'
import { commandFromButtonId, menuButtons, wantsMenu } from '../src/buttons.js'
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
