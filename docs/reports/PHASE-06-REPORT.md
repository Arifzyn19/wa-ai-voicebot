# Phase 06 — TTS Integration

**Status: PARTIAL** — provider TTS OpenAI-compatible, konversi WAV→PCM, playback queue yang tidak pernah berhenti (RTP keepalive), dan integrasi STT→LLM→TTS selesai; 35 unit test + typecheck + boot smoke PASS. Belum ada kredensial AI di `.env`, jadi suara jawaban AI pada panggilan nyata belum terverifikasi.

## Implementasi

- `src/tts/types.ts` — `TtsProvider.synthesize(text, { voice, speed, signal }) → raw s16le mono 16 kHz PCM`, `TtsError` (`empty_text | text_too_long | timeout | http | network | parse | config | aborted | audio_format`).
- `src/tts/audio.ts` — `wavToPcm`: parser RIFF/WAVE (fmt + data), downmix ke mono, resample linear ke 16 kHz; menolak format non-PCM.
- `src/tts/providers/openai-compatible.ts` — POST `${TTS_BASE_URL}/audio/speech` JSON (`model`, `input`, `voice`, `response_format: 'wav'`, `speed`), Bearer auth, timeout + abort, konversi WAV→PCM.
- `src/tts/queue.ts` — `QueuedPcmResource extends AudioResource`: `ended` selalu `false`, `readable` selalu `true`, mengeluarkan frame 60 ms dari antrean lalu **senyap endless** bila kosong; `enqueue(pcm)` & `clear()` untuk barge-in. Ini menjaga RTP tetap mengalir (menghentikan player memutus panggilan, lihat Phase 00).
- `src/tts/manager.ts` — `ttsConfigFromEnv`, `createTtsProvider`, `TtsManager` (batas panjang teks, log `TTS ... N PCM bytes` tanpa teks).
  - Env: `TTS_PROVIDER` (kosong = nonaktif; `openai-compatible`), `TTS_API_KEY`, `TTS_BASE_URL`, `TTS_MODEL` (default `gpt-4o-mini-tts`), `TTS_VOICE` (default `alloy`), `TTS_SPEED` (0.25–4), `TTS_TIMEOUT_MS`, `TTS_MAX_CHARS` (50–4096, default 1000).
  - Startup menolak `TTS_PROVIDER` tanpa `LLM_PROVIDER` + `STT_PROVIDER`.
- `src/calls/manager.ts` — alur penuh per utterance saat TTS aktif:
  - Tunggu dalam keheningan (tone dihentikan, RTP tetap hidup) saat STT→LLM→TTS berjalan agar tone tidak masuk ke mic.
  - Hasil TTS di-enqueue ke `QueuedPcmResource`, lalu `player.play(ttsResource)`.
  - Barge-in: `aiController.abort()` + `ttsResource.clear()` + resource senyap; antrean lama dibuang sehingga tidak ada audio basi masuk ke giliran berikutnya.
  - Tanpa TTS, perilaku Phase 03/05 (tone + log STT/LLM) tetap dipertahankan.
- `.env.example` ditambah blok TTS.

## File yang dibuat/diubah

- Dibuat: `src/tts/types.ts`, `src/tts/audio.ts`, `src/tts/providers/openai-compatible.ts`, `src/tts/queue.ts`, `src/tts/manager.ts`, `tests/tts.test.ts`, `docs/reports/PHASE-06-REPORT.md`
- Diubah: `src/calls/manager.ts`, `src/index.ts`, `.env.example`, `README.md`, `AGENTS.md`

## Dependency

Tidak ada dependency baru. Endpoint `/v1/audio/speech` diverifikasi via Context7 (OpenAI API). **Catatan:** model Speech OpenAI (`tts-1`, `tts-1-hd`, `gpt-4o-mini-tts`) dijadwalkan shutdown 6 Jan 2027; `TTS_MODEL`/`TTS_BASE_URL` dapat diarahkan ke model/endpoint pengganti atau provider kompatibel lain tanpa mengubah core.

## Testing

- `npm test` — 35 test, 0 gagal (5 test baru `tests/tts.test.ts` dengan HTTP server lokal): WAV↔PCM round-trip & resample, config validation, `/audio/speech` JSON+auth→PCM, HTTP 401 / timeout / empty / too-long / abort, `QueuedPcmResource` antrean + senyap + `clear()`. Test Phase 00–05 tetap lulus.
- `npx tsc --noEmit` — PASS.
- Boot smoke tanpa kredensial AI: PASS (`opened connection to WA`, tidak ada error).

## Known limitations

- Belum ada text chunking per kalimat: seluruh jawaban LLM disintesis dalam satu permintaan TTS (latensi lebih tinggi, Phase 07).
- Belum ada sapaan pembuka otomatis saat panggilan dijawab (Phase 07).
- Belum ada voice catalog / voice selection per personality (Phase 08).
- TTS yang dipakai harus mengembalikan WAV PCM; MP3/opus tidak didecode di Phase 06 (bisa ditambah lewat FFmpeg bila perlu).
- Belum ada retry (Phase 11).

## Security considerations

- API key hanya dari `.env`, tidak pernah di-log. Log hanya jumlah byte PCM.
- PCM jawaban hanya di antrean memori, tidak direkam ke disk.
- Barge-in membatalkan request dan membuang antrean lama.

## Remaining issues

1. Isi `STT_*`, `LLM_*`, `TTS_*` di `.env`, lalu uji panggilan nyata: bicara → transkrip → jawaban LLM → suara AI terdengar; uji barge-in saat AI berbicara; catat log tersanitasi (tanpa nomor/token/audio).
2. Lanjut Phase 07 (real-time conversation: chunking, sapaan AI, latency & failure tuning).

## Acceptance criteria

| Kriteria | Status | Bukti |
|---|---|---|
| Provider interface | PASS | `src/tts/types.ts` |
| Voice catalog / selection | belum (Phase 08) | `TTS_VOICE` env saja |
| Audio generation | PASS (unit) / PARTIAL (live) | `OpenAICompatibleTts` + WAV→PCM test |
| Streaming playback | PASS (queue) / PARTIAL (live) | `QueuedPcmResource` + unit test; SSE TTS belum dipakai |
| Barge-in & stale audio drop | PASS (unit) | `abort()` + `clear()` di call service |
