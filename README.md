# Akane AI — WhatsApp Voice Calling Bot

[![CI](https://github.com/Arifzyn19/wa-ai-voicebot/actions/workflows/ci.yml/badge.svg)](https://github.com/Arifzyn19/wa-ai-voicebot/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%3E%3D22.5-339933.svg)](package.json)

A self-hosted AI voice bot for WhatsApp. It pairs an owned WhatsApp account, answers and places allowlisted direct voice calls, and holds a real-time spoken conversation:

```
caller audio → VAD → STT → LLM → sentence chunking → TTS → WhatsApp audio
```

Built with [Baileys](https://github.com/WhiskeySockets/Baileys) + `baileys-voip`, Deepgram (STT and TTS), and any OpenAI-compatible LLM (Google Gemini, OpenAI, local servers). TypeScript, zero build step, no recording.

> **Unofficial protocol.** This uses the WhatsApp Web multi-device protocol through Baileys, not the official Business API. Use your own account, respect WhatsApp's Terms of Service, and only call people who have explicitly consented. Bulk dialing, spam, and impersonation are not supported.

## Features

- **Real-time calls** — answers allowlisted incoming direct calls, or places outgoing calls with `--call <number>`.
- **Barge-in** — the caller can interrupt mid-reply; playback never stops (silent keepalive keeps RTP flowing) and stale in-flight responses are dropped.
- **AI transparency** — spoken greeting identifies the bot as an AI, and every personality preset instructs the model to disclose it when asked.
- **Personality & voice** — built-in presets (friendly, professional, casual, anime) plus custom JSON personalities; per-personality system prompt, temperature, model override, and TTS voice. Voice catalog only contains verified provider voices.
- **Memory (optional)** — SQLite-backed conversation history across calls, user preferences, and long-term notes with retention and per-user delete.
- **Text commands** — owner/admin-only control over calls, personality, voice, model, memory, and history.
- **Provider-agnostic** — STT: Deepgram or OpenAI-compatible; LLM: any OpenAI-compatible `/chat/completions` with SSE streaming; TTS: Deepgram (Aura-2 / Flux, including Indonesian) or OpenAI-compatible.
- **Production touches** — per-sender command rate limiting, retry on transient upstream errors, optional health endpoint, graceful shutdown, fail-fast config validation, Docker image.
- **Privacy** — audio is never recorded or persisted. Transcripts are not logged by default and memory is off by default. Logs contain call state, byte counts, and character counts only.

## Requirements

- Node.js **22.5+** (24 recommended; `node:sqlite` is used for optional memory)
- An owned WhatsApp account to pair (code or QR)
- Provider credentials for the stages you enable: Deepgram (STT/TTS) and/or an OpenAI-compatible LLM endpoint

## Quick start

```bash
git clone https://github.com/Arifzyn19/wa-ai-voicebot.git
cd wa-ai-voicebot
npm install
cp .env.example .env
# edit .env — see Configuration below
npm test
npm run dev
```

On first run, pair the account:

- `PAIRING_MODE=code` (default): set `PAIRING_PHONE_NUMBER` and enter the printed pairing code under WhatsApp → Linked devices.
- `PAIRING_MODE=qr`: scan the printed QR code.

Then call the paired account from an allowlisted number, or run:

```bash
npm run dev -- --call 14155550123
```

Minimum useful `.env` for a working AI call (Indonesian, free-tier friendly):

```env
ALLOWED_TEST_NUMBERS=628xxxxxxxxxx
ADMIN_NUMBERS=628xxxxxxxxxx
PAIRING_MODE=code
PAIRING_PHONE_NUMBER=628xxxxxxxxxx

STT_PROVIDER=deepgram
DEEPGRAM_API_KEY=...
STT_LANGUAGE=id

LLM_PROVIDER=openai-compatible
LLM_API_KEY=...
LLM_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai/
LLM_MODEL=gemini-3.1-flash-lite

TTS_PROVIDER=deepgram
TTS_MODEL=flux-dewi-id
```

AI stages must be enabled in order: `STT_PROVIDER` → `LLM_PROVIDER` → `TTS_PROVIDER`. Leaving all three empty runs the original POC mode (endless test tone, no AI).

## Configuration

All configuration is via environment variables in `.env`; `.env.example` documents every option. Highlights:

| Variable | Purpose |
|---|---|
| `ALLOWED_TEST_NUMBERS` | Comma-separated E.164 digits allowed to call / be called. Required. |
| `ADMIN_NUMBERS` | Numbers allowed to run text commands (the bot's own account is always allowed). Calls alone do **not** grant command authority. |
| `PAIRING_MODE`, `PAIRING_PHONE_NUMBER` | `code` or `qr` pairing. |
| `CALL_TIMEOUT_MS` | Hard cap per call, 5000–120000 (default 45000). |
| `STT_PROVIDER`, `LLM_PROVIDER`, `TTS_PROVIDER` | `deepgram` / `openai-compatible`. Enable in order. |
| `STT_MODEL`, `STT_LANGUAGE`, `LLM_MODEL`, `LLM_BASE_URL`, `TTS_MODEL`, `TTS_VOICE` | Provider model and endpoint selection. Blank values fall back to defaults. |
| `PERSONALITY`, `VOICE_ID`, `PERSONALITIES_FILE` | Active personality (`friendly`, `professional`, `casual`, `anime`), optional voice override, optional custom personality JSON. |
| `MEMORY_ENABLED`, `MEMORY_DB_PATH`, `MEMORY_RETENTION_DAYS`, `MEMORY_MAX_TURNS` | Optional persistent memory. Off by default; requires Node 22.5+. |
| `COMMAND_RATE_LIMIT_PER_MINUTE` | Per-sender command limit (default 20). |
| `HEALTH_PORT`, `HEALTH_HOST` | Optional HTTP `GET /health` and `/status` endpoint (default bind `127.0.0.1`). |

Full reference: [`docs/CONFIGURATION.md`](docs/CONFIGURATION.md).

### Voices

Only voices that actually exist on the configured TTS provider are accepted:

- Deepgram Flux (Indonesian): `flux-dewi-id`, `flux-fitri-id` (female), `flux-fajar-id`, `flux-rizky-id`, `flux-teguh-id` (male)
- Deepgram Aura-2 (English): `aura-2-thalia-en`, `aura-2-asteria-en`, `aura-2-luna-en`, `aura-2-orion-en`
- OpenAI-compatible: `alloy`, `ash`, `coral`, `echo`, `nova`, `onyx`, `sage`, `shimmer`

See [`src/voices/catalog.ts`](src/voices/catalog.ts) for metadata.

## Text commands

Send as a WhatsApp message to the paired account. Owner (self-chat) and `ADMIN_NUMBERS` only. `/help` and `/menu` reply with a boxed category menu, the help image thumbnail, and quick-reply buttons (Status, Personality, Voice, Memory, History); tapping one runs the same command as typing it. `/menu <kategori>` (`umum`, `panggilan`, `suara`, `memori`) shows one category.

| Command | Effect |
|---|---|
| `/help`, `/menu` | List commands (with quick-reply buttons) |
| `/status` | Connection state, active call, call timeout |
| `/call <number>` | Place a call to an allowlisted number |
| `/hangup` | End the active call |
| `/personality [id]` | Show or set your personality |
| `/voice [id]` | Show or set your TTS voice |
| `/model [name]` | Show or set your LLM model override (`default` clears) |
| `/memory [text]` | Show saved memory or save a long-term note |
| `/history` | Show your last stored turns |
| `/forget` | Delete all your stored history, preferences, and notes |

Per-user settings (`/personality`, `/voice`, `/model`) require `MEMORY_ENABLED=true` and apply to calls involving that number.

## Docker

```bash
docker build -t akane-ai .
docker run --rm --env-file .env -p 127.0.0.1:8080:8080 -v "$PWD/data:/app/data" akane-ai
```

The image runs as non-root `node`, keeps auth and the memory database in `/app/data` (mode 0700), and exposes a `HEALTHCHECK` against `/health` when `HEALTH_PORT=8080` is set.

## Architecture

```
src/
  index.ts               entrypoint: pairing, command wiring, reconnect, shutdown
  startup.ts             startup env validation (fail-fast)
  health.ts              optional HTTP health endpoint
  commands.ts            pure command parser and authorization
  config.ts              phone / allowlist / JID helpers
  retry.ts               fetchWithRetry + RateLimiter
  user-settings.ts       per-user overrides on top of memory preferences
  calls/manager.ts       VoiceCallService: single active call, VAD pipeline, barge-in, TTS playback
  audio/                 frame splitting, RMS VAD, AudioPipeline, LiveTone keepalive
  ai/                    LlmProvider, OpenAICompatibleLlm (SSE), context, chunker, conversation turn
  stt/                   SttManager + Deepgram / OpenAI-compatible providers
  tts/                   TtsManager + Deepgram / OpenAI-compatible providers, QueuedPcmResource
  personality/           presets, validation, custom JSON loader
  voices/                verified voice catalog + provider-aware resolver
  memory/                history, preferences, long-term memory, retention
  storage/               MemoryRepository interface + SQLite implementation
tests/                   node:test suites (no framework)
docs/                    configuration, architecture, deployment, phase reports
```

Details: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md). Each phase's implementation notes, test results, and live evidence are in [`docs/reports/`](docs/reports/).

## Development

```bash
npm test                        # node:test via tsx
npx tsc --noEmit                # typecheck (tsx runs TS directly; no build)
node --import tsx --test tests/retry.test.ts   # single test file
npm run dev                     # node --env-file=.env --import tsx src/index.ts
```

Use `.js` extensions on relative imports (NodeNext ESM). Blank env values fall back to defaults; never use `??` for optional strings.

## Deployment

See [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) for host setup, systemd, reverse proxy guidance for the health endpoint, and operational checks.

## Security

See [`SECURITY.md`](SECURITY.md). Key rules:

- Never commit `.env` or `data/auth/` (WhatsApp credentials). Both are gitignored.
- Never log or persist audio, pairing codes, QR data, or tokens.
- Only call numbers listed in `ALLOWED_TEST_NUMBERS`, with consent.
- The health endpoint has no authentication — keep it bound to localhost or a private network.

## Contributing

See [`CONTRIBUTING.md`](CONTRIBUTING.md). Issues and pull requests are welcome; keep changes consistent with the existing phase/test style.

## Disclaimer

This project is not affiliated with, endorsed by, or connected to WhatsApp, Meta, Deepgram, OpenAI, Google, or any other provider. "WhatsApp" is a trademark of its respective owner. You are responsible for complying with applicable terms and laws, including call-recording and AI-disclosure rules in your jurisdiction.

## License

[MIT](LICENSE) © 2026 Arifzyn19
