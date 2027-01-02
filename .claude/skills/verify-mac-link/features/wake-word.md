# Wake word

"Hi, StackChan" starts a conversation in `bun run chat` and `bun run gemini` without a tap. StackChan recognizes it itself. For the Mac, it looks like a tap.

## Sub-features

- `wake-answer`: the wake word, a question, an answer, and a follow-up question, without any tap.
- `wake-silence`: the wake word alone ends quietly, without Claude.

## How to get to it (user POV)

- Say "Hi, StackChan" when the screen shows `「Hi, StackChan」かタップ`. When it shows `聞いています`, speak.

## Driving it with control.ts

Preconditions: `$V launch chat`, `$V connect`, and the screen shows `status: 「Hi, StackChan」かタップ`.

- **Call.** `$V call "明日の朝、公園に行こう"`, then `$V expect screen "status: 聞いています"` and `$V expect terminal "あなた（声）: " 30`.
- **Proof.** In `device.jsonl`, `mic_start` follows `"action":"call"`, and there is no `tap`.

## Gotchas

- `call` only does what follows the wake word. Whether the robot recognizes it, how often it errs, and whether the next word is cut off need the robot and a person.
- The simulated microphone hears the question from the start, after the wake word.
