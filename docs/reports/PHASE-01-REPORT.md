# Phase 01 — WhatsApp Connection

**Status: PARTIAL** — code, unit tests, typecheck and a live boot PASS. Connection on the Phase 01 build reuses the persisted Phase 00 session and reaches `open` (evidence below). Reconnection after a forced disconnect and live command handling from a phone are still outstanding, so the phase is not claimed as PASS yet.

## Implementation

- Connection layer existed from Phase 00 and is retained (no rewrite): `makeWASocket` + `useMultiFileAuthState(authDir)`, `creds.update` → `saveCreds`, `connection.update` → pairing code (`PAIRING_MODE=code`) or QR (`qr`), reconnect after 3 s unless `loggedOut`, `AUTH_DIR` created with mode `0700`.
- Added Phase 01 text commands. Parsing and authorization are a pure module (`src/commands.ts`), so they are unit-testable without WhatsApp:
  - `/help`, `/status`, `/call <E.164 digits or +digits>`, `/hangup`.
  - Authorization: the bot's own account (digits from `sock.user.id`) plus `ADMIN_NUMBERS`. `ALLOWED_TEST_NUMBERS` grants call permission only; it is **not** command authority.
  - When `ADMIN_NUMBERS` is unset, commands work only from the bot's self-chat.
  - `/call` reuses the existing allowlist check and single-call guard (`callBusy`); `/hangup` calls `call.hangup()` on the active call.
  - Replies are informational only and never echo phone numbers or credentials. Command logging records the command name and an `allowlisted|unauthorized` marker, no sender number.
- `src/index.ts` now tracks `connected` (for `/status`), `selfNumber` (from `sock.user.id` on `open`), and wires `messages.upsert` (`type === 'notify'`, direct `@s.whatsapp.net` jids, own echoes ignored) into `handleCommand`.
- `digitsFromJid` added to `src/config.ts` (strips device suffix, rejects `@g.us` and malformed ids).
- `.env.example` documents `ADMIN_NUMBERS`; README documents the command set and the authority model.

## Files created / changed

- Created: `src/commands.ts`, `tests/commands.test.ts`, `docs/reports/PHASE-01-REPORT.md`
- Changed: `src/config.ts` (`digitsFromJid`), `src/index.ts` (command wiring, connection state), `.env.example`, `README.md`, `AGENTS.md`

## Dependencies

None added. Uses existing `baileys` 7.3.0 event API (`messages.upsert`, `connection.update`, `sock.user`, `sendMessage`), verified against the Baileys v7 docs via Context7.

## Testing

- `npm test` — 8 tests, 0 failures (`tests/config.test.ts`, `tests/tone.test.ts`, `tests/commands.test.ts`).
- New coverage: jid → digits extraction, authorization matrix (self / admin / plain allowlist member / empty), `/help`, `/status` with and without an active call, `/call` usage/format/allowlist/busy/accepted paths, `/hangup` with and without a call, unknown command, non-slash text.
- `npx tsc --noEmit` — PASS.

## Execution evidence

- `npm run dev` boot smoke on the Phase 01 build: PASS. Log showed `connected to WA` → `logging in...` → `pre-keys` … `opened connection to WA` → app log `WhatsApp connected. POC only: consented allowlist, audible test tone, no AI or recording.` and `Own LID session created` within ~1.5 s. This proves persistent auth reuse and the `connection.update` open path; the process was stopped afterwards.
- Phase 00 evidence for pairing, outgoing/incoming calls and bidirectional audio remains valid (`PHASE-00-REPORT.md`).

## Known limitations

- Only four commands exist. `/personality`, `/voice`, `/model`, `/memory`, `/history`, `/settings` arrive in later phases.
- Command replies for non-commands are not sent (no AI chat yet).
- Single-process, no rate limiting on commands; a single active call; allowlist required at startup.
- Incoming calls without phone-number identity (LID-only) are rejected by design.

## Security considerations

- Admins must be set explicitly in `ADMIN_NUMBERS`; the call allowlist does not confer command rights.
- Tokens/QR/pairing codes never logged. `data/auth` stays `0700` and gitignored.
- Command handler validates phone format (8–15 E.164 digits) and allowlist membership before any call is placed.

## Remaining issues

1. Revalidate from a phone: `/status`, `/call` to an allowlisted number, `/hangup`, a rejected command from a non-admin number, and reconnect after a forced disconnect (e.g. airplane mode).
2. Record sanitized evidence (no numbers, no tokens) in this report and move status to PASS.
3. Add command rate limiting in Phase 11.

## Acceptance criteria

| Criterion | Status | Evidence |
|---|---|---|
| Project setup (TS, ESM, strict, tsx) | PASS | `tsconfig.json`, `npm test`, `npx tsc --noEmit` |
| QR pairing | PASS (Phase 00) | Phase 00 report; not re-run on Phase 01 build |
| Persistent authentication | PASS (Phase 00) | `useMultiFileAuthState(data/auth)`, Phase 00 runs reused the session |
| Reconnection | PASS (Phase 00) / unverified now | Reconnect path present; forced-disconnect test outstanding |
| Connection events | PASS | `connection.update` handling (open/close, loggedOut, restart delay), `connected` flag |
| Basic message commands | PARTIAL | Implemented + unit tested; live session started, no command sent yet |

Next phase (Phase 02 audio foundation) is already validated by Phase 00 evidence; proceed only after the live command check above is recorded.
