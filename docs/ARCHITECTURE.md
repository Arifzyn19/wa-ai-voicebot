# Architecture

## Call pipeline

```
WhatsApp audio ──▶ AudioPipeline (RMS VAD, barge-in)
                        │ utterance (PCM)
                        ▼
                    SttManager ──▶ Deepgram /v1/listen | OpenAI-compatible /audio/transcriptions
                        │ text
                        ▼
                    ConversationContext (system prompt + memory + history)
                        │
                        ▼
                    runConversationTurn ──▶ LlmManager (SSE stream)
                        │ deltas
                        ▼
                    TextChunker (sentence / word boundaries)
                        │ sentence chunks
                        ▼
                    TtsManager (per chunk, ordered) ──▶ Deepgram /v1|/v2/speak | OpenAI-compatible /audio/speech
                        │ PCM 16 kHz mono s16le
                        ▼
                    QueuedPcmResource ──▶ AudioPlayer ──▶ WhatsApp RTP
```

Key invariants:

- **Endless playback.** When the queue is empty, `QueuedPcmResource` emits endless silence (`LiveTone(440, 0)`) so outgoing RTP never stops. Barge-in swaps to the silent keepalive rather than stopping the player — stopping would make WhatsApp terminate the call.
- **Barge-in.** `onSpeechStart` increments a generation counter and aborts in-flight STT/LLM/TTS; `interruptPlayback` clears the TTS queue. Audio from an older generation is dropped in `enqueueAudio`.
- **Error isolation.** STT, LLM, TTS, and greeting failures are logged and swallowed; the call stays alive.
- **AI transparency.** The greeting ("Halo, saya asisten AI…") and personality prompts state that the bot is an AI. A custom `greeting` / prompt may override the wording but not the requirement.
- **No recording.** Caller PCM is counted and dropped; transcripts are not logged by default; memory stores text only when explicitly enabled.

## Modules

| Path | Responsibility |
|---|---|
| `src/index.ts` | Entrypoint: env validation, provider wiring, WhatsApp socket, pairing, command routing, reconnect, shutdown. |
| `src/startup.ts` | Pure `validateStartupEnv(env, argv)` — fail-fast config validation. |
| `src/health.ts` | Optional HTTP `/health` and `/status` JSON snapshot. |
| `src/config.ts` | Phone normalization, allowlist parsing, JID → digits. |
| `src/commands.ts` | Pure command parser and authorization (owner + admins). |
| `src/menu.ts` | Pure menu renderer: categories, boxed layout, rotating greeting (no emoji), `wantsMenu`. |
| `src/buttons.ts` | Quick-reply button definitions for `/menu` and mapping a tapped button id back to a command. |
| `src/user-settings.ts` | Per-user `personality`, `voice`, `model` stored in memory preferences. |
| `src/retry.ts` | `fetchWithRetry` (429/502/503/504, 1 retry, never on abort) and fixed-window `RateLimiter`. |
| `src/calls/manager.ts` | `VoiceCallService`: single active call, allowlist, busy guard, timeout, VAD pipeline, barge-in, TTS playback queue. |
| `src/audio/` | `LiveTone` keepalive, `FrameSplitter`, RMS `Vad`, `AudioPipeline`, WAV helpers. |
| `src/ai/` | `LlmProvider`, `OpenAICompatibleLlm` (SSE), `LlmManager`, `ConversationContext`, `TextChunker`, `runConversationTurn`. |
| `src/stt/` | `TranscriptionProvider`, `DeepgramStt`, `OpenAICompatibleStt`, `SttManager`. |
| `src/tts/` | `TtsProvider`, `DeepgramTts`, `OpenAICompatibleTts`, `TtsManager`, `QueuedPcmResource`. |
| `src/personality/` | Presets, `Personality` type + validation, `PersonalityManager` (custom JSON loading). |
| `src/voices/` | Verified `VOICE_CATALOG`, `VoiceManager` (provider-aware resolution). |
| `src/memory/` | `MemoryManager`: seed context, record turns, preferences, long-term memory, retention, per-user delete. |
| `src/storage/` | `MemoryRepository` interface + `SqliteMemoryRepository` (`node:sqlite`). |

## Design choices

- **Node built-ins first.** `node:sqlite` for memory, `node:test` for tests, `node:http` for health, `fetch` for providers — no ORM, no web framework, no test framework.
- **Provider-agnostic interfaces.** LLM, STT, and TTS each sit behind a small interface; adding a provider means one file and a factory case.
- **Per-turn overrides.** `LlmOptions` and `SynthesisOptions` accept model/temperature/voice per request, so personality and per-user settings do not require separate provider instances.
- **Layered memory.** `MemoryRepository` abstracts storage; swapping SQLite for PostgreSQL leaves `MemoryManager` unchanged.
- **Blank env = default.** Optional strings always use `trim() || default`.
- **Safe logging.** Logs contain provider names, model IDs (non-secret), character counts, latency, byte counts, and call states. Phone numbers, transcripts, tokens, and audio are never logged.

## Data flow for per-user config

1. Text command (e.g. `/voice flux-fitri-id`) is authorized (owner/admin), rate-limited per sender, and validated against the live voice catalog.
2. `UserSettingsService.set` writes a preference keyed by sender digits via `MemoryManager`.
3. On the next call involving that number, `VoiceCallService` resolves the user's personality, voice (validated against the active TTS provider, fallback to default), and model override.
4. Overrides apply to the greeting, system prompt, LLM request, and all TTS chunks.

Without `MEMORY_ENABLED=true`, per-user mutations are refused with a clear message and the bot uses the global `.env` defaults.
