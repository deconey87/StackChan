# Typed conversation

In `bun run chat`, a typed line goes to Claude. StackChan answers with a bubble, a voice, a face and a movement of the head.

## Sub-features

- `chat-away`: without StackChan, Claude is not called.
- `chat-answer`: the answer reaches the bubble, the face, the head, the voice and the terminal, with the tokens used.
- `chat-history`: Claude is told the earlier exchanges.
- `chat-command`: slash commands work while Claude is thinking.
- `chat-failure`: errors are explained, the program goes on, and failed questions are not remembered.

## How to get to it (user POV)

- Type into the terminal of `bun run chat`.

## Driving it with control.ts

Preconditions: `$V launch chat`.

- **Nobody there.** `$V type "だれかいる？"`, then `$V expect terminal "Claude は呼び出していません"`. Then `$V connect`.
- **Answer.** `$V answer '{"reply":"やあ、元気だよ","emotion":"happy","head":"left"}'`, `$V type "元気？"`, then `$V expect screen "bubble: やあ、元気だよ | face: happy | head: -30,0" 20` and `$V expect terminal "トークン）"`.
- **History.** Type another line. The last request in `claude.jsonl` holds both exchanges.
- **Command while thinking.** `$V answer '{"delayMs":3000,"reply":"おまたせ"}'`, `$V type "ゆっくり考えて"`, `$V type "/sleepy"`, then `$V expect screen "face: sleepy" 1`.
- **Failure.** `$V answer '{"status":401}'`, `$V type "失敗するはず"`, then `$V expect terminal "ant auth login"`. Also 429 and 529.

## Gotchas

- Without `$V answer`, the stand-in repeats the question with a happy face and looks left.
- `$V answer` sets only the next answer. A second one before the question replaces the first.
- The stand-in asks the SDK not to retry, so errors show at once. With the real API, 429 and 5xx take a few seconds longer.
- The stand-in accepts any request. Whether the API accepts the model, the format and the beta header takes a real call, which costs the user money. Ask first.
