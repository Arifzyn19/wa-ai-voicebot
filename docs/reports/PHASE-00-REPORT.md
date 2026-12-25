# Phase 00 — Research & Technical Validation

**Status: PASS (POC scope)** — Baileys `7.3.0` + `baileys-voip` `0.1.3` validated on a real account: pairing, outgoing and incoming direct voice calls, send and receive audio, and clean hangup. AI integration not started (by design for Phase 00).

## Implementation

- Confirmed official Baileys `7.3.0` and `baileys-voip` `0.1.3`; package engines declare Node.js `>=20.0.0`.
- `baileys-voip` peer-depends on `baileys ^7.2.0`; its `node-datachannel >=0.33.6` peer is optional. POC pins `node-datachannel 0.33.7` explicitly for Node relay transport.
- Baileys owns WhatsApp auth/socket; `createCallManager(sock)` adds VoIP. Documented APIs: `calls.place(jid)`, `calls.on('incoming')`, `offer.accept()/reject()`, `call.subscribe(player)`, `call.receiver.subscribe(peer)`, `call.hangup()`, `entersState(..., CallStatus.Active, timeout)`.
- Documented audio boundary: signed 16-bit little-endian PCM, mono, 16 kHz, 960 samples / 60 ms. MLow runs in WASM; Opus fallback uses the package's Rust implementation.
- `node-datachannel` provides native/platform-specific binaries, with native build tooling as fallback. FFmpeg is needed for non-raw audio resource conversion; raw PCM playback avoids that path. Video's FFmpeg/libx264 requirements are out of scope.
- `baileys-voip` is new. Its upstream design notes unit/fake-host coverage but identifies live WhatsApp relay calls as not yet verified by that design snapshot; README says calls were tested against real clients. This discrepancy requires independent real-device testing.
- POC: QR/pairing-code auth, multi-file persistence, reconnect, allowlisted direct voice calls, one concurrent call, endless PCM test tone, in-memory receive-byte count, call timeout and hangup. No recording and no AI.
- Pairing setup supports both Baileys pairing code (`PAIRING_MODE=code`, default; `PAIRING_PHONE_NUMBER`) and QR (`PAIRING_MODE=qr`). Pairing code is requested once for an unregistered session per process.

## Files

- `package.json`, `tsconfig.json`, `.env.example`, `.gitignore`
- `src/index.ts`, `src/config.ts`, `src/audio/tone.ts`, `src/qrcode-terminal.d.ts`
- `tests/config.test.ts`, `tests/tone.test.ts`, `README.md`
- `docs/reports/PHASE-00-REPORT.md`

## Dependencies

- Runtime: `baileys@7.3.0`, `baileys-voip@0.1.3`, `node-datachannel@0.33.7`, `qrcode-terminal@0.12.0`.
- Development: TypeScript, tsx, Node types.
- No FFmpeg dependency for raw-PCM POC playback; FFmpeg present on inspection host (`5.1.9`).

## Testing / execution evidence

- `npm view` verified package versions, Node engine declarations, peer dependencies, and `node-datachannel` platform optional packages.
- Runtime inspection: Node `v24.24.0`, npm `11.21.3`, Linux x86_64, FFmpeg `5.1.9`.
- Official v7.3.0 Baileys VoIP README, package metadata, example and design docs inspected; Context7 queried for Baileys v7.3.0 call/auth APIs.
- `npm install`: PASS (61 packages; npm audit reported 0 vulnerabilities; npm warned three install scripts require explicit approval, but package imports and native binding load succeeded).
- `npm test`: PASS (3 tests, 0 failures), including generated tone format/content checks and allowlist validation.
- `npx tsc --noEmit`: PASS.
- `npm test` also covers the endless tone: it emits non-silent 16 kHz frames and never ends (3/3 PASS).
- Runtime import smoke: PASS for `baileys`, `baileys-voip`, audio player/resource, `StreamType.Raw`, `CallStatus.Active`, `entersState`, and native `node-datachannel.PeerConnection` binding.
- Pairing code/live connection: PASS per user screenshot. WhatsApp Linked Devices showed the bot session, while terminal showed Baileys sync events. Screenshot not copied to the repository.
- Outgoing call: PASS per user report/screenshot; active WhatsApp voice call shown and call transport acknowledged.
- Test audio send: playback started in active call (`test tone playback started` in terminal); screenshot does not independently confirm audible tone, so audible delivery still needs caller confirmation.
- Monitored outgoing run in this workspace: PASS signaling (`offering -> ringing -> active -> ended`), raw test playback started, receiver counted `1,148,160` PCM bytes, and the call emitted `ended`. The process was stopped by the 60-second harness timeout after call end because the socket remained alive; no bot process remains running. Audio content/audibility was not inspected or stored.
- Post-run `npm test`: PASS (3/3); `npx tsc --noEmit`: PASS.
- Incoming-call attempt from user: bot answered, then caller showed “Menghubungkan ulang…” and call ended after several seconds. The matching background log output had no incoming/call events (only prior run), so the failure cause is not yet determined. Bot restarted with end-reason/media-stats logging for one more controlled attempt.
- Two subsequent incoming attempts: each reached `active`, started test-tone playback, then ended with `endReason: {"by":"peer","reason":"terminate"}`. Media stats showed `rtpReceived` 120–154, decoded frames 138–237, `srtpUnprotectFailed: 0`, `inboundDropped: 0`; `audioFramesDelivered: 0`. The peer termination reason is generic and does not identify why WhatsApp terminated. One out-of-operating-point 10 ms frame warning appeared; not enough evidence to call it causal.
- POC receiver setup corrected to subscribe after `Active` without pinning a specific peer JID, matching the documented moving-peer audio feed. This addresses incoming PCM subscription timing/identity; it is not established as the cause of the remote call termination.
- Incoming retest after receiver correction: call reached `active`, playback started, then peer ended with `{"by":"peer","reason":"terminate"}`. Receiver counted `1,077,120` PCM bytes; stats: `rtpReceived` 217, `audioFramesDecoded` 327, `audioFramesDelivered` 0. Receiver byte count is non-zero, but that alone does not establish intelligible/audible audio. The correction did not resolve termination.
- Root cause confirmed by retest: the finite 2-second file finished, the player went idle, outgoing RTP stopped, and WhatsApp terminated the call. The official tester never runs dry, which is why it stayed up. POC now plays an endless tone with `noSubscriber: 'play'`.
- Post-fix incoming call: reached `active`, logged `continuous test tone playing`, and stayed up until the POC's own 45-second timeout hung up (`endReason: {"by":"local"}`). Stats: `rtpReceived` 268, `audioFramesDecoded` 390. User confirmed the call worked. The previous peer `terminate` did not recur.
- Official `baileys-voip-tester` reused the linked account successfully; user reports the active outgoing call remained up and audio worked. Screenshots show `active, outgoing` and live call controls. Tester's exact audio checklist results were not exported.
- Follow-up tester retest: outgoing voice call stayed `active`; `Incoming` showed up to `1400 ms` of loud sound in the trailing 2-second window, then `980 ms`. User confirmed audio works. Tester log: `call ringing -> call active`, then a later call ended `{"by":"local"}`. This validates bidirectional media transport in the official tester.
- This validates the installed Baileys/VoIP stack for the tester's call path. The POC's separate incoming-call failure was later traced to its finite tone and fixed; the tester never ran dry because it plays an endless resource.
- Pairing code API also verified against official Baileys v7.3.0 pairing-code documentation.
- Full user-side audio check: done in the tester and POC runs; user confirmed audio. Conversational quality (latency, overlap, accents) is untested because no AI pipeline exists yet.
- Standalone POC incoming-call stability: PASS after the endless-tone fix; one live incoming call stayed active until the POC timeout hung it up locally.
- Evidence is one live call per direction plus tester runs, all on one account/device. Repeat on a second device/platform before relying on it in production.

## Acceptance criteria

| Criterion | Status | Evidence |
|---|---|---|
| Connect to WhatsApp account via pairing code | PASS | User-provided screenshot shows a linked session and live sync events |
| Outgoing voice call | PASS | User screenshot/report shows an active call and transport acknowledgment |
| Receive caller audio | PASS | Tester: inbound loud audio 1400 ms/2 s, user-confirmed; POC decoded 390 frames |
| Send audio to caller | PASS | Tester: user-confirmed audible; POC endless tone keeps RTP flowing, call stays up |
| Bidirectional audio in one session | PASS | Stable active call with inbound audio plus confirmed outbound audio |
| Hang up cleanly | PASS | POC timeout hangup produced `{"by":"local"}` and a clean `ended` |

## Known limitations / security

- Test tone only; no AI/STT/LLM/TTS. Not a usable bot yet.
- No live WhatsApp/OS compatibility claim. Verify `node-datachannel` install and relay connectivity on each target OS/device pairing.
- Incoming allowlist requires a phone-number identity; calls surfaced only as LID are rejected by design.
- Consent must be obtained out-of-band before the test; recipient hears a tone, not an AI disclosure. No audio is persisted.
- Auth state contains account credentials; `.gitignore` excludes it, directory mode set to `0700`. Keep host encrypted and access restricted. Screenshot shows verbose sync metadata; redact identifiers and never share pairing codes, QR data or raw logs.
- This uses the unofficial WhatsApp Web protocol. Respect WhatsApp terms and account-owner authorization; no bulk dialing.

## Remaining issues

1. Install dependencies, run `npm test`, `npx tsc --noEmit`; fix any compatibility issues.
2. Pairing code and outgoing call confirmed by user screenshot/report; retain sanitized evidence only.
3. Repeat the flow on a second device/platform and record it; then start Phase 01.
4. Record WhatsApp client versions, OS, `node-datachannel` load result, call states, audio byte counts, and outcomes without secrets/audio or phone numbers.
5. Reclassify only after all six acceptance criteria pass; otherwise remain PARTIAL/BLOCKED.
