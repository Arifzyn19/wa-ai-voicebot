/**
 * Streams LLM text deltas into TTS-sized chunks without splitting words.
 * Prefers sentence ends, then clause punctuation, then spaces.
 */
export class TextChunker {
	private buffer = ''
	private readonly maxChars: number
	private readonly hardLimit: number

	constructor(maxChars = 180) {
		this.maxChars = maxChars
		this.hardLimit = maxChars * 2
	}

	push(delta: string): string[] {
		if (!delta) return []
		this.buffer += delta
		const chunks: string[] = []
		for (;;) {
			const cut = this.findCut()
			if (cut < 0) break
			const chunk = this.buffer.slice(0, cut).trim()
			this.buffer = this.buffer.slice(cut).trimStart()
			if (chunk) chunks.push(chunk)
		}
		return chunks
	}

	flush(): string | undefined {
		const rest = this.buffer.trim()
		this.buffer = ''
		return rest || undefined
	}

	private findCut(): number {
		if (this.buffer.length <= this.maxChars) return -1
		const limit = Math.min(this.buffer.length, this.hardLimit)
		const sentence = this.lastBoundary(/[.!?](?:\s|$)/g, limit)
		if (sentence > 0) return sentence
		const clause = this.lastBoundary(/[,;:](?:\s|$)/g, limit)
		if (clause > 0) return clause
		const space = this.lastBoundary(/\s/g, limit)
		if (space > 0) return space
		// No whitespace before hardLimit: emit the whole buffer to avoid unbounded growth.
		return this.buffer.length >= this.hardLimit ? this.buffer.length : -1
	}

	private lastBoundary(pattern: RegExp, limit: number): number {
		let found = -1
		for (const match of this.buffer.slice(0, limit).matchAll(pattern)) {
			const end = match.index + match[0].length
			if (end >= this.maxChars && end <= limit) found = end
		}
		return found
	}
}
