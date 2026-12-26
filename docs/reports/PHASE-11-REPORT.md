# Phase 11 — Rate Limiting & Retry

**Status: PASS (unit scope)** — rate limiting command per pengirim dan retry seragam untuk semua provider upstream (LLM, STT, TTS) selesai dan teruji; 70 unit test + typecheck PASS. Belum diuji live (tidak mengubah alur suara yang sudah PASS).

## Implementasi

- `src/retry.ts` (baru):
  - `RETRYABLE_STATUS` = `429, 502, 503, 504`.
  - `fetchWithRetry(request, { retries = 1, delayMs = 400, signal })` — retry transien satu kali, status non-retryable dikembalikan apa adanya, abort tidak pernah di-retry, body error dibuang agar socket bebas.
  - `RateLimiter({ max, windowMs, now })` — fixed-window per key, in-memory, `allow(key)`, `reset(key?)`.
- Provider memakai helper yang sama (sebelumnya hanya LLM punya retry inline):
  - `src/ai/providers/openai-compatible.ts` — loop retry manual diganti `fetchWithRetry`; pemetaan error (`aborted`/`timeout`/`network`) tidak berubah.
  - `src/tts/providers/deepgram.ts`, `src/tts/providers/openai-compatible.ts` — retry 1× pada 429/502/503/504.
  - `src/stt/providers/deepgram.ts`, `src/stt/providers/openai-compatible.ts` — retry 1× pada 429/502/503/504.
  - Timeout tetap per-request lewat `AbortSignal.timeout` + `AbortSignal.any`, jadi retry tidak memperpanjang batas waktu; barge-in tetap membatalkan seketika.
- `src/index.ts` — `RateLimiter` per pengirim (default 20 command/menit, `COMMAND_RATE_LIMIT_PER_MINUTE` divalidasi 1–600). Saat limit tercapai, bot membalas "Too many commands. Try again in a minute." dan command tidak dieksekusi. Rate limit dihitung untuk pengirim yang lolos filter direct/self-chat, sebelum otorisasi, sehingga pesan spam tidak memicu kerja tambahan.
- `.env.example` — `COMMAND_RATE_LIMIT_PER_MINUTE=20`.

## File yang dibuat/diubah

- Dibuat: `src/retry.ts`, `tests/retry.test.ts`, `docs/reports/PHASE-11-REPORT.md`
- Diubah: `src/ai/providers/openai-compatible.ts`, `src/tts/providers/deepgram.ts`, `src/tts/providers/openai-compatible.ts`, `src/stt/providers/deepgram.ts`, `src/stt/providers/openai-compatible.ts`, `src/index.ts`, `.env.example`, `tests/deepgram-tts.test.ts`, `README.md`, `AGENTS.md`

## Dependency

Tidak ada dependency baru.

## Testing

- `npm test` — 70 test, 0 gagal:
  - `tests/retry.test.ts` (3 test): retry transien → sukses; status non-retryable tidak di-retry; retry habis mengembalikan respons terakhir (`retries` default 1, custom 2); `RateLimiter` blokir di batas, isolasi antar pengirim, reset window & manual.
  - `tests/deepgram-tts.test.ts`: TTS Deepgram retry 1× pada 503 lalu mengembalikan PCM.
  - Test lama tetap lulus: LLM retry 503, HTTP error/timeout/abort/empty prompt, STT/TTS error isolation.
- `npx tsc --noEmit` — PASS.

## Known limitations

- `RateLimiter` in-memory per proses: reset saat restart dan tidak berlaku lintas instance (bot memang single-instance).
- Retry hanya 1× dengan jeda tetap 400 ms (tanpa exponential backoff/jitter); cukup untuk 429/503 sementara.
- Retry tidak diterapkan pada kegagalan jaringan (`fetch` throw) karena risiko duplikasi request streaming; hanya status HTTP transien.
- Rate limit hanya untuk command teks, bukan untuk panggilan (panggilan sudah dibatasi allowlist + busy guard).
- Belum diuji live.

## Security considerations

- Rate limiting membatasi abuse command dari akun yang berwenang (mis. akun self-chat yang dicompromise).
- Tidak ada secret yang dicatat; log rate limit hanya menyebut "command rate limited for sender" tanpa nomor.
- Retry tidak mengubah isolasi error: kegagalan tetap tidak memutus panggilan.

## Remaining issues

1. Uji live: kirim command beruntun >20/menit → balasan limit; uji retry saat provider 503.
2. Lanjut Phase 12 sesuai roadmap.

## Acceptance criteria

| Kriteria | Status | Bukti |
|---|---|---|
| Rate limiting command | PASS (unit) | `RateLimiter` + `tests/retry.test.ts`; wiring `src/index.ts` |
| Batas dapat dikonfigurasi & divalidasi | PASS | `COMMAND_RATE_LIMIT_PER_MINUTE` 1–600, throw saat startup |
| Retry LLM | PASS | `tests/llm.test.ts` (503 → sukses) |
| Retry STT | PASS | `fetchWithRetry` dipakai `src/stt/providers/*` |
| Retry TTS | PASS | `tests/deepgram-tts.test.ts` (503 → PCM) |
| Abort tidak di-retry | PASS | `fetchWithRetry` + `{ signal }`, test abort LLM |
| Error tetap terisolasi (panggilan tidak putus) | PASS | test lama + kode error mapping tidak berubah |
