# Wake word turned off

With `MAC_LINK_WAKE_WORD=off`, only a tap starts a conversation.

## Sub-features

- `wake-off`: the screen shows `タップして話す`, the wake word does nothing, and a tap still works.

## How to get to it (user POV)

- Write `MAC_LINK_WAKE_WORD=off` into `mac-link/.env` and start `bun run chat` or `bun run gemini` again.

## Driving it with control.ts

Preconditions: `$V launch chat MAC_LINK_WAKE_WORD=off` and `$V connect`.

- **Off.** `$V expect screen "status: タップして話す"`, then `$V call "元気？"`, and the screen stays the same.
- **Tap.** `$V hear "元気？"`, then `$V expect terminal "あなた（声）: 元気" 30`.

## Gotchas

- Firmware that lacks the wake word or its model shows the same screen, whatever the setting says.
