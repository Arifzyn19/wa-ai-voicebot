import { createServer, type Server } from 'node:http'

export interface HealthSnapshot {
	connected: boolean
	activeCall: boolean
	callStartedAt?: number
	uptimeSec: number
	providers: { stt?: string; llm?: string; tts?: string }
	memory: boolean
	/** Set when the process is shutting down; health returns 503. */
	shuttingDown?: boolean
}

export interface HealthServerOptions {
	port: number
	host?: string
	snapshot: () => HealthSnapshot
}

/** Optional HTTP health endpoint (GET /health and /status). No PII, no secrets. */
export async function startHealthServer(options: HealthServerOptions): Promise<{ server: Server; close: () => Promise<void> }> {
	const server = createServer((req, res) => {
		const path = (req.url ?? '/').split('?')[0]
		if (req.method !== 'GET' || (path !== '/health' && path !== '/status')) {
			res.writeHead(404, { 'Content-Type': 'application/json' })
			res.end(JSON.stringify({ error: 'not_found' }))
			return
		}
		const snap = options.snapshot()
		const status = !snap.connected || snap.shuttingDown ? 503 : 200
		res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
		res.end(JSON.stringify(snap))
	})
	await new Promise<void>((resolve, reject) => {
		server.once('error', reject)
		server.listen(options.port, options.host ?? '127.0.0.1', () => resolve())
	})
	return {
		server,
		close: () => new Promise<void>(resolve => {
			server.closeAllConnections?.()
			server.close(() => resolve())
		})
	}
}
