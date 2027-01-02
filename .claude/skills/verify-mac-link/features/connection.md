# Connection

StackChan finds the Mac with the address and the secret token that setup wrote into the firmware settings. Only a StackChan with that token gets in, and it can leave and come back.

## Sub-features

- `conn-setup`: setup writes the token and the address, keeps the token when it runs again, and makes both files private.
- `conn-refuse`: a device with another token stays outside.
- `conn-away`: a text without StackChan says that nobody is there.
- `conn-ready`: both sides say that they are connected.
- `conn-replace`: a StackChan that comes back replaces its old link.
- `conn-drop`: the terminal tells when StackChan leaves, and it can return.
- `conn-old`: older firmware gets texts, and the user learns what is missing.

## How to get to it (user POV)

- Run `bun run setup` once, then `bun run start` or `bun run chat`.
- Open or close `Mac.Link` on StackChan.

## Driving it with control.ts

Preconditions: `$V launch start`. Setup has already run as part of it.

- **Nobody there.** `$V type "だれかいる？"`, then `$V expect terminal "! StackChan がつながっていません"`.
- **Connect.** `$V connect`, then `$V expect terminal "← StackChan とつながりました"`. The screen shows `status: Connected`.
- **Leave.** `$V disconnect`, then `$V expect terminal "← StackChan が切断しました"`.
- **Old firmware.** `$V connect 1`, then `$V expect terminal "本体のファームウェアが古いため、声は出ません"`. `$V type "/sad"` is refused, `$V type "文字だけ"` still reaches the bubble.
- **Setup twice, strangers and replacement.** `$V run connection`. These need two devices or a wrong token, which the single commands do not offer.

## Gotchas

- Setup runs in the scratch copy. It does not read or change the user's `mac-link/.env` or `firmware/sdkconfig.defaults.local`.
- The simulated device takes the token and the path from those files, but not the host and the port: `<name>.local` and 8765 need a real network and the user's port.
- With `launch chat` the connected screen shows `「Hi, StackChan」かタップ` instead of `Connected`.
- The firmware retries on its own after 2 to 15 seconds. Here you reconnect with `$V connect`.
