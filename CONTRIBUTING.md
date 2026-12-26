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

## Branch and review workflow

`main` is protected (ruleset "main protection"):

- Pull request required; the `test` check (typecheck + unit tests on Node 24) must pass.
- Deletion and force-push are blocked; history on `main` stays linear.
- The maintainer (repository admin) can bypass for emergency fixes; everyone else merges via PR.

Branch names: `feat/<short-name>`, `fix/<short-name>`, `docs/<short-name>`, `chore/<short-name>`.

```bash
git switch -c feat/my-change
# ...edit...
npm test && npm run typecheck
git commit -am "feat: my change"
git push -u origin feat/my-change
gh pr create --fill
```

Dependabot opens weekly PRs for npm dev dependencies and GitHub Actions; they go through the same check.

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

- Search existing issues first; the bug template asks for commit, Node version, providers, and sanitized logs.
- Include commit hash, Node version, provider configuration (names only, no keys), and sanitized log excerpts.
- Never paste `.env`, pairing codes, QR data, phone numbers, or tokens.
- Security issues: report privately (see `SECURITY.md`), not as public issues.

## License

By contributing, you agree that your contributions are licensed under the MIT License.
