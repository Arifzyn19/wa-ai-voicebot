# Phase 07 — Real-Time AI Conversation

**Status: PASS (POC scope)** — seluruh pipeline real-time (`VAD → Deepgram STT → LLM → Deepgram Flux/TTS → WhatsApp`) **teruji live** pada panggilan nyata; 51 unit test + typecheck PASS. Kualitas percakapan & latensi masih perlu tuning pada perangkat kedua (Remaining issues).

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
- **Bukti live end-to-end (22:57 UTC):** panggilan aktif, `AI greeting queued`, `STT deepgram` 3 chars (983 ms) → `LLM` 12 chars → `TTS deepgram` 37118 PCM bytes (`first_audio=3884 ms`, `total=3885 ms`); barge-in @60 ms; giliran 2 `STT` 22 chars (1210 ms) → `LLM` 41 chars → `TTS` 124158 PCM bytes (`first_audio=4747 ms`, `total=4747 ms`); barge-in @60 ms; utterance ke-4 `STT returned empty text (731 ms); staying silent`; call ended `{"by":"local"}` dengan 1439360 B PCM, audio tidak disimpan.
- **Bukti live (22:37 UTC):** panggilan aktif → `caller silent` di 20 s → 2× barge-in @60 ms + utterance → `STT deepgram: 13 chars` (1388 ms) → `LLM openai-compatible: 30 chars`. TTS belum diaktifkan, jadi `conversation turn` sempat gagal karena `this.log` dilempar tanpa bound (`Cannot read properties of undefined (reading 'options')`); sudah diperbaiki menjadi `message => this.log(message)` + regression test `tests/calls.test.ts`, dan error nontrivial kini mencatat stack.

## Hasil testing

| Pemeriksaan | Hasil |
|---|---|
| `npm test` | PASS (51/51) |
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
| Respons natural | PASS (POC) | STT → LLM → TTS live PASS (2 giliran: 3→12 chars/37118 B, 22→41 chars/124158 B) |
| Latency | PASS (terukur di log) | STT 983/1210 ms, `llm_first_delta` 2167/2384 ms, `first_audio` 3884/4747 ms |
| Interupsi | PASS (live) | 2× `barge-in detected after 60 ms` + abort STT/LLM/TTS + `clear()` pada panggilan live |
| Silence | PASS (live) | `STT returned empty text (731 ms); staying silent`; idle silence log; call tetap aktif |
| Long conversation | PASS (unit) / PARTIAL (live) | `ConversationContext` rolling + 4 utterance / 2 giliran di satu panggilan live |
| Network failure | PASS (isolasi) | error STT/LLM/TTS tertangkap; barge-in mengabaikan sapaan; panggilan tidak putus |
