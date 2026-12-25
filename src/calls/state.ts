import { CallStatus, type Call } from 'baileys-voip'

export interface CallSession {
	call: Call
	direction: 'incoming' | 'outgoing'
	startedAt: number
	/** Incoming PCM bytes from the peer; counted, never stored. */
	receivedBytes: number
}

export function isEnded(call: Call): boolean {
	return call.status === CallStatus.Ended
}
