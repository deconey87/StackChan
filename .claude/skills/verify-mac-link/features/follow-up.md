# Follow-up

After an answer to a voice in `bun run chat`, StackChan listens again without a tap, so the user can go on talking.

## Sub-features

- `follow-answer`: one tap, two questions, two answers. The microphone waits for the end of the voice.
- `follow-silence`: saying nothing ends the conversation, without Claude.
- `follow-decline`: a tap before a word ends it at once.
- `follow-stop`: an answer that `/stop` cut off is not followed by listening.
- `follow-again`: after a noise, StackChan asks again and listens once more, and then no more.
- `follow-typed`: an answer to a typed question is not followed by listening.
- `follow-old`: firmware of version 4 gets no `listen`, and the terminal says that every question needs a tap.

## How to get to it (user POV)

- Tap the StackChan screen once and speak. When the answer is over and the screen shows `聞いています`, speak again.

## Driving it with control.ts

Preconditions: `$V launch chat`, `$V connect`, and the screen shows `status: 「Hi, StackChan」かタップ`.

- **Go on.** `$V hear "明日の朝、公園に行こう"`, at once `$V reply "お弁当も持っていこう"`, then `$V expect screen "sound: playing" 20`, `$V expect screen "status: 聞いています" 20` and `$V expect terminal "あなた（声）: お弁当" 20`.
- **Silence.** Leave out `reply`, then `$V expect terminal "← 声が聞こえなかったので、聞くのをやめました" 30`.
- **Decline.** When the screen shows `聞いています` after an answer, `$V tap`, then the same line follows within a second.
- **Old firmware.** `$V connect 4`, then `$V expect terminal "話すたびに画面をタップしてください"`.
- **Proof.** In `device.jsonl`, `"type":"listen"` follows `"state":"finished"`, and there are more `mic_start` than `tap`.

## Gotchas

- The simulated speaker is silent at once. How soon the robot listens, and whether it hears the echo of its own voice, needs the robot.
