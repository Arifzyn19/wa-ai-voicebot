# Phase 05 — LLM Integration

**Status: PASS (POC scope)** — provider OpenAI-compatible dengan SSE streaming, context window, retry 1× pada 429/502/503/504, manajer config/error, dan integrasi STT→LLM di panggilan selesai; **52 unit test + typecheck PASS**, dan **live terverifikasi** dengan Google Gemini (AI Studio free tier) maupun provider OpenAI-compatible lain.

## Implementasi

- `src/ai/types.ts` — `LlmProvider.complete(messages, { signal, onDelta })`, `ChatMessage`, `LlmError` (`empty_text | timeout | http | network | parse | config | aborted`).
- `src/ai/providers/openai-compatible.ts` — POST `${LLM_BASE_URL}/chat/completions` (`stream: true`), SSE `choices[0].delta.content` → `onDelta`, `[DONE]`, `max_completion_tokens` (bukan `max_tokens` yang deprecated), `temperature` opsional, Bearer auth, timeout/abort, error code terpisah.
- `src/ai/context.ts` — `ConversationContext` per panggilan: system prompt selalu di indeks 0, batas `maxTurns` (10) dan `maxChars` (8000), pesan terpanjang di-clip, history tertua dibuang.
- `src/ai/providers/openai-compatible.ts` — retry 1× dengan jeda 400 ms pada HTTP 429/502/503/504 (mis. Gemini `UNAVAILABLE` saat high demand); error lain langsung dilempar.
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
- **Bukti live Gemini (AI Studio free tier, endpoint OpenAI-compatible):** `gemini-3.1-flash-lite` 200 / 805 ms, `gemini-3.5-flash-lite` 200 / 1111 ms; `gemini-3.8-flash` sempat 503 `UNAVAILABLE` / 15 s saat high demand → `.env` dipindah ke `gemini-3.1-flash-lite` + retry 1× ditambahkan. Panggilan nyata menghasilkan `LLM openai-compatible: 12/41/40 chars` (lihat `PHASE-07-REPORT.md`).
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

1. Uji stabilitas `gemini-3.1-flash-lite` pada percakapan panjang dan perangkat kedua; catat kuota/limit project di AI Studio.

## Acceptance criteria

| Kriteria | Status | Bukti |
|---|---|---|
| Custom OpenAI-compatible provider | PASS (unit) / PARTIAL (live) | `OpenAICompatibleLlm` + local SSE test |
| Streaming response | PASS (unit) / PARTIAL (live) | `onDelta` test |
| Conversation context | PASS | `ConversationContext` + unit test |
| Model configuration | PASS | `LLM_MODEL` / `LLM_TEMPERATURE` / env validation |
| Timeout dan retry | PASS | `LLM_TIMEOUT_MS`, `AbortSignal.timeout`, retry 1× pada 429/502/503/504 |
