# Phase 09 — Memory System

**Status: PARTIAL** — penyimpanan memori (SQLite via `node:sqlite` bawaan Node 24), memori percakapan lintas panggilan, preferensi pengguna, memori jangka panjang, retensi/auto-prune, dan penghapusan data per pengguna selesai serta teruji; 63 unit test + typecheck + smoke test SQLite PASS. Belum diuji pada panggilan live.

## Implementasi

- `src/storage/types.ts` — interface `MemoryRepository` (messages, preferences, memories, delete per user, prune) agar SQLite bisa diganti PostgreSQL tanpa mengubah `MemoryManager`.
- `src/storage/sqlite-repository.ts` — implementasi SQLite memakai `node:sqlite` (tanpa dependency baru). Tabel `messages`, `preferences`, `memories` + index; file DB mode `0600`, direktori `0700`; WAL. Hanya menyimpan teks, tidak pernah audio.
- `src/memory/manager.ts` — `MemoryManager`:
  - `seedContext(userId)` memuat giliran terakhir (`MEMORY_MAX_TURNS`, default 10) ke `ConversationContext` di awal setiap panggilan sehingga percakapan berlanjut lintas panggilan.
  - `recordTurn(userId, userText, assistantText)` menyimpan giliran selesai (dipotong 2000 char) lalu memangkas data kedaluwarsa.
  - `composeSystemPrompt(base, userId, userText)` menambahkan preferensi tersimpan (`name`, `language`, `voice`, `personality`) dan 3 memori jangka panjang yang relevan (keyword match), dibatasi 1000 char.
  - `setPreference` / `getPreference` (key divalidasi `[a-z0-9_]{1,32}`), `saveMemory` (`fact` | `preference` | `note`), `searchMemories`, `clearUser` (hapus semua data pengguna), `pruneExpired` (`MEMORY_RETENTION_DAYS`, 1–3650, default 30).
- `src/ai/context.ts` — `ContextOptions.initialHistory` untuk seed memori, `setSystemPrompt` untuk injeksi konteks per giliran.
- `src/calls/manager.ts` — `VoiceCallService` menerima `memory?`; `userId` = digit peer (`callerPn` untuk panggilan masuk, nomor target untuk panggilan keluar), bukan JID. System prompt disusun ulang per giliran dengan memori; turn dicatat setelah `runConversationTurn` selesai dan tidak di-abort.
- `src/index.ts` — `memoryConfigFromEnv()` + `SqliteMemoryRepository`; start log jumlah data yang dipangkas; `memory.close()` pada SIGINT/SIGTERM.
- `.env.example` — `MEMORY_ENABLED`, `MEMORY_DB_PATH`, `MEMORY_RETENTION_DAYS`, `MEMORY_MAX_TURNS`.
- `package.json` — `engines.node` dinaikkan ke `>=22.5.0` (batas minimum `node:sqlite`).

## Keputusan desain

- **Tanpa dependency baru**: `node:sqlite` sudah tersedia di Node 24 host ini (diuji); menghindari `better-sqlite3` / Prisma / ORM.
- **Off by default**: `MEMORY_ENABLED=true` wajib di `.env`; default tetap perilaku Phase 07/08 (tanpa penyimpanan transkrip) untuk menjaga privasi.
- **Isolasi pengguna**: semua query difilter `user_id`; tidak ada data lintas nomor.
- **Retensi**: prune dijalankan saat startup dan setelah tiap turn; `clearUser` menghapus messages + preferences + memories.
- **Pencarian**: keyword match sederhana (bukan embedding/vector) — cukup untuk 3 memori teratas dengan budget prompt kecil.

## File yang dibuat/diubah

- Dibuat: `src/storage/types.ts`, `src/storage/sqlite-repository.ts`, `src/memory/manager.ts`, `tests/memory.test.ts`, `docs/reports/PHASE-09-REPORT.md`
- Diubah: `src/ai/context.ts`, `src/calls/manager.ts`, `src/index.ts`, `tests/calls.test.ts`, `.env.example`, `package.json`, `README.md`, `AGENTS.md`

## Dependency

Tidak ada dependency npm baru. Memerlukan Node.js >= 22.5 untuk `node:sqlite`.

## Testing

- `npm test` — 63 test, 0 gagal (6 test baru: 5 di `tests/memory.test.ts` + 1 di `tests/calls.test.ts`):
  - `memoryConfigFromEnv` default off + validasi batas.
  - Riwayat percakapan tersimpan per pengguna, dibatasi `maxTurns`, terisolasi antar pengguna.
  - Preferensi & memori jangka panjang masuk system prompt, validasi key, `clearUser` menghapus semuanya.
  - Retensi memangkas data lama; SQLite persisten ke file.
  - Teks panjang dipotong (2000/1000 char).
  - Integrasi panggilan: memori lama di-seed ke prompt LLM, turn baru tersimpan.
- `npx tsc --noEmit` — PASS.
- Smoke test file DB: `data` tersimpan, permission `-rw-------`.

## Known limitations

- Belum ada command `/memory`, `/remember`, `/forget`, `/history` (Phase 10).
- Preferensi belum mengubah personality/voice aktif per pengguna — hanya diinjeksi sebagai konteks ke LLM (Phase 10).
- Pencarian memori berbasis kata kunci; tidak ada semantic/vector search.
- Belum ada ekstraksi fakta otomatis dari percakapan (memori disimpan manual via API / Phase 10 command).
- Belum ada enkripsi at-rest (file dilindungi permission 0600); operator wajib melindungi `data/`.
- Belum ada uji panggilan live dengan memori aktif.

## Security considerations

- Tidak pernah menyimpan audio; hanya teks transkrip/jawaban yang dipotong.
- Data pengguna disimpan per nomor; `clearUser` tersedia untuk permintaan penghapusan.
- `MEMORY_ENABLED` default off; `MEMORY_DB_PATH` tidak boleh di-commit (pastikan `data/` di `.gitignore`).
- Tidak ada API key/secret di DB.

## Remaining issues

1. Uji live: set `MEMORY_ENABLED=true`, panggil dua kali, pastikan bot ingat giliran sebelumnya; uji `clearUser`.
2. Lanjut Phase 10 (Commands & per-user config): `/personality`, `/voice`, `/memory`, `/history`, `/forget`.

## Acceptance criteria

| Kriteria | Status | Bukti |
|---|---|---|
| Simpan & lanjutkan percakapan antar panggilan | PASS (unit) / PARTIAL (live) | `MemoryManager.seedContext` + `recordTurn`, test calls.test.ts |
| Preferensi pengguna | PASS (unit) | `setPreference` / `getPreference`, injeksi system prompt |
| Memori jangka panjang | PASS (unit) | `saveMemory` / `searchMemories`, injeksi system prompt |
| Isolasi data per pengguna | PASS | test cross-user |
| Retensi/auto-prune | PASS | test prune + startup prune |
| Hapus data pengguna | PASS | `clearUser`, test |
| Tidak simpan audio | PASS | skema teks saja, test truncation |
| Tanpa dependency baru | PASS | `node:sqlite` built-in |
