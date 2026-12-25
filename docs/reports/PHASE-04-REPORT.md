# Phase 04 — STT Integration

**Status: PARTIAL** — interface provider, implementasi OpenAI-compatible (JSON + SSE streaming), manajer konfigurasi/error, dan integrasi ke pipeline panggilan selesai; 26 unit test + typecheck + boot smoke PASS. Belum ada kredensial STT di `.env`, jadi transkripsi pada panggilan WhatsApp nyata belum terverifikasi.

## Implementasi

- `src/stt/types.ts` — `TranscriptionProvider` (`name`, `supportsStreaming`, `transcribe(pcm, options)`), `TranscribeOptions` (`language`, `signal`, `onPartial`), `SttError` dengan kode `empty_audio | timeout | http | network | parse | config | aborted`.
- `src/stt/wav.ts` — `pcmToWav`: membungkus PCM s16le mono 16 kHz menjadi WAV RIFF minimal untuk endpoint `/audio/transcriptions`.
- `src/stt/providers/openai-compatible.ts` — POST `${STT_BASE_URL}/audio/transcriptions` multipart (`file`, `model`, `language`, `prompt`, `response_format=json`), Bearer auth.
  - SSE streaming (`stream=true`, `transcript.text.delta` → `onPartial`, `transcript.text.done`) hanya untuk model `gpt-transcribe` / `gpt-4o-transcribe*`, sesuai dokumentasi OpenAI (whisper-1 tidak mendukung `stream`).
  - Timeout via `AbortSignal.timeout`, pembatalan via `AbortSignal.any` dengan signal panggilan.
  - Error payload dibatasi 200 karakter; API key tidak pernah dimasukkan ke pesan error/log.
- `src/stt/manager.ts` — `sttConfigFromEnv`, `createSttProvider`, `SttManager`:
  - Env: `STT_PROVIDER` (kosong = nonaktif; hanya `openai-compatible`), `STT_API_KEY`, `STT_BASE_URL` (default `https://api.openai.com/v1`), `STT_MODEL` (default `gpt-4o-mini-transcribe`), `STT_LANGUAGE`, `STT_TIMEOUT_MS` (500–120000, default 15000), `STT_STREAMING`, `STT_PROMPT`.
  - Validasi audio kosong & batas ukuran (default 30 s), log hanya `provider: N chars` (teks transkrip tidak dicetak secara default agar ucapan pengguna tidak tersimpan).
- `src/calls/manager.ts` — integrasi:
  - Setiap `utterance` dari VAD dikirim ke `SttManager.transcribe` secara asinkron; kegagalan STT di-log dengan kode dan **tidak** memutus panggilan (tone tetap jalan).
  - `onSpeechStart` membatalkan transkripsi yang masih berjalan (`AbortController`), sehingga audio/ hasil lama tidak masuk ke respons berikutnya. `Ended` juga membatalkan.
- `src/index.ts` — inisialisasi STT saat startup (log aman: provider/model/streaming, tanpa key).
- `.env.example` — blok konfigurasi STT tanpa secret.

## File yang dibuat/diubah

- Dibuat: `src/stt/types.ts`, `src/stt/wav.ts`, `src/stt/providers/openai-compatible.ts`, `src/stt/manager.ts`, `tests/stt.test.ts`, `docs/reports/PHASE-04-REPORT.md`
- Diubah: `src/calls/manager.ts`, `src/index.ts`, `.env.example`, `README.md`, `AGENTS.md`

## Dependency

Tidak ada dependency baru; memakai `fetch`, `FormData`, `Blob`, `AbortSignal.any` bawaan Node 20+. Dokumentasi endpoint diverifikasi via Context7 (OpenAI API `/v1/audio/transcriptions`, Maret 2026: `stream` hanya untuk `gpt-transcribe`/`gpt-4o-transcribe*`).

## Testing

- `npm test` — 26 test, 0 gagal (6 test baru `tests/stt.test.ts` memakai server HTTP lokal, tanpa jaringan eksternal):
  - header WAV, validasi config/env, multipart + auth + language + JSON response, SSE partial/done, HTTP 401, timeout, empty audio, oversize, abort, log char-count tanpa teks.
  - Test Phase 00–03 tetap lulus.
- `npx tsc --noEmit` — PASS.
- Boot smoke `npm run dev` (tanpa `STT_PROVIDER`): PASS, `opened connection to WA`, STT nonaktif tanpa error.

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

- Hanya satu provider nyata (`openai-compatible`). Provider lokal / custom HTTP lain belum ada; interface sudah disiapkan.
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

1. Isi `STT_PROVIDER=openai-compatible`, `STT_API_KEY`, `STT_LANGUAGE=id` (atau `en`) di `.env`, lalu uji panggilan nyata: bicara → log `STT openai-compatible: N chars`, coba `STT_STREAMING=true` dengan `gpt-4o-transcribe`, dan uji error (key salah/timeout) agar panggilan tetap hidup.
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
