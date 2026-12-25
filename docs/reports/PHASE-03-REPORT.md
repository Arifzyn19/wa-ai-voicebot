# Phase 03 — Audio Pipeline

**Status: PASS (POC scope)** — pipeline audio (VAD, buffering, barge-in, metrik latency) terimplementasi, unit test + typecheck PASS, dan **terbukti pada panggilan WhatsApp nyata**: barge-in terdeteksi 3× berturut-turut với latency 60 ms, 3 utterance tertangkap, tone tetap jalan setelah tiap interupsi, panggilan tetap aktif. Penghentian respons AI belum ada (TTS masuk Phase 06); saat ini interupsi membungkam tone dengan resource senyap endless lalu melanjutkannya.

## Implementasi

- `src/audio/vad.ts` — VAD berbasis energi (RMS) atas frame 60 ms s16le:
  - `speechThreshold` (default 0.02), `speechStartFrames` (2), `silenceFrames` (8), `maxUtteranceBytes` (30 s).
  - Event `speechStart` (dengan `startedAt` = waktu frame voiced pertama) dan `utterance` (`pcm`, `durationMs`, `startedAt`, `endedAt`).
  - Cap utterance: frame tertua dibuang saat melewati batas.
- `src/audio/pipeline.ts` — `AudioPipeline`: byte stream → `FrameSplitter` → VAD.
  - `push(chunk, now)` menerima chunk PCM arbitrer; chunk kosong/pendek/rusak aman diabaikan.
  - Barge-in: saat bot sedang bersuara (`isBotSpeaking`) dan `speechStart` terjadi, `interruptPlayback()` dipanggil sekali per utterance, `onBargeIn(latencyMs)` dicatat.
  - Metrik: `bytesReceived`, `frames`, `utterances`, `bargeIns`, `bargeInLatencyMs`.
  - `flush()` menutup sisa buffer di akhir panggilan; `reset()` membuang buffer.
- `src/audio/tone.ts` — `LiveTone(hz, amplitude)`; amplitude 0 menjadi resource senyap endless untuk menjaga RTP tetap mengalir saat barge-in (menghentikan player akan membuat WhatsApp memutus panggilan, lihat Phase 00).
- `src/calls/manager.ts` — `VoiceCallService` memasang `AudioPipeline` pada stream receiver:
  - Log `barge-in detected after N ms` dan `playback interrupted` (tone dibungkam, RTP tetap jalan).
  - Saat utterance selesai: log `utterance captured: N bytes, M ms (not stored)`, tone dilanjutkan sampai AI tersedia.
  - Stats pipeline dicetak di log akhir panggilan.
- `src/audio/frames.ts` — bug perbaikan: `FrameSplitter` sekarang benar-benar men-decode frame (sebelumnya length 0 sehingga frame bernilai nol); test pipeline menangkapnya.
- `src/audio/vad.ts` — perbaikan dari bukti live: `durationMs` utterance dihitung dari panjang PCM (`bytes / (SAMPLE_RATE*2) * 1000`), bukan selisih wall-clock antar chunk, karena receiver dapat mengirim chunk berisi banyak frame sekaligus (log live awal menunjukkan 24960 B tapi 299 ms; setelah perbaikan menjadi 780 ms).

## File yang dibuat/diubah

- Dibuat: `src/audio/vad.ts`, `src/audio/pipeline.ts`, `tests/audio-pipeline.test.ts`, `docs/reports/PHASE-03-REPORT.md`
- Diubah: `src/audio/tone.ts`, `src/audio/frames.ts`, `src/calls/manager.ts`, `README.md`, `AGENTS.md`

## Dependency

Tidak ada dependency baru. VAD murni energi/RMS, tanpa model.

## Testing

- `npm test` — 20 test, 0 gagal:
  - `tests/audio-pipeline.test.ts` (6): RMS silence vs voiced, event `speechStart`/`utterance` + durasi, cap ukuran utterance, chunk kosong/pendek/rusak + flush/reset, barge-in satu kali per utterance dengan latency dan `interruptPlayback`, tidak ada barge-in saat bot diam.
  - Test Phase 00–02 tetap lulus.
- `npx tsc --noEmit` — PASS.
- Boot smoke: proses tersambung ke WA; sempat terjadi `Stream Errored (conflict)` karena kemungkinan ada instance lain memakai sesi yang sama, lalu reconnect berhasil (`opened connection to WA`). Proses dihentikan setelah log.

## Hasil testing

| Pemeriksaan | Hasil |
|---|---|
| `npm test` | PASS (20/20) |
| `npx tsc --noEmit` | PASS |
| Boot smoke `npm run dev` | PASS dengan catatan konflik sesi sementara |
| Uji panggilan live dengan VAD | PASS — 3 barge-in + 3 utterance pada panggilan nyata |

## Bukti eksekusi

- Log live (panggilan nyata, sesi tersimpan dipakai ulang):
  - `opened connection to WA`, `call ...: connecting -> active`, `continuous test tone playing; incoming PCM counted only, never recorded`.
  - 3× `playback interrupted` + `barge-in detected after 60 ms` + `utterance captured` (24960 B, 53760 B, 59520 B pada log sebelum perbaikan durasi; sesuai 780 ms / 1680 ms / 1860 ms PCM), lalu `tone resumed` tiap kali. Panggilan tetap aktif sampai log berakhir.
  - Satu warning `mlow: dropping out-of-operating-point frame #1 (frame_ms=10)` muncul, tidak mengganggu deteksi maupun kelanjutan panggilan.
  - Konflik `Stream Errored (conflict)` dari PID lama (3359583) terjadi saat PID baru (3371046) mengambil alih sesi; perilaku reconnect normal.
- Phase 00 tetap menjadi bukti transport audio dua arah.

## Known limitations

- VAD berbasis energi: noise konstan di atas threshold dapat memicu speech; belum adaptif noise floor.
- Belum ada playback TTS; barge-in saat ini membungkam tone (resource senyap) lalu melanjutkan tone — belum menghentikan respons AI nyata.
- Belum ada streaming STT/LLM/TTS; utterance hanya dibuffer di memori (tidak disimpan).
- Latency yang diukur baru latensi deteksi barge-in (frame pertama voiced → interrupt), belum latency STT→LLM→TTS.
- Buffer utterance maksimal 30 detik per utterance.
- `FrameSplitter` lokal harus sinkron dengan format `baileys-voip`.

## Security considerations

- Audio tetap hanya di memori; tidak ada perekaman/penyimpanan. Log hanya memuat jumlah byte, durasi, dan metrik.
- Tidak ada data pribadi (nomor) ditambahkan ke log pipeline.

## Remaining issues

1. Ulangi satu panggilan dengan build pasca-perbaikan `durationMs` untuk mengonfirmasi durasi log sama dengan byte PCM (perbaikan sudah lolos unit test).
2. Ukur noise floor nyata di lingkungan berisik dan sesuaikan `speechThreshold`/`silenceFrames` bila perlu.
3. Lanjut Phase 04 (STT).

## Acceptance criteria

| Kriteria | Status | Bukti |
|---|---|---|
| Audio processing | PASS | `FrameSplitter`, `frameToBuffer`, `LiveTone` amplitude; unit test |
| VAD | PASS | `src/audio/vad.ts`, unit test |
| Buffer management | PASS | buffer utterance + cap ukuran; unit test |
| Audio streaming | PASS | `AudioPipeline.push` chunk arbitrer dari receiver; unit test |
| Interruption detection | PASS (deteksi) / PARTIAL (playback nyata) | 3× barge-in 60 ms + `playback interrupted` di panggilan nyata; playback TTS belum ada |
| Latency measurement | PASS (deteksi barge-in) | `barge-in detected after 60 ms` ×3 di panggilan nyata; unit test |

Phase 04 (STT) siap dimulai; penghentian respons AI nyata menyusul di Phase 06/07 saat TTS terpasang.
