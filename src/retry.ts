/** Retryable upstream HTTP statuses (rate limit / transient gateway errors). */
export const RETRYABLE_STATUS = new Set([429, 502, 503, 504])

export interface RetryOptions {
	/** Additional attempts after the first failure. Default 1. */
	retries?: number
	delayMs?: number
	signal?: AbortSignal
}

/**
 * Runs `request` and retries once (default) on RETRYABLE_STATUS.
 * Non-retryable responses are returned as-is for the caller to handle.
 * Abort is never retried; the caller maps AbortError to its own error type.
 */
export async function fetchWithRetry(
	request: () => Promise<Response>,
	options: RetryOptions = {}
): Promise<Response> {
	const retries = options.retries ?? 1
	const delayMs = options.delayMs ?? 400
	let response: Response | undefined
	for (let attempt = 0; attempt <= retries; attempt++) {
		response = await request()
		if (response.ok || attempt === retries || !RETRYABLE_STATUS.has(response.status)) return response
		await response.text().catch(() => '')
		await new Promise<void>(resolve => setTimeout(resolve, delayMs))
		if (options.signal?.aborted) return response
	}
	return response!
}

export interface RateLimitOptions {
	/** Max actions per key within the window. */
	max: number
	windowMs: number
	now?: () => number
}

/** Fixed-window per-key limiter (in memory). Used to throttle text commands per sender. */
export class RateLimiter {
	private readonly hits = new Map<string, { count: number; resetAt: number }>()
	private readonly now: () => number

	constructor(private readonly options: RateLimitOptions) {
		this.now = options.now ?? Date.now
	}

	/** Returns true when the action is allowed; increments the counter when allowed. */
	allow(key: string): boolean {
		const now = this.now()
		const entry = this.hits.get(key)
		if (!entry || entry.resetAt <= now) {
			this.hits.set(key, { count: 1, resetAt: now + this.options.windowMs })
			return true
		}
		if (entry.count >= this.options.max) return false
		entry.count++
		return true
	}

	reset(key?: string): void {
		if (key === undefined) this.hits.clear()
		else this.hits.delete(key)
	}
}
