# Phase 08 — Personality & Voice System

**Status: PARTIAL** — personality presets, custom JSON, voice catalog terverifikasi, resolusi voice per provider, dan integrasi ke system prompt / model / temperature / TTS voice selesai; 57 unit test + typecheck + verifikasi konfigurasi `.env` saat ini PASS. Belum ada uji panggilan live khusus untuk perpindahan personality/voice.

## Implementasi

- `src/personality/types.ts` — `Personality` (`id`, `name`, `description`, `systemPrompt`, `speakingStyle`, `language`, `defaultVoiceId`, `temperature?`, `modelOverride?`) + `validatePersonality` yang menolak field kosong/temperature di luar 0–2.
- `src/personality/presets.ts` — 4 preset bawaan Bahasa Indonesia: `friendly`, `professional`, `casual`, `anime` (ekspresif, tetap patuh batasan keamanan). Semua menyertakan disclosure AI dan instruksi mengeja angka dalam kata untuk Flux Indonesia Early Access.
- `src/personality/manager.ts` — `PersonalityManager`: preset + custom personality dari file JSON array (`PERSONALITIES_FILE`), `setActive`, validasi `defaultVoiceId` terhadap katalog.
- `src/voices/types.ts`, `src/voices/catalog.ts`, `src/voices/manager.ts`:
  - Katalog **hanya suara nyata**: Deepgram Flux Indonesia (`flux-dewi-id`, `flux-fajar-id`, `flux-fitri-id`, `flux-rizky-id`, `flux-teguh-id`, diverifikasi live via `/v2/models`), Deepgram Aura-2 English (`aura-2-thalia-en`, `aura-2-asteria-en`, `aura-2-luna-en`, `aura-2-orion-en`), dan OpenAI-compatible built-in (`alloy`, `ash`, `coral`, `echo`, `nova`, `onyx`, `sage`, `shimmer`). Tidak ada daftar fiktif.
  - `resolve(voiceId, provider)` menolak voice yang tidak ada atau bukan milik provider TTS aktif; fallback otomatis ke suara pertama provider hanya bila tidak ada `VOICE_ID` eksplisit.
- Integrasi tanpa mengunci ke satu provider AI:
  - `LlmOptions` + `ConversationTurnOptions` mendukung `model` & `temperature` per giliran; `Personality` menyediakan `modelOverride` / `temperature`.
  - `TtsManager.synthesize` meneruskan `voice`/`speed`; `DeepgramTts` memakai `options.voice` sebagai model TTS (memilih `/v2/speak` untuk `flux-*`, `/v1/speak` untuk `aura-*`), `OpenAICompatibleTts` memakainya sebagai `voice`.
  - `VoiceCallService` memakai `personality.systemPrompt` sebagai system prompt per panggilan, `personality.modelOverride`/`temperature` untuk LLM, dan `resolvedVoice` untuk sapaan + jawaban TTS.
- `.env.example`: `PERSONALITY`, `VOICE_ID`, `PERSONALITIES_FILE`.

## File yang dibuat/diubah

- Dibuat: `src/personality/types.ts`, `src/personality/presets.ts`, `src/personality/manager.ts`, `src/voices/types.ts`, `src/voices/catalog.ts`, `src/voices/manager.ts`, `tests/personality-voice.test.ts`, `docs/reports/PHASE-08-REPORT.md`
- Diubah: `src/ai/types.ts`, `src/ai/providers/openai-compatible.ts`, `src/ai/conversation.ts`, `src/tts/providers/deepgram.ts`, `src/calls/manager.ts`, `src/index.ts`, `.env.example`, `README.md`, `AGENTS.md`

## Dependency

Tidak ada dependency baru.

## Contoh custom personality

`PERSONALITIES_FILE=data/custom-personalities.json`:
```json
[{
  "id": "akane",
  "name": "Akane",
  "description": "Asisten AI santai berbahasa Indonesia",
  "systemPrompt": "Kamu adalah asisten AI bernama Akane. Jawab singkat, hangat, sebutkan bahwa kamu AI bila ditanya. Tulis angka dalam kata-kata.",
  "speakingStyle": "hangat",
  "language": "id",
  "defaultVoiceId": "flux-fajar-id",
  "temperature": 0.7,
  "modelOverride": "gemini-3.1-flash-lite"
}]
```
Lalu set `PERSONALITY=akane`. `modelOverride` wajib didukung provider LLM aktif.

## Testing

- `npm test` — 57 test, 0 gagal (5 test baru `tests/personality-voice.test.ts`): katalog & resolusi per provider, 4 preset + switch + custom file + validasi, override `model`/`temperature` di LLM, override `voice` di Deepgram TTS.
- `npx tsc --noEmit` — PASS.
- Verifikasi konfigurasi `.env` saat ini: `Personality: Friendly Assistant | voice: flux-dewi-id | temperature: 0.7`.

## Known limitations

- Per-user personality/voice (setiap nomor bisa pilih sendiri) baru di Phase 10; sekarang satu personality aktif global per proses.
- Belum ada command `/personality` / `/voice` (Phase 10).
- Voice preview via file audio belum ada.
- `gender_label` & karakter voice Flux Indonesia kini diisi dari docs resmi Deepgram `/docs/flux-tts/voices` (Dewi & Fitri = Female; Fajar, Rizky, Teguh = Male).
- `modelOverride` diteruskan apa adanya ke provider LLM; jika model tak tersedia akan 400/404 (terisolasi, panggilan tidak putus).

## Security considerations

- Semua preset menyatakan identitas AI; custom personality divalidasi agar tidak kosong namun tidak disensor konten system prompt-nya (tanggung jawab operator).
- Tidak ada API key di file personality; katalog berisi ID publik saja.

## Remaining issues

1. Uji live: ganti `PERSONALITY=casual` / `VOICE_ID=flux-fajar-id`, panggil bot, pastikan suara & gaya berubah; uji custom personality + `modelOverride` yang valid.
2. Lanjut Phase 09 (Memory System) atau Phase 10 (Commands & per-user config).

## Acceptance criteria

| Kriteria | Status | Bukti |
|---|---|---|
| Multiple personalities | PASS (unit) / PARTIAL (live) | 4 preset + custom JSON; unit test |
| Custom personality (prompt/voice/model) | PASS (unit) / PARTIAL (live) | `validatePersonality`, `PersonalityManager`, `modelOverride`/`temperature` |
| Tidak mengunci ke satu provider AI | PASS | override per request di interface `LlmProvider`; TTS voice per provider |
| Voice selection system | PASS (unit) / PARTIAL (live) | katalog nyata + `VoiceManager.resolve` |
| Voice tersedia di provider aktif | PASS | resolver menolak cross-provider & ID fiktif |
