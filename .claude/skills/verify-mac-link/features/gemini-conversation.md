# Gemini conversation

In `bun run gemini`, Gemini itself hears the microphone of StackChan and answers with its own voice. There is no separate recognizer or voice, and Claude takes no part.

## Sub-features

- `gemini-answer`: tap, speak, pause. The reply comes as sound, bubble, face and head.
- `gemini-typed`: a typed line is a question too.
- `gemini-interrupt`: a tap during the reply stops the voice and listens.
- `gemini-silence`: saying nothing ends quietly, and Gemini gets no question.
- `gemini-failure`: when the connection breaks, StackChan says so and is ready again.
- `gemini-stop`: `/stop` ends the voice.
- `gemini-voicevox`: `/voice ずんだもん` lets VOICEVOX read what Gemini says.
- `gemini-voice`: `/voice Puck` goes back to Gemini with another voice.
- `gemini-voices`: `/voices` lists the Japanese voices of Gemini, and `/voice 1` picks one by number.

## How to get to it (user POV)

- Write `GEMINI_API_KEY` into `mac-link/.env`, run `bun run gemini`, tap StackChan and speak.

## Driving it with control.ts

Preconditions: `$V launch gemini`, `$V connect`, and the screen shows `status: 「Hi, StackChan」かタップ`.

- **Speak.** `$V answer '{"reply":"公園、楽しみだね","emotion":"happy","head":"up"}'`, `$V hear "明日の朝、公園に行こう"`, then `$V expect screen "bubble: 公園、楽しみだね" 20`.
- **Type.** `$V type "読める？"`, then `$V expect terminal "スタックチャン: "`.
- **Interrupt.** While `sound: playing`, `$V hear "ちょっと待って"`, then `$V expect screen "status: 聞いています"`.
- **Silence.** `$V hear --silence`, then `$V expect terminal "← 声が聞こえなかったので、聞くのをやめました" 10`.
- **Failure.** `$V answer '{"status":500}'`, `$V type "元気？"`, then `$V expect terminal "! Gemini との接続が切れました"`.
- **Stop.** While `sound: playing`, `$V type "/stop"`, then `$V expect screen "sound: stopped"`.
- **Voices.** `$V type "/voice ずんだもん"`, then `$V expect terminal "スタックチャン: "`. The same with `/voice Puck`. StackChan greets at once.
- **Proof.** After `$V stop`, `gemini.jsonl` holds the setup and how much sound came with each question.

## Gotchas

- `run` sets `MAC_LINK_FOLLOW_UP=off` here. Listening without a tap has its own feature, and its 6 seconds of silence would slow each step.
- `scripts/gemini-api.ts` follows the documentation of Google. It proves nothing about the real model: not its Japanese, its speed, its memory, or whether it calls `express`. The same server plays VOICEVOX, so its sound is made up too.
