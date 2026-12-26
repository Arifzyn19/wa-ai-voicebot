# Phase 12 — Production Readiness

**Status: PASS (unit scope)** — hardening produksi: validasi env startup terpusat, endpoint health opsional, graceful shutdown, Dockerfile + `.dockerignore`, semua teruji; 72 unit test + typecheck PASS. Belum diuji di container/live.

## Implementasi

- `src/startup.ts` (baru) — `validateStartupEnv(env, argv)` memvalidasi seluruh konfigurasi startup di satu tempat dengan pesan error jelas: `ALLOWED_TEST_NUMBERS` wajib, `PAIRING_MODE` `code|qr`, `PAIRING_PHONE_NUMBER` wajib untuk mode code, `CALL_TIMEOUT_MS` 5000–120000, `COMMAND_RATE_LIMIT_PER_MINUTE` 1–600, `HEALTH_PORT` 1–65535, `HEALTH_HOST` default `127.0.0.1`, dan `--call` harus allowlisted. Pure/testable (menerima `env` + `argv`).
- `src/index.ts` — memakai `validateStartupEnv()` (duplikasi validasi lama dihapus); log `Health endpoint: ...` saat aktif; signal handler sekarang memanggil `shutdown()` idempoten (hangup panggilan, tutup health server, tutup memory DB) lalu `process.exit(0)`.
- `src/health.ts` (baru) — HTTP health endpoint opsional (`GET /health`, `GET /status`) yang bind ke `HEALTH_HOST:HEALTH_PORT`; JSON snapshot tanpa PII/secret: `connected`, `activeCall`, `callStartedAt`, `uptimeSec`, `providers`, `memory`, `shuttingDown`. Status `200` bila connected dan tidak shutdown, `503` jika disconnected atau shutting down, `404` untuk path/metode lain; `Cache-Control: no-store`. `startHealthServer` async (reject bila port gagal bind) dan `close()` memanggil `closeAllConnections()`.
- `.env.example` — `HEALTH_PORT` (kosong = off), `HEALTH_HOST=127.0.0.1`.
- `Dockerfile` (baru) — `node:24-bookworm-slim`, `npm ci --omit=dev` + `tsx` (tanpa build step), copy `src/` + `tsconfig.json`, `data/` mode `700`, user non-root `node`, `EXPOSE 8080`, `HEALTHCHECK` ke `/health`, `CMD node --import tsx src/index.ts`. `.dockerignore` mengecualikan `node_modules`, `data`, `.env`, `.git`, logs, docs, tests.

## File yang dibuat/diubah

- Dibuat: `src/startup.ts`, `src/health.ts`, `tests/health.test.ts`, `Dockerfile`, `.dockerignore`, `docs/reports/PHASE-12-REPORT.md`
- Diubah: `src/index.ts`, `.env.example`, `README.md`, `AGENTS.md`

## Dependency

Tidak ada dependency npm baru. `Dockerfile` memerlukan image `node:24-bookworm-slim` (Node 24 untuk `node:sqlite`).

## Testing

- `npm test` — 72 test, 0 gagal (2 baru di `tests/health.test.ts`):
  - `validateStartupEnv`: default, allowlist wajib, `PAIRING_MODE` invalid, `PAIRING_PHONE_NUMBER` wajib, timeout/rate/health port invalid, `--call` non-allowlisted ditolak, `HEALTH_HOST`/outgoing valid.
  - Health server: `GET /health` 200 dengan snapshot tepat; disconnected → 503; `shuttingDown` → 503; path lain & metode non-GET → 404; `close()` bersih.
- `npx tsc --noEmit` — PASS.

## Known limitations

- Health endpoint tidak punya autentikasi; default bind `127.0.0.1`. Jangan set `HEALTH_HOST=0.0.0.0` tanpa firewall/private network.
- `Dockerfile` belum diuji `docker build`/run di host ini (tidak ada Docker daemon).
- Graceful shutdown menunggu `call.hangup()`; tanpa batas waktu keras — bila SDK menggantung, SIGKILL tetap diperlukan.
- Tidak ada metrics (Prometheus) / tracing; health snapshot saja.
- `--call` tetap satu kali per proses seperti sebelumnya.

## Security considerations

- Snapshot health tidak memuat nomor telepon, token, transkrip, atau API key.
- Container berjalan sebagai user non-root; `data/` (auth + DB memori) mode `700`; `.env`/`data` tidak masuk image via `.dockerignore`.
- Validasi env bersifat fail-fast sebelum jaringan/WhatsApp tersambung.

## Remaining issues

1. `docker build` + run dengan `.env` asli; cek `GET /health` dan `docker stop` (SIGTERM → shutdown bersih).
2. Uji live penuh ulang setelah hardening (panggilan masuk/keluar, memory, command).

## Acceptance criteria

| Kriteria | Status | Bukti |
|---|---|---|
| Validasi konfigurasi startup terpusat & fail-fast | PASS | `src/startup.ts`, `tests/health.test.ts` |
| Health check endpoint | PASS (unit) | `src/health.ts`, `tests/health.test.ts` |
| Graceful shutdown (SIGINT/SIGTERM) | PASS (kode) | `shutdown()` di `src/index.ts` |
| Container image & non-root | PASS (file) | `Dockerfile`, `.dockerignore` |
| Tanpa secret/PII di health | PASS | snapshot field-only, test |
| Dokumentasi env baru | PASS | `.env.example`, `README.md` |
