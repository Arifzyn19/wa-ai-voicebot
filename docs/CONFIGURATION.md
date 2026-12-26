# Configuration

Configuration is read from environment variables (loaded from `.env` by `npm run dev` or passed by Docker/systemd). Blank values always fall back to the documented default.

## Core

| Variable | Default | Notes |
|---|---|---|
| `ALLOWED_TEST_NUMBERS` | — | Comma-separated E.164 digits (8–15, no `+`). Required. Only these numbers may call in, be called, or place `--call`. |
| `ADMIN_NUMBERS` | unset | Comma-separated E.164 digits allowed to run text commands. Unset means the bot's own account (self-chat) only. `ALLOWED_TEST_NUMBERS` never grants command authority. |
| `PAIRING_MODE` | `code` | `code` or `qr`. |
| `PAIRING_PHONE_NUMBER` | — | Required for `code` mode: account owner's number, digits only. |
| `AUTH_DIR` | `data/auth` | Baileys credential directory. Created with mode `0700`. Never commit. |
| `CALL_TIMEOUT_MS` | `45000` | Hard call cap, `5000`–`120000`. |
| `COMMAND_RATE_LIMIT_PER_MINUTE` | `20` | Per-sender text command limit, `1`–`600`. |

## Speech-to-text (STT)

Leave `STT_PROVIDER` empty to disable transcription. Requires `STT_PROVIDER` before LLM and TTS.

| Variable | Default | Notes |
|---|---|---|
| `STT_PROVIDER` | — | `deepgram` or `openai-compatible`. |
| `STT_API_KEY` | — | Falls back to `DEEPGRAM_API_KEY` for Deepgram. |
| `DEEPGRAM_API_KEY` | — | Shared with TTS when Deepgram is used. |
| `STT_BASE_URL` | provider default | `https://api.deepgram.com/v1` or `https://api.openai.com/v1`. |
| `STT_MODEL` | `nova-3` / `gpt-4o-mini-transcribe` | Provider model. |
| `STT_LANGUAGE` | unset | BCP-47 hint, e.g. `id`, `id-ID`, `en`. |
| `STT_TIMEOUT_MS` | `15000` | `500`–`120000`. |
| `STT_STREAMING` | `false` | SSE partial transcripts; only for OpenAI-compatible `gpt-transcribe` / `gpt-4o-transcribe*`. |
| `STT_PROMPT` | unset | Deepgram `keyterm` / OpenAI prompt. |

## LLM

Requires `STT_PROVIDER`.

| Variable | Default | Notes |
|---|---|---|
| `LLM_PROVIDER` | — | `openai-compatible` (any `/chat/completions` SSE endpoint: Gemini, OpenAI, local). |
| `LLM_API_KEY` | — | Provider key. |
| `LLM_BASE_URL` | `https://api.openai.com/v1` | OpenAI-compatible base URL. |
| `LLM_MODEL` | `gpt-4o-mini` | Model ID. |
| `LLM_TEMPERATURE` | unset | 0–2; omitted for reasoning models that reject it. |
| `LLM_MAX_COMPLETION_TOKENS` | unset | Positive integer. |
| `LLM_TIMEOUT_MS` | `20000` | `500`–`120000`. |
| `LLM_SYSTEM_PROMPT` | built-in AI disclosure prompt | Overridden by active personality prompt. |

Google AI Studio (free tier) example:

```env
LLM_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai/
LLM_MODEL=gemini-3.1-flash-lite
```

## Text-to-speech (TTS)

Requires STT and LLM.

| Variable | Default | Notes |
|---|---|---|
| `TTS_PROVIDER` | — | `deepgram` or `openai-compatible`. |
| `TTS_API_KEY` | — | Deepgram falls back to `DEEPGRAM_API_KEY` / `STT_API_KEY`. |
| `TTS_BASE_URL` | provider default | `https://api.deepgram.com/v1` or `https://api.openai.com/v1`. |
| `TTS_MODEL` | `flux-dewi-id` / `gpt-4o-mini-tts` | For Deepgram this is the voice model (`flux-*` uses `/v2/speak`, `aura-*` uses `/v1/speak`). |
| `TTS_VOICE` | `alloy` | OpenAI-compatible voice only. |
| `TTS_SPEED` | `1` | 0.25–4. |
| `TTS_TIMEOUT_MS` | `15000` | `500`–`120000`. |
| `TTS_MAX_CHARS` | `1000` | Per-chunk cap, 50–4096. |

## Personality & voice

| Variable | Default | Notes |
|---|---|---|
| `PERSONALITY` | `friendly` | `friendly`, `professional`, `casual`, `anime`, or an `id` from `PERSONALITIES_FILE`. |
| `VOICE_ID` | personality default | Must exist in the voice catalog for the active TTS provider. |
| `PERSONALITIES_FILE` | unset | JSON array of custom personalities (`id`, `name`, `description`, `systemPrompt`, `speakingStyle`, `language`, `defaultVoiceId`, optional `temperature`, `modelOverride`). |

Verified voices:

| Provider | Voice IDs |
|---|---|
| Deepgram Flux (Indonesian) | `flux-dewi-id`, `flux-fitri-id` (female); `flux-fajar-id`, `flux-rizky-id`, `flux-teguh-id` (male) |
| Deepgram Aura-2 (English) | `aura-2-thalia-en`, `aura-2-asteria-en`, `aura-2-luna-en`, `aura-2-orion-en` |
| OpenAI-compatible | `alloy`, `ash`, `coral`, `echo`, `nova`, `onyx`, `sage`, `shimmer` |

Per-user overrides set via `/personality`, `/voice`, `/model` are stored as memory preferences and take effect on the next call for that number.

## Memory (optional, off by default)

| Variable | Default | Notes |
|---|---|---|
| `MEMORY_ENABLED` | off | Set `true` to enable. Stores text only, never audio. Requires Node 22.5+. |
| `MEMORY_DB_PATH` | `data/memory.sqlite` | SQLite file; created `0600`. |
| `MEMORY_RETENTION_DAYS` | `30` | `1`–`3650`; expired rows are pruned on startup and after turns. |
| `MEMORY_MAX_TURNS` | `10` | `1`–`50`; prior turns loaded into each call. |

When enabled, stored preferences and up to 3 keyword-matched notes are injected into the system prompt per turn. `/forget` deletes all stored data for the sender.

## Operations

| Variable | Default | Notes |
|---|---|---|
| `HEALTH_PORT` | unset | Enables `GET /health` and `GET /status`. Unset = disabled. |
| `HEALTH_HOST` | `127.0.0.1` | Bind address. Keep on localhost or a private network — the endpoint has no auth. |

Health response: `{ connected, activeCall, callStartedAt?, uptimeSec, providers, memory, shuttingDown? }`. HTTP `200` when connected and running, `503` when disconnected or shutting down, `404` otherwise.

## Security notes

- Never commit `.env` or `data/`.
- Blank env values use defaults; leave optional strings empty rather than writing `"undefined"`.
- Validate edits with `npm test` and `npx tsc --noEmit` before deploying.
