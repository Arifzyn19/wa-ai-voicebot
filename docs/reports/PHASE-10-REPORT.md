# Phase 10 — Commands & Per-User Config

**Status: PARTIAL** — command baru (`/personality`, `/voice`, `/model`, `/memory`, `/history`, `/forget`) dan konfigurasi per-pengguna (personality, voice, model override) selesai dan teruji; 66 unit test + typecheck PASS. Belum diuji live lewat chat WhatsApp.

## Implementasi

- `src/commands.ts` — command baru (semua tetap owner/admin-only; argumen divalidasi sebelum aksi):
  - `/personality` — tampilkan personality aktif (global) + daftar; `/personality <id>` set per-user (harus ada di daftar).
  - `/voice` — tampilkan voice aktif + daftar voice untuk provider TTS aktif; `/voice <id>` set per-user (harus ada di katalog provider aktif).
  - `/model` — `/model <name>` set model override per-user (regex `[A-Za-z0-9._:/-]{2,80}`), `/model default` menghapus override.
  - `/memory <text>` — simpan catatan jangka panjang (max 1000 char); `/memory` tanpa argumen menampilkan preferensi + catatan tersimpan.
  - `/history` — 10 giliran terakhir pengguna (dipotong 300 char per pesan, max 3500 char).
  - `/forget` — hapus semua riwayat, preferensi, dan catatan milik pengirim (`clearUser`).
  - Mutasi per-user (`/personality <id>`, `/voice <id>`, `/model`) menolak jika `MEMORY_ENABLED` bukan `true`; command baca-memori (`/memory`, `/history`, `/forget`) juga menolak dengan pesan jelas.
  - `CommandEnv` diperluas: `personalities`, `voices`, `memoryEnabled`, `history`, `memorySummary`.
- `src/user-settings.ts` — `UserSettingsService` (`get`/`set` personality/voice/model) di atas preferensi `MemoryManager`; error jelas bila memory nonaktif.
- `src/memory/manager.ts` + `src/storage/*` — `listPreferences`, `summary(userId)`, `history(userId, limit)`; repository SQLite menambah `listPreferences`.
- `src/calls/manager.ts` — `VoiceCallService` menerima `personalities`, `voices`, `ttsProvider`, `userSettings`. Saat panggilan dimulai, pengaturan pengguna (digit peer) di-resolve: personality (system prompt + temperature + model override default), voice (divalidasi ke provider TTS aktif, fallback ke default bila voice tersimpan tak tersedia), model override per-user (`user.model || personality.modelOverride`). Berlaku untuk greeting dan semua giliran. Log hanya menyebut ID/nama non-sensitif.
- `src/index.ts` — wiring `UserSettingsService`, daftar personality/voice untuk command, eksekusi aksi `remember`/`forget`/`personality`/`voice`/`model`; balasan `/forget` menyebut jumlah record yang dihapus.

## Perilaku per-pengguna

- Identitas pengguna = digit nomor pengirim command (`from`); untuk panggilan = digit nomor peer (penelepon masuk / target panggilan keluar).
- `/forget` hanya menghapus data nomor pengirim; tidak menyentuh pengguna lain.
- Bila `MEMORY_ENABLED` kosong/false, bot tetap berjalan dengan default global (Phase 08/09).

## File yang dibuat/diubah

- Dibuat: `src/user-settings.ts`, `tests/user-settings.test.ts`, `docs/reports/PHASE-10-REPORT.md`
- Diubah: `src/commands.ts`, `src/memory/manager.ts`, `src/storage/types.ts`, `src/storage/sqlite-repository.ts`, `src/calls/manager.ts`, `src/index.ts`, `tests/commands.test.ts`, `tests/calls.test.ts`, `README.md`, `AGENTS.md`

## Dependency

Tidak ada dependency baru.

## Testing

- `npm test` — 66 test, 0 gagal:
  - `tests/commands.test.ts`: list/set personality, voice provider check, model override + `default`, invalid model, `/memory` simpan & tampilkan, `/history`, `/forget`, perilaku saat memory nonaktif, penolakan pengirim tidak berwenang untuk semua command baru.
  - `tests/user-settings.test.ts`: set/get/clear, isolasi antar pengguna, error saat memory nonaktif, ringkasan `/memory`.
  - `tests/calls.test.ts`: panggilan memakai personality per-user (`casual` → system prompt + temperature 0.9), model override per-user, voice per-user.
- `npx tsc --noEmit` — PASS.

## Known limitations

- Pengaturan per-user disimpan sebagai preferensi memori, jadi butuh `MEMORY_ENABLED=true`; tanpa itu hanya default global `.env`.
- `/personality` tanpa argumen menampilkan personality global aktif, bukan override per-pengguna (override tetap tersimpan dan dipakai saat panggilan; bisa dilihat lewat `/memory`).
- `/voice` tidak menampilkan preview audio; validasi hanya terhadap katalog provider aktif.
- Perubahan `/voice`/`/personality` baru berlaku pada panggilan berikutnya (panggilan aktif memakai snapshot di awal panggilan).
- `/model` menerima nama model apa adanya; model tak valid akan 400/404 dari provider (terisolasi, panggilan tidak putus).
- Belum diuji live.

## Security considerations

- Semua command tetap dibatasi owner (self) + `ADMIN_NUMBERS`; tidak ada command yang membuka data pengguna lain.
- `/forget` hanya menghapus data milik pengirim; tidak ada endpoint lintas pengguna.
- Argumen command divalidasi (ID personality/voice terhadap daftar nyata, nama model terhadap regex) sebelum disimpan/diteruskan.
- Tidak ada secret/API key yang dikembalikan oleh command; log tidak memuat transkrip lengkap.

## Remaining issues

1. Uji live: `/personality casual`, `/voice flux-fitri-id`, `/model`, panggil bot, pastikan gaya/suara berubah; `/history`, `/memory <text>`, `/forget`.
2. Lanjut Phase 11 (sesuai roadmap proyek).

## Acceptance criteria

| Kriteria | Status | Bukti |
|---|---|---|
| Command `/personality`, `/voice`, `/model` | PASS (unit) | `tests/commands.test.ts` |
| Konfigurasi per-pengguna (personality/voice/model) | PASS (unit) / PARTIAL (live) | `UserSettingsService` + `tests/calls.test.ts` |
| `/memory` simpan/tampilkan, `/history`, `/forget` | PASS (unit) | `tests/commands.test.ts`, `tests/user-settings.test.ts` |
| Validasi terhadap katalog & provider aktif | PASS | `/voice fake` ditolak, `/personality bogus` ditolak |
| Otorisasi owner/admin hanya | PASS | test unauthorized `/forget` |
| Hapus data pengguna | PASS | `/forget` → `clearUser` |
