# mac-link verification map

What the user can do with mac-link, and how to prove that it works. Read this index, then follow the file of the feature.

## Baseline preconditions

- `bun install --frozen-lockfile` has run in `mac-link/`.
- `V=.claude/skills/verify-mac-link/scripts/control.ts`, from the root of the repository.
- `$V doctor` prints no `BAD` line.
- Each recipe starts with its own `$V launch …` and ends with `$V stop`. Never drive an instance that you did not start.

## Driving conventions

- Terminal input goes through `$V type`, StackChan through `connect`, `tap`, `hear` and `disconnect`.
- `expect` waits. Do not sleep.
- Quoted Japanese is the literal text of the program.

## Proof and skip reporting

- Report the IDs, the evidence directory and whether voice and recognition were real (Mac) or stand-ins.
- Keep a failure as it is. Put its reason into `Gotchas` if it is not a bug, and never weaken the check.
- Do not report the robot's looks, movement or sound as verified. This map ends at the network.

## Feature entry contract

One H1 with a paragraph, then `Sub-features`, `How to get to it (user POV)`, `Driving it with control.ts` and `Gotchas`. Every sub-feature ID is also a check in `scripts/journeys.ts`, which `$V run <file name>` performs.

## Features

- [connection](./connection.md): setup, pairing, refusing strangers, reconnecting, old firmware.
- [typed-commands](./typed-commands.md): texts, faces, head, stop, help and taps in `bun run start`.
- [speech-output](./speech-output.md): the voice, its volume, stopping and replacing it.
- [typed-conversation](./typed-conversation.md): typing to Claude in `bun run chat`.
- [voice-conversation](./voice-conversation.md): talking to Claude after a tap.
- [wake-word](./wake-word.md): starting with "Hi, StackChan" instead of a tap.
- [wake-word-off](./wake-word-off.md): the same turned off in the settings.
- [follow-up](./follow-up.md): going on with Claude without a tap.
- [gemini-conversation](./gemini-conversation.md): talking to Gemini, which hears and speaks by itself.
- [gemini-follow-up](./gemini-follow-up.md): going on with Gemini without a tap.

Besides these, every `run` checks `launch`, `firmware-accepts` (the robot would not have thrown anything away) and `exit` (Ctrl+C ends the program).
