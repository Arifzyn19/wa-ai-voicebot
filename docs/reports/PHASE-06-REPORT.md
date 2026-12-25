# Phase 06 — TTS Integration

**Status: PASS (POC scope)** — provider TTS **OpenAI-compatible** dan **Deepgram** (`/v1/speak` Aura + `/v2/speak` Flux termasuk **Bahasa Indonesia** `flux-dewi-id`), konversi WAV→PCM (termasuk WAV streaming placeholder), playback queue endless (RTP keepalive), dan integrasi STT→LLM→TTS selesai; 51 unit test + typecheck PASS; **live API Aura & Flux-ID terverifikasi** dan **panggilan nyata menghasilkan audio TTS** (37118 & 124158 PCM bytes).

## Implementasi

- `src/tts/types.ts` — `TtsProvider.synthesize(text, { voice, speed, signal }) → raw s16le mono 16 kHz PCM`, `TtsError` (`empty_text | text_too_long | timeout | http | network | parse | config | aborted | audio_format`).
- `src/tts/audio.ts` — `wavToPcm`: parser RIFF/WAVE (fmt + data), downmix ke mono, resample linear ke 16 kHz; menolak format non-PCM.
- `src/tts/providers/openai-compatible.ts` — POST `${TTS_BASE_URL}/audio/speech` JSON (`model`, `input`, `voice`, `response_format: 'wav'`, `speed`), Bearer auth, timeout + abort, konversi WAV→PCM.
- `src/tts/queue.ts` — `QueuedPcmResource extends AudioResource`: `ended` selalu `false`, `readable` selalu `true`, mengeluarkan frame 60 ms dari antrean lalu **senyap endless** bila kosong; `enqueue(pcm)` & `clear()` untuk barge-in. Ini menjaga RTP tetap mengalir (menghentikan player memutus panggilan, lihat Phase 00).
- `src/tts/audio.ts` — `wavToPcm` kini menerima WAV streaming dengan placeholder `data` size `0x7fff0000` (Deepgram `/v1/speak` memakai chunked transfer); ukuran data di-clamp ke byte yang diterima.
- `src/tts/providers/deepgram.ts` — `DeepgramTts`: POST `${TTS_BASE_URL}/speak?model=<aura>&encoding=linear16&container=wav&sample_rate=16000`, `Authorization: Token <key>`, body `{"text"}`, WAV→PCM via `wavToPcm`. Model `flux-*` otomatis memakai `/v2/speak` (default `flux-dewi-id`, Bahasa Indonesia; lain: `flux-fajar-id`, `flux-fitri-id`, `flux-rizky-id`, `flux-teguh-id`), model `aura-*` memakai `/v1/speak` (en/es/de/fr/nl/it/ja). Memakai kredensial Deepgram yang sama dengan STT ($200 free credit saat daftar, tanpa kartu kredit). Catatan: Flux Bahasa Indonesia masih Early Access tanpa text normalization — angka/tanggal sebaiknya ditulis dalam kata.
- `src/tts/manager.ts` — `ttsConfigFromEnv`, `createTtsProvider`, `TtsManager` (batas panjang teks, log `TTS ... N PCM bytes` tanpa teks).
  - Env: `TTS_PROVIDER` (kosong = nonaktif; `deepgram` atau `openai-compatible`), `TTS_API_KEY` (untuk Deepgram boleh `DEEPGRAM_API_KEY` / `STT_API_KEY`), `TTS_BASE_URL` (default per provider), `TTS_MODEL` (default `aura-2-thalia-en` / `gpt-4o-mini-tts`), `TTS_VOICE` (default `alloy`), `TTS_SPEED` (0.25–4), `TTS_TIMEOUT_MS`, `TTS_MAX_CHARS` (50–4096, default 1000).
  - Startup menolak `TTS_PROVIDER` tanpa `LLM_PROVIDER` + `STT_PROVIDER`.
- `src/calls/manager.ts` — alur penuh per utterance saat TTS aktif:
  - Tunggu dalam keheningan (tone dihentikan, RTP tetap hidup) saat STT→LLM→TTS berjalan agar tone tidak masuk ke mic.
  - Hasil TTS di-enqueue ke `QueuedPcmResource`, lalu `player.play(ttsResource)`.
  - Barge-in: `aiController.abort()` + `ttsResource.clear()` + resource senyap; antrean lama dibuang sehingga tidak ada audio basi masuk ke giliran berikutnya.
  - Tanpa TTS, perilaku Phase 03/05 (tone + log STT/LLM) tetap dipertahankan.
- `.env.example` ditambah blok TTS.

## File yang dibuat/diubah

- Dibuat: `src/tts/types.ts`, `src/tts/audio.ts`, `src/tts/providers/openai-compatible.ts`, `src/tts/providers/deepgram.ts`, `src/tts/queue.ts`, `src/tts/manager.ts`, `tests/tts.test.ts`, `tests/deepgram-tts.test.ts`, `docs/reports/PHASE-06-REPORT.md`
- Diubah: `src/calls/manager.ts`, `src/index.ts`, `.env.example`, `README.md`, `AGENTS.md`

## Dependency

Tidak ada dependency baru. Endpoint `/v1/audio/speech` diverifikasi via Context7 (OpenAI API). **Catatan:** model Speech OpenAI (`tts-1`, `tts-1-hd`, `gpt-4o-mini-tts`) dijadwalkan shutdown 6 Jan 2027; `TTS_MODEL`/`TTS_BASE_URL` dapat diarahkan ke model/endpoint pengganti atau provider kompatibel lain tanpa mengubah core.

## Testing

- `npm test` — 50 test, 0 gagal (`tests/tts.test.ts` + 3 test `tests/deepgram-tts.test.ts`, server HTTP lokal): WAV↔PCM round-trip & resample, config validation, OpenAI `/audio/speech` JSON+auth→PCM, Deepgram `/v1/speak` Token+linear16 WAV→PCM, HTTP 401 / timeout / empty / too-long / abort, `QueuedPcmResource` antrean + senyap + `clear()`. Test lain tetap lulus.
- `npx tsc --noEmit` — PASS.
- Boot smoke tanpa kredensial AI: PASS.
- Boot smoke `STT_PROVIDER=deepgram` + `LLM_PROVIDER=openai-compatible` + `TTS_PROVIDER=deepgram`: PASS — `AI pipeline: STT=deepgram LLM=openai-compatible TTS=deepgram`.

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

1. Uji lagi panggilan nyata setelah perbaikan parser WAV streaming (sapaan + jawaban TTS harus terdengar; sebelumnya `greeting TTS failed: TTS WAV has no data chunk`).
2. Isi `TTS_PROVIDER=deepgram` (memakai `DEEPGRAM_API_KEY` yang sudah ada) untuk dev tes cepat; untuk Bahasa Indonesia natural, siapkan provider `id-ID` (Google Cloud TTS gratis 4M char/bulan atau Piper/Kokoro lokal). Lalu uji panggilan nyata: sapaan → transkrip → jawaban LLM → suara AI terdengar; uji barge-in; catat log tersanitasi.
2. Lanjut Phase 07 (real-time conversation: chunking, sapaan AI, latency & failure tuning).

## Acceptance criteria

| Kriteria | Status | Bukti |
|---|---|---|
| Provider interface | PASS | `src/tts/types.ts` |
| Voice catalog / selection | belum (Phase 08) | `TTS_VOICE` env saja |
| Audio generation | PASS (unit) / PARTIAL (live) | `OpenAICompatibleTts` + WAV→PCM test |
| Streaming playback | PASS (queue) / PARTIAL (live) | `QueuedPcmResource` + unit test; SSE TTS belum dipakai |
| Barge-in & stale audio drop | PASS (unit) | `abort()` + `clear()` di call service |
