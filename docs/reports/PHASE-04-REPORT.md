# Phase 04 — STT Integration

**Status: PARTIAL** — interface provider, implementasi OpenAI-compatible (JSON + SSE streaming), manajer konfigurasi/error, dan integrasi ke pipeline panggilan selesai; 26 unit test + typecheck + boot smoke PASS. Belum ada kredensial STT di `.env`, jadi transkripsi pada panggilan WhatsApp nyata belum terverifikasi.

## Implementasi

- `src/stt/types.ts` — `TranscriptionProvider` (`name`, `supportsStreaming`, `transcribe(pcm, options)`), `TranscribeOptions` (`language`, `signal`, `onPartial`), `SttError` dengan kode `empty_audio | timeout | http | network | parse | config | aborted`.
- `src/stt/wav.ts` — `pcmToWav`: membungkus PCM s16le mono 16 kHz menjadi WAV RIFF minimal untuk endpoint `/audio/transcriptions`.
- `src/stt/providers/openai-compatible.ts` — POST `${STT_BASE_URL}/audio/transcriptions` multipart (`file`, `model`, `language`, `prompt`, `response_format=json`), Bearer auth.
  - SSE streaming (`stream=true`, `transcript.text.delta` → `onPartial`, `transcript.text.done`) hanya untuk model `gpt-transcribe` / `gpt-4o-transcribe*`, sesuai dokumentasi OpenAI (whisper-1 tidak mendukung `stream`).
  - Timeout via `AbortSignal.timeout`, pembatalan via `AbortSignal.any` dengan signal panggilan.
  - Error payload dibatasi 200 karakter; API key tidak pernah dimasukkan ke pesan error/log.
- `src/stt/providers/deepgram.ts` — `DeepgramStt`: POST `${STT_BASE_URL}/listen?model=nova-3&smart_format=true[&language=...][&keyterm=...]` dengan `Authorization: Token <key>`, `Content-Type: audio/wav`, body WAV dari `pcmToWav`; mengambil `results.channels[0].alternatives[0].transcript`. Streaming WebSocket belum dipakai; tiap utterance VAD dikirim sebagai satu request pre-recorded.
- `src/stt/manager.ts` — `sttConfigFromEnv`, `createSttProvider`, `SttManager`:
  - Env: `STT_PROVIDER` (kosong = nonaktif; `deepgram` atau `openai-compatible`), `STT_API_KEY` (untuk Deepgram boleh `DEEPGRAM_API_KEY`), `STT_BASE_URL` (default per provider: `https://api.deepgram.com/v1` / `https://api.openai.com/v1`), `STT_MODEL` (default `nova-3` / `gpt-4o-mini-transcribe`), `STT_LANGUAGE` (ISO-639-1 atau BCP-47 seperti `id`, `id-ID`), `STT_TIMEOUT_MS` (500–120000, default 15000), `STT_STREAMING` (hanya OpenAI-compatible), `STT_PROMPT` (Deepgram `keyterm` / OpenAI `prompt`).
  - Validasi audio kosong & batas ukuran (default 30 s), log hanya `provider: N chars` (teks transkrip tidak dicetak secara default agar ucapan pengguna tidak tersimpan).
- `src/calls/manager.ts` — integrasi:
  - Setiap `utterance` dari VAD dikirim ke `SttManager.transcribe` secara asinkron; kegagalan STT di-log dengan kode dan **tidak** memutus panggilan (tone tetap jalan).
  - `onSpeechStart` membatalkan transkripsi yang masih berjalan (`AbortController`), sehingga audio/ hasil lama tidak masuk ke respons berikutnya. `Ended` juga membatalkan.
- `src/index.ts` — inisialisasi STT saat startup (log aman: provider/model/streaming, tanpa key).
- `.env.example` — blok konfigurasi STT tanpa secret.

## File yang dibuat/diubah

- Dibuat: `src/stt/types.ts`, `src/stt/wav.ts`, `src/stt/providers/openai-compatible.ts`, `src/stt/providers/deepgram.ts`, `src/stt/manager.ts`, `tests/stt.test.ts`, `tests/deepgram-stt.test.ts`, `docs/reports/PHASE-04-REPORT.md`
- Diubah: `src/calls/manager.ts`, `src/index.ts`, `.env.example`, `README.md`, `AGENTS.md`

## Dependency

Tidak ada dependency baru; memakai `fetch`, `FormData`, `Blob`, `AbortSignal.any` bawaan Node 20+. Dokumentasi endpoint diverifikasi via Context7: OpenAI `/v1/audio/transcriptions` (`stream` hanya untuk `gpt-transcribe`/`gpt-4o-transcribe*`) dan Deepgram `/v1/listen` pre-recorded (`Authorization: Token`, `Content-Type: audio/wav`, `results.channels[0].alternatives[0].transcript`).

## Testing

- `npm test` — 38 test, 0 gagal (6 test `tests/stt.test.ts` + 3 test `tests/deepgram-stt.test.ts`, semua memakai server HTTP lokal tanpa jaringan eksternal):
  - OpenAI-compatible: header WAV, config/env, multipart + auth + language + JSON, SSE partial/done, HTTP 401, timeout, empty audio, oversize, abort, log char-count tanpa teks.
  - Deepgram: config/env + `DEEPGRAM_API_KEY` fallback, `/v1/listen` query + Token auth + WAV body + ekstraksi transkrip, HTTP 401, timeout, response tanpa transkrip, empty audio, abort.
  - Test Phase 00–03 dan 05–06 tetap lulus.
- `npx tsc --noEmit` — PASS.
- Boot smoke `npm run dev` (tanpa `STT_PROVIDER`): PASS, STT nonaktif tanpa error.
- Boot smoke `STT_PROVIDER=deepgram STT_API_KEY=... STT_LANGUAGE=id`: PASS — log `STT enabled: provider=deepgram model=nova-3 streaming=false` dan `opened connection to WA` (tanpa memanggil API Deepgram).

## Hasil testing

| Pemeriksaan | Hasil |
|---|---|
| `npm test` | PASS (26/26) |
| `npx tsc --noEmit` | PASS |
| Boot smoke tanpa kredensial STT | PASS |
| Transkripsi live dengan provider nyata | Belum diuji (`STT_API_KEY` kosong) |

## Bukti eksekusi

- Unit test memakai HTTP server lokal yang memeriksa isi multipart dan mengalirkan SSE; bukti protokol terverifikasi tanpa memanggil API luar.
- Log Phase 03 tetap menjadi bukti pipeline VAD/barge-in pada panggilan nyata (3 utterance tertangkap).

## Known limitations

- Dua provider nyata: `deepgram` (pre-recorded per utterance) dan `openai-compatible`. Deepgram WebSocket streaming belum diimplementasi; provider lokal/custom lain belum ada; interface sudah disiapkan.
- Streaming bersifat partial-transcript per permintaan utterance (SSE dari provider), bukan streaming STT kontinu real-time per frame; VAD menentukan batas utterance.
- Transkrip tidak dicetak di log secara default; belum diteruskan ke LLM (Phase 05).
- Tanpa kredensial STT, bot tetap berjalan seperti Phase 03.
- Batas utterance 30 s; `maxBytes` default 960000 B.

## Security considerations

- API key hanya dari `.env` (gitignored), tidak pernah di-log atau dimasukkan ke pesan error.
- Audio tidak direkam/didisimpan; hanya dikirim dalam memori ke endpoint STT yang dikonfigurasi pengguna.
- Teks transkrip tidak di-log default (`STT_LOG_TEXT` tidak ditambahkan ke env; `SttManager.logText = false`).
- Pembatalan in-flight request pada barge-in/end mencegah hasil lama masuk ke giliran berikutnya.

## Remaining issues

1. Isi `STT_PROVIDER=deepgram` + `DEEPGRAM_API_KEY` (atau `STT_API_KEY`) + `STT_LANGUAGE=id-ID` di `.env`, lalu uji panggilan nyata: bicara → log `STT deepgram: N chars`; uji pula `openai-compatible` bila diperlukan, serta error (key salah/timeout) agar panggilan tetap hidup.
2. Tambah provider lokal / custom HTTP bila diperlukan (Phase 10+/plugin).
3. Lanjut Phase 05 (LLM) setelah bukti live STT tercatat.

## Acceptance criteria

| Kriteria | Status | Bukti |
|---|---|---|
| Provider interface | PASS | `src/stt/types.ts`, `TranscriptionProvider` |
| Transcription | PASS (unit) / PARTIAL (live) | `OpenAICompatibleStt` + local HTTP test |
| Streaming bila tersedia | PASS (unit) / PARTIAL (live) | SSE `transcript.text.delta`/`done` test |
| Error handling | PASS | kode `http`, `timeout`, `network`, `parse`, `config`, `aborted`, `empty_audio`; isolasi di call service |
| Language configuration | PASS | `STT_LANGUAGE` / `options.language`, diuji di multipart |

Phase 05 belum dimulai sampai Remaining issues 1 selesai.
