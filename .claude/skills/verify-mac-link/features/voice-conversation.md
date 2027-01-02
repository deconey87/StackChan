# Voice conversation

After a tap on StackChan in `bun run chat`, the user speaks, the Mac writes it down, and Claude answers aloud. The screen always tells whether the microphone is on.

## Sub-features

- `talk-answer`: tap, speak, pause. The screen goes from `聞いています` to `考えています` to the answer.
- `talk-interrupt`: a tap during the answer stops the voice and listens.
- `talk-tap-end`: a second tap ends the recording at once.
- `talk-silence`: saying nothing ends quietly, without Claude.
- `talk-noise`: a sound without words makes StackChan ask again, without Claude.
- `talk-failure`: when Claude fails, StackChan says so and is ready again.
- `talk-stop`: `/stop` in the terminal ends the recording.
- `talk-no-files`: no recording stays on the Mac.

## How to get to it (user POV)

- Tap the StackChan screen when it shows `「Hi, StackChan」かタップ`, and speak.

## Driving it with control.ts

Preconditions: `$V launch chat`, `$V connect`, and the screen shows `status: 「Hi, StackChan」かタップ`.

- **Speak.** `$V answer '{"reply":"公園、楽しみだね","emotion":"happy","head":"up"}'`, `$V hear "明日の朝、公園に行こう"`, then `$V expect screen "status: 聞いています"`, `$V expect terminal "あなた（声）: " 30` and `$V expect screen "bubble: 公園、楽しみだね" 20`.
- **Interrupt.** While `sound: playing`, `$V hear "ちょっと待って"`, then `$V expect screen "status: 聞いています"`.
- **End with a tap.** `$V hear "…"`, then `$V tap`, then `$V expect screen "status: 考えています"`.
- **Silence.** `$V hear --silence`, then `$V expect terminal "← 声が聞こえなかったので、聞くのをやめました" 10`.
- **Noise.** `$V hear --knock`, then `$V expect terminal "! 言葉が聞き取れませんでした" 20`.
- **Failure.** `$V answer '{"status":529}'`, `$V hear "元気？"`, then `$V expect screen "bubble: ごめん、うまく考えられなかったよ" 40`.
- **Stop.** `$V hear "…"`, `$V expect screen "status: 聞いています"`, `$V type "/stop"`, then `$V expect terminal "← 聞くのをやめました"`.
- **Proof.** After `$V stop`, `recording-<id>.wav` is what the Mac heard, and `claude.jsonl` what it understood.

## Gotchas

- `run` sets `MAC_LINK_FOLLOW_UP=off` here. Listening without a tap has its own feature, and its 6 seconds of silence would slow each step.
- A tap while StackChan is thinking does nothing. `hear` therefore waits for `「Hi, StackChan」かタップ` first.
- Silence takes 6 seconds and a pause 1.2 seconds, as in the firmware.
- The microphone hears a clean voice without a room, a fan or StackChan's own motors. Understanding on the robot is worse.
- The stand-in recognizes only the exact sound of `hear`, complete and in order. On a Mac the words may be spelled differently, so look for a word such as `公園`, not for the whole sentence.
- If `launch chat` prints `声の聞き取りを準備できませんでした`, the Mac lacks the Command Line Tools. If a recording ends with `no-model`, it lacks the Japanese speech model. Report that instead of skipping the feature.
