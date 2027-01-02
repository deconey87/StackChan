# Gemini follow-up

The same as [follow-up](./follow-up.md) in `bun run gemini`, where the sound of the answer arrives piece by piece.

## Sub-features

- `gemini-follow-answer`: one tap, two questions to Gemini. Then silence ends it.
- `gemini-follow-voicevox`: the same when VOICEVOX reads the answer. The greeting of the new voice is not followed by listening.
- `gemini-follow-typed`: a question typed during the answer is answered, and the microphone stays off.
- `gemini-follow-voice-change`: `/voice` while it listens says that it cannot greet now, and the next question gets its answer.

## How to get to it (user POV)

- Tap the StackChan screen once and speak. When the answer is over and the screen shows `聞いています`, speak again.

## Driving it with control.ts

Preconditions: `$V launch gemini`, `$V connect`, and the screen shows `status: 「Hi, StackChan」かタップ`.

- **Go on.** As in [follow-up](./follow-up.md), then look for two `question` lines in `gemini.jsonl`.
- **VOICEVOX.** `$V type "/voice ずんだもん"`, wait for the greeting, and go on as above.

## Gotchas

- The bubble `ごめん、もう一度言ってくれる？` has no sound in this mode, so a tap is needed after it.
