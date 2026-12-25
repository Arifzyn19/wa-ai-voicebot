# Phase 07 — Real-Time AI Conversation

**Status: PARTIAL** — seluruh pipeline real-time tersambung; **Deepgram STT + LLM OpenAI-compatible teruji live** pada panggilan WhatsApp nyata, TTS belum aktif/teruji live. 47 unit test + typecheck + boot smoke PASS.

## Implementasi

- `src/ai/chunk.ts` — `TextChunker`: memecah delta LLM menjadi chunk ≤180 karakter pada batas kalimat (`.!?`), klausa (`,;:`), atau spasi; **tidak memotong kata**; `hardLimit` 2× untuk kata sangat panjang; `flush()` untuk sisa teks.
- `src/ai/conversation.ts` — `runConversationTurn`: antrean async chunk sehingga TTS mulai menyintesis **segera setelah chunk pertama** sementara LLM masih streaming, tetap berurutan; mencatat `llmFirstDeltaMs`, `firstAudioMs`, `totalMs`, jumlah chunk TTS; menambahkan giliran assistant ke konteks; `finally` menutup antrean saat LLM gagal agar tidak menggantung.
- `src/calls/manager.ts` — integrasi penuh:
  - **Sapaan AI** otomatis saat panggilan aktif bila TTS aktif: `"Halo, saya asisten AI. Silakan bicara, saya mendengarkan."` (dapat di-override via `greeting`), memenuhi transparansi AI. Kegagalan sapaan di-isolasi, panggilan tetap hidup lewat silence keepalive.
  - Alur per utterance: VAD → `STT` (catat `stt_ms`) → `ConversationContext` → `runConversationTurn` → `QueuedPcmResource`. Saat mendengar/berbicara, tone tidak diputar (silence endless menjaga RTP).
  - **Barge-in + generation guard**: `onSpeechStart` menaikkan `generation`, membatalkan `aiController` (STT/LLM/TTS), dan `interruptPlayback` mengosongkan antrean TTS; chunk yang terlambat dari generasi lama dibuang oleh `enqueueAudio`.
  - **Silence**: log `caller silent: no speech detected; awaiting input (RTP keepalive active)` setelah 20 s tanpa utterance; transkrip kosong di-log dan tidak memicu LLM/TTS.
  - **Network/provider failure**: error STT/LLM/TTS/sapaan di-log dengan pesan singkat, tidak memutus panggilan.
- Boot log di `src/index.ts` kini membedakan mode AI aktif vs mode tone POC.

## File yang dibuat/diubah

- Dibuat: `src/ai/chunk.ts`, `src/ai/conversation.ts`, `tests/ai-conversation.test.ts`, `docs/reports/PHASE-07-REPORT.md`
- Diubah: `src/calls/manager.ts`, `src/index.ts`, `README.md`, `AGENTS.md`

## Dependency

Tidak ada dependency baru.

## Testing

- `npm test` — 43 test, 0 gagal (5 test baru `tests/ai-conversation.test.ts`): chunker tidak memotong kata + flush + hard limit; pipeline LLM→TTS terurut + konteks + latency; LLM failure tanpa hang; abort/barge-in menghentikan TTS.
- `npx tsc --noEmit` — PASS.
- Boot smoke dengan `STT_PROVIDER=deepgram`, `LLM_PROVIDER=openai-compatible`, `TTS_PROVIDER=openai-compatible` (kredensial dummy): PASS — ketiga provider terinisialisasi urut, `opened connection to WA`, tanpa error startup.
- **Bukti live (22:37 UTC):** panggilan aktif → `caller silent` di 20 s → 2× barge-in @60 ms + utterance → `STT deepgram: 13 chars` (1388 ms) → `LLM openai-compatible: 30 chars`. TTS belum diaktifkan, jadi `conversation turn` sempat gagal karena `this.log` dilempar tanpa bound (`Cannot read properties of undefined (reading 'options')`); sudah diperbaiki menjadi `message => this.log(message)` + regression test `tests/calls.test.ts`, dan error nontrivial kini mencatat stack.

## Hasil testing

| Pemeriksaan | Hasil |
|---|---|
| `npm test` | PASS (47/47) |
| `npx tsc --noEmit` | PASS |
| Boot smoke 3 provider aktif | PASS |
| Percakapan live dengan kredensial asli | Belum dilakukan |

## Known limitations

- Belum ada pengukuran latensi end-to-end pada jaringan WhatsApp nyata; metrik baru tercatat di log (`stt_ms`, `llm_first_delta`, `first_audio`, `total`).
- Chunking per kalimat mengurangi latency first audio, tetapi TTS masih satu request per chunk (bukan streaming TTS SSE).
- Belum ada tuning VAD noise floor / `silenceFrames` untuk lingkungan bising.
- Belum ada personality/voice/memory/per-user config (Phase 08–10), rate limiting & retry (Phase 11).
- Sapaan default selalu bahasa Indonesia; bisa di-override lewat opsi `greeting` di kode (belum via `.env`).

## Security considerations

- Sapaan menyatakan bot adalah AI sebelum percakapan dimulai.
- Tidak ada audio yang disimpan; transkrip & jawaban tidak dicetak di log (hanya jumlah karakter & latency).
- Generation guard memastikan audio/respons lama tidak diputar setelah interupsi.

## Remaining issues

1. Isi kredensial asli (`DEEPGRAM_API_KEY`, `LLM_API_KEY`, `TTS_API_KEY`), panggil bot, lalu catat bukti tersanitasi: sapaan terdengar, transkrip benar, jawaban AI terdengar, barge-in menghentikan TTS, panggilan tetap hidup saat error/timeout, histori panjang tetap ringkas.
2. Sesuaikan `speechThreshold` / `silenceFrames` / `TextChunker.maxChars` berdasarkan latensi & noise nyata.
3. Lanjut Phase 08 (Personality & Voice System).

## Acceptance criteria

| Kriteria | Status | Bukti |
|---|---|---|
| Respons natural | PARTIAL | STT + LLM live PASS (13 chars transkrip → 30 chars jawaban); TTS/sapaan belum live |
| Latency | PARTIAL (terukur di log) | `stt_ms`, `llm_first_delta`, `first_audio`, `total` |
| Interupsi | PASS (unit) / PARTIAL (live) | abort + generation guard + `clear()`; 3× barge-in live di Phase 03 |
| Silence | PASS (logika) / PARTIAL (live) | empty STT → no TTS; idle silence log 20 s; RTP keepalive |
| Long conversation | PASS (unit) / PARTIAL (live) | `ConversationContext` rolling + test 30+ turn di `tests/llm.test.ts` |
| Network failure | PASS (isolasi) / PARTIAL (live) | error STT/LLM/TTS/sapaan tertangkap, panggilan tidak putus |
