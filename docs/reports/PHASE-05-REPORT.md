# Phase 05 — LLM Integration

**Status: PARTIAL** — provider OpenAI-compatible dengan SSE streaming, context window, manajer config/error, dan integrasi STT→LLM di panggilan selesai; 30 unit test + typecheck PASS. Belum ada `LLM_API_KEY` / `STT_API_KEY` di `.env`, jadi jawaban LLM pada panggilan nyata belum terverifikasi.

## Implementasi

- `src/ai/types.ts` — `LlmProvider.complete(messages, { signal, onDelta })`, `ChatMessage`, `LlmError` (`empty_text | timeout | http | network | parse | config | aborted`).
- `src/ai/providers/openai-compatible.ts` — POST `${LLM_BASE_URL}/chat/completions` (`stream: true`), SSE `choices[0].delta.content` → `onDelta`, `[DONE]`, `max_completion_tokens` (bukan `max_tokens` yang deprecated), `temperature` opsional, Bearer auth, timeout/abort, error code terpisah.
- `src/ai/context.ts` — `ConversationContext` per panggilan: system prompt selalu di indeks 0, batas `maxTurns` (10) dan `maxChars` (8000), pesan terpanjang di-clip, history tertua dibuang.
- `src/ai/llm.ts` — `llmConfigFromEnv`, `createLlmProvider`, `LlmManager` (validasi prompt kosong, log hanya `N chars` tanpa teks).
  - Default system prompt (Bahasa Indonesia) menyatakan bot adalah **AI**, jawab singkat untuk didengarkan — memenuhi syarat transparansi.
  - Env: `LLM_PROVIDER` (kosong = nonaktif; `openai-compatible`), `LLM_API_KEY`, `LLM_BASE_URL`, `LLM_MODEL` (default `gpt-4o-mini`), `LLM_TEMPERATURE`, `LLM_MAX_COMPLETION_TOKENS`, `LLM_TIMEOUT_MS`, `LLM_SYSTEM_PROMPT`.
  - Startup menolak `LLM_PROVIDER` tanpa `STT_PROVIDER`.
- `src/calls/manager.ts` — pada setiap utterance: STT → `context.add('user', text)` → `LlmManager.complete(context.messages())` → `context.add('assistant', reply)`. Satu `AbortController` per giliran membatalkan STT **dan** LLM saat barge-in/end; error diisolasi tanpa memutus panggilan.
- `.env.example` ditambah blok LLM.

## File yang dibuat/diubah

- Dibuat: `src/ai/types.ts`, `src/ai/context.ts`, `src/ai/providers/openai-compatible.ts`, `src/ai/llm.ts`, `tests/llm.test.ts`, `docs/reports/PHASE-05-REPORT.md`
- Diubah: `src/calls/manager.ts`, `src/index.ts`, `.env.example`, `README.md`, `AGENTS.md`

## Dependency

Tidak ada dependency baru; memakai `fetch` + SSE parsing bawaan. Endpoint diverifikasi via Context7 (OpenAI `/v1/chat/completions`, `stream: true`, `delta.content`, `max_completion_tokens`).

## Testing

- `npm test` — 30 test, 0 gagal (4 test baru `tests/llm.test.ts` dengan HTTP server lokal): context trimming, config validation, SSE delta + auth + `max_completion_tokens`, HTTP 429 / timeout / abort / empty prompt. Test Phase 00–04 tetap lulus.
- `npx tsc --noEmit` — PASS.
- Boot smoke tanpa LLM/STT: PASS (tidak ada perubahan perilaku).

## Known limitations

- Belum ada TTS, jadi jawaban LLM baru berupa teks di log (`LLM openai-compatible: N chars`), belum terdengar oleh caller (Phase 06).
- Belum ada text chunking / kalimat per kalimat untuk TTS (Phase 06/07).
- Belum ada personality/voice/memory (Phase 08/09) atau per-user config (Phase 10).
- System prompt default tidak di-log; transkrip & jawaban tidak di-log teksnya secara default.

## Security considerations

- API key hanya dari `.env`, tidak pernah di-log. Log hanya jumlah karakter.
- Konteks per panggilan hidup di memori dan hilang saat panggilan berakhir (belum ada persistensi).
- Abort controller mencegah hasil LLM lama masuk ke giliran setelah barge-in.

## Remaining issues

1. Isi `STT_PROVIDER`, `STT_API_KEY`, `LLM_PROVIDER`, `LLM_API_KEY`, lalu verifikasi live: bicara → `STT ... N chars` → `LLM ... N chars`, dan uji barge-in saat LLM sedang streaming.
2. Lanjut Phase 06 (TTS + playback queue) agar jawaban terdengar.

## Acceptance criteria

| Kriteria | Status | Bukti |
|---|---|---|
| Custom OpenAI-compatible provider | PASS (unit) / PARTIAL (live) | `OpenAICompatibleLlm` + local SSE test |
| Streaming response | PASS (unit) / PARTIAL (live) | `onDelta` test |
| Conversation context | PASS | `ConversationContext` + unit test |
| Model configuration | PASS | `LLM_MODEL` / `LLM_TEMPERATURE` / env validation |
| Timeout dan retry | PASS (timeout) / belum retry | `LLM_TIMEOUT_MS`, `AbortSignal.timeout`; retry menyusul di Phase 11 |
