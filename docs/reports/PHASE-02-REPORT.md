# Phase 02 — Voice Calling Foundation

**Status: PARTIAL** — Call manager sudah dimodularisasi dan seluruh unit test + typecheck PASS. Bukti live Phase 00 (panggilan masuk/keluar, audio dua arah, hangup) memakai stack dan perilaku yang sama, tetapi build hasil refactor Phase 02 ini belum diuji ulang di perangkat WhatsApp nyata.

## Implementasi

- `src/calls/manager.ts` — `VoiceCallService`:
  - Registrasi handler `incoming` dan `error` dari `baileys-voip`'s `CallManager`.
  - Panggilan masuk: hanya diterima jika `offer.callerPn` ada di `ALLOWED_TEST_NUMBERS`, bukan group, bukan video, dan tidak ada panggilan aktif/berjalan. Selain itu `offer.reject()`.
  - Panggilan keluar: `calls.place('<digits>@s.whatsapp.net')`, menolak nomor di luar allowlist.
  - Proteksi panggilan bersamaan lewat flag `pending` + `session` (satu sesi aktif).
  - Lifecycle: tunggu `CallStatus.Active` (default 45 s), lalu subscribe receiver (hitung byte PCM di memori, tidak menyimpan) dan subscribe player dengan `LiveTone` endless + `noSubscriber: 'play'`.
  - Timeout panggilan via `setTimeout(() => call.hangup(), timeoutMs)`; status `Ended` membersihkan player, receiver, timeout, dan slot.
  - Error saat aktivasi: hangup + lepas slot.
  - Log hanya state, byte count, alasan berakhir, dan stats — tanpa nomor telepon, audio, atau credential.
- `src/calls/state.ts` — tipe `CallSession`, helper `isEnded`.
- `src/index.ts` — memakai `VoiceCallService` untuk incoming/outgoing (`--call` dan command `/call`), `/hangup`, `/status`, dan SIGINT/SIGTERM; tidak lagi menyimpan logika call langsung.
- `src/audio/frames.ts` — `FrameSplitter` + `frameToBuffer` (salinan lokal karena `baileys-voip` tidak mengekspor `FrameSplitter`; disiapkan untuk pipeline audio Phase 03).

## File yang dibuat/diubah

- Dibuat: `src/calls/manager.ts`, `src/calls/state.ts`, `src/audio/frames.ts`, `tests/calls.test.ts`, `tests/voip-api.test.ts`, `docs/reports/PHASE-02-REPORT.md`
- Diubah: `src/index.ts`, `README.md`, `AGENTS.md`

## Dependency

Tidak ada dependency baru. Tetap `baileys` 7.3.0, `baileys-voip` 0.1.3, `node-datachannel` 0.33.7.

## Testing

- `npm test` — 14 test, 0 gagal:
  - `tests/calls.test.ts`: penolakan panggilan masuk (bukan allowlist / group / video), penolakan nomor keluar di luar allowlist, busy saat panggilan aktif menolak panggilan masuk kedua, timeout menghangup dan melepas slot, panggilan masuk diterima + byte PCM dihitung di memori + hangup membersihkan sesi.
  - `tests/voip-api.test.ts`: enum `CallStatus`, `FrameSplitter` (frame 60 ms, padding ekor), player `createAudioResource` raw → `Playing` → `Idle`.
  - Test Phase 00/01 tetap lulus.
- `npx tsc --noEmit` — PASS.

## Hasil testing

| Pemeriksaan | Hasil |
|---|---|
| `npm test` | PASS (14/14) |
| `npx tsc --noEmit` | PASS |
| Boot smoke `npm run dev` | PASS — session tersimpan dipakai ulang, `opened connection to WA` dan log open tercetak |

## Bukti eksekusi

- Phase 00 sudah membuktikan pada akun nyata: pairing, panggilan keluar, panggilan masuk, terima audio (`received PCM bytes` > 0), kirim audio (tone terdengar), sesi dua arah stabil, hangup bersih (`{"by":"local"}`). Lihat `docs/reports/PHASE-00-REPORT.md`.
- Boot smoke build Phase 02: PASS (`npm run dev` tersambung ke WA dalam ~1,5 s memakai auth tersimpan; proses dihentikan setelah log open). Verifikasi live panggilan khusus refactor belum dilakukan.

## Known limitations

- Belum ada VAD, STT, LLM, TTS, memory, atau recording (Phase 03+).
- Hanya satu panggilan aktif; panggilan masuk kedua ditolak.
- Allowlist berbasis nomor telepon; panggilan yang hanya membawa LID ditolak berdasarkan desain.
- `FrameSplitter` lokal perlu dijaga sinkron dengan format `baileys-voip` (s16le, mono, 16 kHz, 960 sampel).

## Security considerations

- Validasi allowlist, group/video, dan busy dilakukan sebelum `accept()`/`place()`.
- Byte audio hanya dihitung; tidak ada penyimpanan audio. Log tidak memuat nomor telepon.
- `data/auth` tetap `0700` dan di-gitignore; pairing code/QR tidak dicatat.

## Remaining issues

1. Uji ulang di perangkat nyata dengan build Phase 02: panggilan masuk dari nomor allowlist, panggilan keluar via `--call` dan `/call`, `/hangup` saat panggilan aktif, timeout, penolakan panggilan dari nomor tidak terdaftar, panggilan kedua saat busy, dan reconnect.
2. Catat bukti tersanitasi (tanpa nomor/token/audio) di laporan ini lalu ubah status menjadi PASS.
3. Lanjut Phase 03 (audio pipeline: VAD, buffering, barge-in) setelah verifikasi live.

## Acceptance criteria

| Kriteria | Status | Bukti |
|---|---|---|
| Call manager terimplementasi | PASS | `src/calls/manager.ts`, unit test |
| Uji outgoing call | PASS (Phase 00) / belum diulang | Phase 00 report; alur refactor unit-tested |
| Uji incoming call | PASS (Phase 00) / belum diulang | Phase 00 report; alur refactor unit-tested |
| Answer dan hangup | PASS (Phase 00) / belum diulang | Phase 00 report; unit test hangup + slot |
| Terima audio pengguna | PASS (Phase 00) / belum diulang | Phase 00 report; unit test hitung byte PCM |
| Kirim audio ke pengguna | PASS (Phase 00) / belum diulang | Phase 00 report (tone endless) |
| Audio dua arah satu sesi | PASS (Phase 00) / belum diulang | Phase 00 report |

Phase 03 belum dimulai sampai butir Remaining issues 1–2 selesai.
