# Deployment

## Docker (recommended)

```bash
cp .env.example .env   # fill in allowlist, pairing, providers
docker build -t akane-ai .
docker run -d --name akane-ai \
  --restart unless-stopped \
  --env-file .env \
  -e HEALTH_PORT=8080 \
  -p 127.0.0.1:8080:8080 \
  -v "$PWD/data:/app/data" \
  akane-ai
```

- The container runs as non-root `node`; auth and memory live in `/app/data` (mode `0700`). Mount that volume to keep pairing across restarts.
- Publish the health port to `127.0.0.1` (or a private network) only — it has no authentication.
- `.env` and `data/` are excluded from the image by `.dockerignore`.
- Pair on first start: `docker logs -f akane-ai` to read the pairing code (or QR). Never share it.

Health check:

```bash
curl -s http://127.0.0.1:8080/health
# {"connected":true,"activeCall":false,"uptimeSec":42,"providers":{"stt":"deepgram","llm":"openai-compatible","tts":"deepgram"},"memory":true,"shuttingDown":false}
```

## systemd (bare host)

`/etc/systemd/system/akane-ai.service`:

```ini
[Unit]
Description=Akane AI WhatsApp voice bot
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=akane
WorkingDirectory=/opt/akane-ai
Environment=NODE_ENV=production
ExecStart=/usr/bin/node --env-file=.env --import tsx src/index.ts
Restart=on-failure
RestartSec=5
TimeoutStopSec=20
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ReadWritePaths=/opt/akane-ai/data

[Install]
WantedBy=multi-user.target
```

Ensure `/opt/akane-ai/data` is owned by `akane` with mode `0700`.

## Operational checklist

1. `npm test` and `npx tsc --noEmit` pass before deploying.
2. `.env` has `ALLOWED_TEST_NUMBERS` set and `ADMIN_NUMBERS` restricted.
3. `data/` is backed up (it holds the paired session) and never committed.
4. Only one bot process runs per WhatsApp session — a second instance disconnects the first (`Stream Errored (conflict)`).
5. Watch logs for `AI pipeline failed`, `WhatsApp logged out`, or repeated reconnects. Do not paste logs containing phone numbers or pairing codes into issues.
6. After provider changes, restart and verify startup logs list the expected STT/LLM/TTS providers, personality, and voice.
7. Health endpoint: wire to your monitor; `503` means disconnected or shutting down.
8. Upgrades: merge the PR through the `test` check (branch protection on `main`), then `git pull`, `npm install`, `npm test`, restart. A deploy that bypasses CI is not supported. SQLite schema is created/migrated automatically (`CREATE TABLE IF NOT EXISTS`).

## Reverse proxy

If you expose the health endpoint through nginx/Caddy, restrict it to your monitoring network or add basic auth at the proxy. The app itself adds no auth to `/health`.

## Scaling notes

- Single process, single active call, in-memory rate limiter. Run one instance per WhatsApp account.
- For multiple accounts, deploy one container per account with separate `AUTH_DIR`, `MEMORY_DB_PATH`, and `HEALTH_PORT`.
- Memory storage is SQLite; for multi-writer scale implement `MemoryRepository` with PostgreSQL and pass it to `MemoryManager`.
