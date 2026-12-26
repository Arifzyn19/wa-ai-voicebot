# WhatsApp voice bot — Phase 01

Phase 00 calling POC plus Phase 01 connection layer. It pairs an owned WhatsApp account (code or QR), keeps auth across restarts, reconnects with backoff, calls only numbers explicitly listed in `ALLOWED_TEST_NUMBERS`, answers only allowlisted direct voice calls, plays an endless PCM test tone, counts received PCM bytes without saving audio, and hangs up after `CALL_TIMEOUT_MS`. Text commands are handled for the owner/admin only. No LLM, STT, TTS, memory, or recording yet.

## Text commands (Phase 01)

Send as a normal WhatsApp message to the paired account:

| Command | Effect |
|---|---|
| `/help` | List commands |
| `/status` | Connection state, active call, call timeout |
| `/call <number>` | Place a voice call to an allowlisted number (digits or `+digits`) |
| `/hangup` | End the active call |
| `/personality [id]` | List or set your personality |
| `/voice [id]` | List or set your TTS voice |
| `/model [name]` | Show or set your LLM model override (`default` clears) |
| `/memory [text]` | Show saved memory or save a long-term note |
| `/history` | Show your last stored turns |
| `/forget` | Delete all your stored history, preferences and notes |

Authorization: the bot's own account (self-chat) always; other numbers only if listed in `ADMIN_NUMBERS`. Being in `ALLOWED_TEST_NUMBERS` allows calls to/from you but does **not** grant command authority.

## Requirements

- Node.js 22.5+ (`node:sqlite` is used for optional memory).
- `baileys` 7.3.0, `baileys-voip` 0.1.3, `node-datachannel` 0.33.7.
- `node-datachannel` uses platform-specific native binaries (or a native build fallback). FFmpeg is only needed by `baileys-voip` for non-raw-PCM sources; this POC generates raw 16 kHz mono s16le in memory, so FFmpeg is not in the playback path.
- Tested host: Linux x86_64, Node v24.24.0, npm 11.21.3, FFmpeg 5.1.9. No target phone/WhatsApp account available in this environment.

## Run

1. `npm install`
2. `cp .env.example .env`; set `ALLOWED_TEST_NUMBERS` to the E.164 digits of your own test account/contact, with their consent. Default `PAIRING_MODE=code`: set `PAIRING_PHONE_NUMBER` to the account owner's country code + number, digits only. Or set `PAIRING_MODE=qr` to print a QR instead.
3. `npm test`
4. `npm run dev`; pair the owned account using the printed pairing code, or QR when `PAIRING_MODE=qr`.
5. From a second consenting WhatsApp account, call the paired account; or run `npm run dev -- --call 14155550123` using an allowlisted test number.

For code pairing, enter the displayed code in WhatsApp's Linked devices flow. The code is sensitive; never share it. The caller hears a test tone, not an AI. A call is limited to one concurrent session and 45 seconds by default (configurable up to 120 seconds). Incoming audio is counted in memory only. Logs contain call state and byte counts, never audio or credentials. Protect `data/auth`; do not commit it. Tell the test participant this is an automated audio test before calling.

## Phase 00 evidence

Reports: `docs/reports/PHASE-00-REPORT.md` (pairing, both call directions, duplex audio, hangup PASS on real devices), `PHASE-01-REPORT.md` (connection + text commands), `PHASE-02-REPORT.md` (modular call manager), `PHASE-03-REPORT.md` (VAD/barge-in pipeline, PASS live), `PHASE-04-REPORT.md` (STT: Deepgram + OpenAI-compatible), `PHASE-05-REPORT.md` (LLM), `PHASE-06-REPORT.md` (TTS + playback queue), `PHASE-07-REPORT.md` (real-time AI conversation, PASS live), `PHASE-08-REPORT.md` (personality & voice), `PHASE-09-REPORT.md` (memory), `PHASE-10-REPORT.md` (commands & per-user config), `PHASE-11-REPORT.md` (rate limiting & retry), `PHASE-12-REPORT.md` (production readiness). Local tests and static checks do not prove real WhatsApp transport — record sanitized evidence in the phase report before claiming PASS.
