# Security Policy

## Reporting a vulnerability

Please report security issues privately via GitHub Security Advisories on the repository, or email the maintainer listed on the GitHub profile. Do not open a public issue for vulnerabilities. Include steps to reproduce and the affected version/commit.

## Scope and design rules

- **No recording.** Incoming audio is counted and discarded; nothing is persisted or logged. Transcripts are not logged by default.
- **Consent and allowlist.** Only numbers listed in `ALLOWED_TEST_NUMBERS` (with out-of-band consent) may call or be called. Commands are additionally restricted to the bot's own account and `ADMIN_NUMBERS`.
- **Credentials.** `.env` and `data/auth/` (WhatsApp session credentials) are gitignored and must never be committed, shared, or pasted into issues. `data/auth` is created with mode `0700`; the memory database file with mode `0600`.
- **AI transparency.** The bot identifies itself as an AI; custom prompts may change tone but must not impersonate a human.
- **Per-user data.** Memory is off by default. When enabled, data is keyed by phone digits and isolated per user; `/forget` deletes all stored data for the sender.
- **Health endpoint.** Optional, unauthenticated, exposes only operational fields (no phone numbers, tokens, transcripts, or audio). Default bind is `127.0.0.1`.
- **Input validation.** Custom personalities, voice IDs, model names, env values, and command arguments are validated; voice selection is restricted to verified provider voices.

## Operator responsibilities

- Protect the host and `data/` volume; encrypt disks if required by policy.
- Keep `.env` secrets out of shell history, screenshots, and logs.
- Respect WhatsApp's Terms of Service and local laws on automated calls, AI disclosure, and recording.
- Never run the bot against numbers or accounts you do not own or have permission to use.
- When exposing the health endpoint, terminate TLS and add authentication at a reverse proxy or keep it on a private network.
