# Contributing

Thanks for considering a contribution. This project is small and intentionally boring: Node built-ins first, no frameworks, no build step.

## Setup

```bash
git clone https://github.com/Arifzyn19/wa-ai-voicebot.git
cd wa-ai-voicebot
npm install
cp .env.example .env   # optional for unit tests; never commit
npm test
npx tsc --noEmit
```

## Guidelines

- Keep changes consistent with the existing structure and `node:test` + `assert/strict` style.
- Use `.js` extensions on relative imports (NodeNext ESM), even in `.ts` files.
- Prefer standard library and existing dependencies; justify any new dependency in the PR.
- Do not add frameworks, ORMs, or build tooling.
- Blank env values must fall back to defaults (`?.trim() || default`), never `??`.
- Never log audio, transcripts by default, phone numbers, tokens, pairing codes, or QR data.
- Do not break the working speech path invariants (see `docs/ARCHITECTURE.md`): endless playback keepalive, barge-in generation guard, isolated provider errors.
- Add or update tests for behavior changes and run `npm test` + `npx tsc --noEmit`.
- New voices may only be added if verified against provider documentation; do not invent voice IDs.

## Pull requests

`main` is protected: changes arrive through a pull request with the `test` check passing (typecheck + unit tests on Node 24). Direct pushes are restricted to the maintainer; PR branches are squash/merge-friendly and history on `main` stays linear.

- Describe the change, the reason, and how it was tested.
- Include live evidence (sanitized) if touching the call path, pairing, or providers.
- Update relevant docs (`README.md`, `docs/CONFIGURATION.md`, `docs/ARCHITECTURE.md`, `docs/reports/`).
- Security-sensitive changes should follow `SECURITY.md`.

## Reporting issues

- Search existing issues first.
- Include commit hash, Node version, provider configuration (names only, no keys), and sanitized log excerpts.
- Never paste `.env`, pairing codes, QR data, phone numbers, or tokens.
- Security issues: report privately (see `SECURITY.md`), not as public issues.

## License

By contributing, you agree that your contributions are licensed under the MIT License.
