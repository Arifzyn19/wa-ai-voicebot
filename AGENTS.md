# AGENTS.md

WhatsApp voice-call bot. Phase 00 (calling POC), Phase 01 (connection + text commands), Phase 02 (modular call manager), Phase 03 (VAD/barge-in audio pipeline, live-verified), Phase 04 (STT), Phase 05 (LLM), Phase 06 (TTS), Phase 07 (real-time AI conversation) are **live-verified** end-to-end on WhatsApp; Phase 08 (personality & voice) is implemented and unit-tested; Phase 09 (memory), Phase 10 (commands & per-user config), and Phase 11 (rate limiting & retry) and Phase 12 (production readiness) are implemented and unit-tested. Pairs an owned WhatsApp account via Baileys + `baileys-voip`, answers/places allowlisted direct calls, plays an endless PCM tone, counts received bytes, hangs up on timeout, handles `/help /status /call /hangup` texts plus Phase 10 `/personality /voice /model /memory /history /forget`. Read `docs/reports/PHASE-00-REPORT.md`, `PHASE-01-REPORT.md`, `PHASE-02-REPORT.md`, `PHASE-03-REPORT.md`, `PHASE-04-REPORT.md`, `PHASE-05-REPORT.md`, `PHASE-06-REPORT.md`, `PHASE-07-REPORT.md`, `PHASE-08-REPORT.md`, `PHASE-09-REPORT.md`, `PHASE-10-REPORT.md`, and `PHASE-11-REPORT.md`, and `PHASE-12-REPORT.md` before changing call or command logic.

## Commands

```bash
npm test                          # node --test via tsx; no watch, no frameworks
npm run typecheck                 # tsc --noEmit (no build step; tsx runs TS directly)
node --import tsx --test tests/tone.test.ts   # single test file
npm run dev                       # = node --env-file=.env --import tsx src/index.ts
npm start                         # same as dev, for production/Docker use
npm run dev -- --call 14155550123 # place an outgoing call (must be allowlisted)
```

Run `npm test` and `npx tsc --noEmit` after changes. Both currently pass.

## Gotchas

- Free dev LLM: Google AI Studio OpenAI-compatible (`LLM_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai/`, `LLM_MODEL=gemini-3.1-flash-lite`; `gemini-3.8-flash` sometimes 503 `UNAVAILABLE` under high demand). `OpenAICompatibleLlm` retries once on 429/502/503/504.
- Utterance `durationMs` is derived from PCM length, not wall-clock chunk timestamps: receiver can batch multiple 60 ms frames per chunk.
- Phase 08: `PERSONALITY` (friendly/professional/casual/anime or custom JSON via `PERSONALITIES_FILE`), optional `VOICE_ID`; voices must exist in `VOICE_CATALOG` for the active TTS provider (Deepgram Flux-ID, Aura-2, OpenAI built-ins only). `VoiceCallService` applies personality system prompt, temperature/modelOverride, and resolved TTS voice.
- Phase 10.5: `/menu` (alias `/help`) renders a boxed category menu (`src/menu.ts`, `renderMenu({category})`, rotating greeting via injectable `rng`, no emoji) and sends Baileys `replyButtons` quick replies (`src/buttons.ts`, id `cmd:/...`) with `assets/help.jpg` as the header image; `/menu <kategori>` returns one category as plain text. Inbound `interactiveResponseMessage` is read via `getInteractiveResponse(message)` and mapped with `commandFromButtonId` before normal command handling. Non-menu replies stay plain text; button send failure falls back to text.
- Phase 12: `src/startup.ts` centralizes startup env validation (`validateStartupEnv`); `src/health.ts` serves optional `GET /health|/status` when `HEALTH_PORT` is set (bind `HEALTH_HOST`, default `127.0.0.1`, 503 when disconnected/shutting down, no PII); `src/index.ts` does idempotent `shutdown()` on SIGINT/SIGTERM. `Dockerfile` runs `node --import tsx src/index.ts` as non-root with `/app/data` 0700; `.dockerignore` excludes `.env`/`data`/tests.
- Phase 11: `src/retry.ts` provides `fetchWithRetry` (retry 1× on 429/502/503/504, never on abort; used by all LLM/STT/TTS providers) and `RateLimiter` (text commands, keyed by sender, default 20/min via `COMMAND_RATE_LIMIT_PER_MINUTE`).
- Phase 10: per-user overrides (`personality`, `voice`, `model`) live in memory preferences via `UserSettingsService` and require `MEMORY_ENABLED=true`; resolved at call start in `VoiceCallService` (voice validated against `ttsProvider`, fallback to default). `/forget` calls `clearUser(from)`; `history`/`summary` feed `/history` and `/memory`.
- Phase 09: `MEMORY_ENABLED=true` enables `MemoryManager` over SQLite (`node:sqlite`, Node >= 22.5, file `0600` in `data/`). Stores text turns per phone digits only (never audio), seeds `MEMORY_MAX_TURNS` prior turns into each call, injects stored preferences + top-3 keyword-matched memories into the system prompt per turn, auto-prunes after `MEMORY_RETENTION_DAYS`. Default off.
- Deepgram TTS chooses `/v2/speak` for `flux-*` models (Indonesian: `flux-dewi-id`, `flux-fajar-id`, `flux-fitri-id`, `flux-rizky-id`, `flux-teguh-id`) and `/v1/speak` for `aura-*`. Deepgram streams WAV with placeholder `data` size `0x7fff0000`; `wavToPcm` clamps to received bytes.
- AI pipeline is off by default: enable in order `STT_PROVIDER` → `LLM_PROVIDER` → `TTS_PROVIDER` (startup rejects skipping a prerequisite). Speech path: greeting TTS on answer → VAD utterance → STT → streaming LLM + `TextChunker` (sentence/word boundaries) → ordered incremental TTS → `QueuedPcmResource` (endless silence when empty, so RTP never stops). Barge-in bumps `generation`, aborts STT/LLM/TTS and clears the queue so late chunks are dropped; latency logged per turn.
- STT providers: `deepgram` (`STT_API_KEY` or `DEEPGRAM_API_KEY`, default `nova-3`, `POST /v1/listen` with `Authorization: Token`, WAV body; per-utterance pre-recorded, not WebSocket) and `openai-compatible` (SSE `stream=true` only for `gpt-transcribe`/`gpt-4o-transcribe*`, not `whisper-1`). Transcripts are not logged by default; STT errors are isolated so calls never drop.
- **Never stop playback to interrupt.** `VoiceCallService` swaps to an endless silent `LiveTone(440, 0)` on barge-in to keep RTP flowing; `player.stop()`/pause would drop the call.
- **Endless playback is required.** If the `AudioResource` ends, the player goes idle, outgoing RTP stops, and WhatsApp terminates the call. `LiveTone` in `src/audio/tone.ts` overrides `ended`/`readable` to never end; `createAudioPlayer({ behaviors: { noSubscriber: 'play' } })` is also needed. Do not replace with a finite file.
- Audio wire format: signed 16-bit LE PCM, mono, 16 kHz, 960 samples / 60 ms (`FRAME_SAMPLES`, `SAMPLE_RATE`, `FRAME_MS` from `baileys-voip`). Use raw PCM; FFmpeg is only needed for non-raw sources (not in the playback path).
- Import with `.js` extensions (`./config.js`) — NodeNext ESM resolution, even though files are `.ts`.
- **Validation at startup throws and exits.** `src/index.ts` rejects: empty `ALLOWED_TEST_NUMBERS`, `PAIRING_MODE` other than `code|qr`, missing `PAIRING_PHONE_NUMBER` in code mode, `CALL_TIMEOUT_MS` outside 5000–120000, non-allowlisted `--call`. Phones must be 8–15 digits, no `+`.
- `npm run dev` reads only `.env` via `--env-file`; tests do not load `.env`.
- Incoming calls only matched by phone-number identity (`offer.callerPn`); LID-only calls are rejected by design. Groups/video and concurrent calls are rejected.
- Command authorization is **owner (self) + `ADMIN_NUMBERS` only**. `ALLOWED_TEST_NUMBERS` is call authority, not command authority — do not fold them together. Unset `ADMIN_NUMBERS` = self-only, as the README states; `commandEnv`'s allowlist fallback is a test default that `index.ts` never uses.
- Command parsing/authorization lives in `src/commands.ts` (pure, tested); `src/index.ts` only wires socket → `handleCommand` → actions. Keep new commands pure there.
- Self-chat commands arrive with `key.fromMe=true`; `index.ts` only accepts `fromMe` when the jid is the bot's own PN/LID, and resolves `@lid` senders via `key.remoteJidAlt`. Do not blanket-skip `fromMe` or `@lid`.
- Pinned versions matter: `baileys` 7.3.0, `baileys-voip` 0.1.3 (`^7.2.0` peer), `node-datachannel` 0.33.7 (optional peer, pinned for relay transport). Native binaries per platform.

## Security / do not

- Never commit `.env`, `data/auth/` (WhatsApp credentials, dir is `0700`), or logs containing phone numbers/pairing codes/QR. Never log or persist audio. Never print secrets from `.env`.
- Only call/answer numbers explicitly listed in `ALLOWED_TEST_NUMBERS` with out-of-band consent. This uses the unofficial WhatsApp Web protocol.

## Layout

`src/index.ts` — entrypoint: socket, pairing, command wiring, reconnect, signal handlers. `src/calls/manager.ts` — `VoiceCallService` (single active call: allowlist, busy guard, timeout, tone playback, PCM byte counting); `src/calls/state.ts` — session type. `src/commands.ts` — pure command parser/auth. `src/config.ts` — phone/allowlist/jid helpers. `src/audio/tone.ts` — `LiveTone(hz, amplitude)` (amplitude 0 = endless silence keepalive); `src/audio/frames.ts` — local `FrameSplitter`; `src/audio/vad.ts` — RMS VAD; `src/audio/pipeline.ts` — `AudioPipeline` (VAD events, barge-in, metrics). `src/ai/` — `LlmProvider`, `OpenAICompatibleLlm` (SSE), `ConversationContext`, `LlmManager`, `TextChunker`, `runConversationTurn`; `src/stt/` — `TranscriptionProvider`, `OpenAICompatibleStt` (WAV multipart + optional SSE) + `DeepgramStt` (WAV `/v1/listen`), `SttManager`; `src/storage/` — `MemoryRepository` + SQLite impl; `src/memory/manager.ts` — history/preferences/long-term memory + retention; `src/personality/` — presets + custom JSON loader; `src/voices/` — verified catalog + provider-aware resolver; `src/tts/` — `TtsProvider`, `OpenAICompatibleTts` + `DeepgramTts` (`/v1/speak` Aura; `/v2/speak` Flux for `flux-*` incl. Indonesian `flux-dewi-id`; linear16 WAV→PCM), `QueuedPcmResource` (endless keepalive), `TtsManager`. `tests/*.test.ts` — `node:test` + `assert/strict`, import from `../src/*.js`.
