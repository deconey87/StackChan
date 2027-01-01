# Typed commands

In `bun run start`, every typed line appears in the speech bubble, and lines with a slash change the face, turn the head or stop it. Taps on StackChan appear in the terminal.

## Sub-features

- `cmd-text`: a text reaches the bubble on one line, up to 100 characters. Longer ones are refused.
- `cmd-face`: each of the six faces.
- `cmd-look`: the four directions and free angles.
- `cmd-look-limit`: angles outside ±45 and 0 to 45 are refused and the head stays.
- `cmd-stop`: stop reaches StackChan.
- `cmd-help`: the list of commands, and a hint for an unknown one.
- `cmd-tap`: a tap is announced with its number.

## How to get to it (user POV)

- Type into the terminal of `bun run start`.
- Tap the middle of the StackChan screen.

## Driving it with control.ts

Preconditions: `$V launch start MAC_LINK_VOICE=off` and `$V connect`.

- **Text.** `$V type "こんにちは"`, then `$V expect screen "bubble: こんにちは"` and `$V expect terminal "を受信しました"`.
- **Face.** `$V type "/happy"`, then `$V expect screen "face: happy"`. Repeat for `angry`, `sad`, `doubt`, `sleepy` and `neutral`.
- **Head.** `$V type "/look left"`, then `$V expect screen "head: -30,0"`. `/look -10 5` gives `head: -10,5`.
- **Refused angle.** `$V type "/look 46 0"`, then `$V expect terminal "! 首の角度は"`. `$V show screen` has the old `head`.
- **Stop.** `$V type "/stop"`, then `$V expect terminal "を受信しました"`.
- **Help.** `$V type "/help"`, then `$V expect terminal "使える命令:"`.
- **Tap.** `$V tap`, then `$V expect terminal "← 画面がタップされました（1回目）"`.

## Gotchas

- Left and right are StackChan's own. Left is negative.
- `screen` keeps the last bubble. The robot clears it after a while, which is not simulated.
- `head` is the target. Whether the servos arrive there is not simulated.
- `を受信しました` means received, not done.
- The slash commands also work in `chat`, but there `を受信しました` is not printed and a tap starts the microphone.
