---
name: verify-mac-link
description: Drive the real mac-link server (`bun run start` and `bun run chat`) with a simulated StackChan and prove that texts, faces, head moves, speech and conversations work. Use after changing mac-link/ or the protocol in firmware/main/apps/app_mac_link/, before swapping the voice, the recognizer or the model, and when someone asks whether Mac.Link still works.
---

# Verify mac-link

mac-link is a terminal program on the Mac. The user types lines into it, and StackChan connects to it over WebSocket. `scripts/control.ts` starts the real program, types into its terminal and plays the part of StackChan. Nothing here touches the user's robot, settings or Claude account.

```bash
cd "$(git rev-parse --show-toplevel)"
V=.claude/skills/verify-mac-link/scripts/control.ts
```

## Quick proof

```bash
(cd mac-link && bun install --frozen-lockfile)   # once
$V doctor
$V run                    # every feature, side by side, about 20 seconds
$V run typed-commands     # one feature
```

Exit code 0 means that every check passed. Each check has the ID of a sub-feature in [features/](features/README.md). Name the features that your change can reach and run those while you work, then run all of them once at the end.

## What is real

| Part | On a Mac | Elsewhere |
|---|---|---|
| mac-link, its setup, terminal and WebSocket | real | real |
| Voice (`say`) and recognition (`native/transcribe.swift`) | real | stand-ins: beeps, and recognition of exactly those beeps |
| StackChan | simulated from the firmware's own constants | same |
| Claude | a local stand-in, so a run costs nothing | same |

Say in your report which column applied. A run with stand-ins proves that the sound takes the right path unharmed. It says nothing about `say`, the Swift helper or what the recognizer understands. Every run proves nothing about how the face looks, how the head moves, how the voice sounds, Wi-Fi, or what Claude would answer. Those need the robot and a person.

Never write the firmware to the robot, and never run `bun run chat` or `bun run gemini` against the real API, as part of a verification. The first needs the user's consent, the second costs them money.

## Launch

```bash
$V launch start                        # or: $V launch chat, $V launch gemini
$V launch start MAC_LINK_VOICE=off     # with settings from the README
```

It copies `mac-link/` (uncommitted changes included) to a scratch directory, runs `bun run setup` there, starts the program and returns when it waits for StackChan. It prints the name, the port and the evidence directory. The first `chat` on a Mac compiles the Swift helper, which can take a minute.

Instances can run side by side: each has its own port, token, `.env` and temporary files. The port is never 8765, so a server that the user is running stays untouched. With more than one, set `VERIFY_RUN` to the printed name.

## Doctor

`$V doctor` changes nothing. It checks the installed packages, that the Mac and the firmware agree on the protocol, and for each instance that it runs, guards its port and still has the code of this checkout. Run it first when anything looks odd. `BAD` lines say what to do.

## Drive

```bash
$V connect                             # open Mac.Link on StackChan
$V type "こんにちは"                     # type a line and press Enter
$V expect screen "bubble: こんにちは"    # wait up to 5 seconds, or: ... 20
$V expect terminal "を受信しました"
$V tap                                 # tap the screen
$V disconnect
```

Only with `launch chat`:

```bash
$V answer '{"reply":"やあ","emotion":"happy","head":"left"}'   # Claude's next answer
$V answer '{"status":529}'                                    # or its next error
$V hear "明日の朝、公園に行こう"                                  # tap and speak
$V call "明日の朝、公園に行こう"                                  # say "Hi, StackChan" and speak
$V hear --silence                                             # tap and say nothing
$V hear --knock                                               # tap and make a noise
$V reply "お弁当も持っていこう"                                   # speak the next time it listens without a tap
```

`expect` and `show` know three places:

- `terminal`: what mac-link printed since the last action.
- `screen`: what StackChan shows and plays now, as `status: … | bubble: … | face: … | head: yaw,pitch | sound: … | volume: …`.
- `wire`: the messages since the last action, as JSON.

## Evidence

Everything lands in `.verify/mac-link/<name>/` (ignored by Git), one directory per feature for `run`:

- `terminal.txt`: the whole session, with typed lines after `>`.
- `device.jsonl`: every message in both directions and every change of the screen, with milliseconds.
- `claude.jsonl`, `gemini.jsonl`: what the model was asked and answered.
- `speech-<id>.wav`, `recording-<id>.wav`: the sound in each direction. Worth a listen on a Mac.
- `result.json`: the checks of `run`.

A proof shows the action and what it caused on the other side: type in the terminal and look at the screen of StackChan, tap StackChan and look at the terminal. A line such as `→ #1 を送りました` alone proves only that something was sent. Do not prove a feature by calling functions from `src/`. That is what `bun test` is for.

## Cleanup

`$V stop` presses Ctrl+C, deletes the scratch directory and keeps the evidence. `run` does the same on its own. A forgotten instance ends after 30 minutes. Never kill `bun` by name: the user may be talking to StackChan through another one.

## When the code changes

- **New behavior:** add it to the feature file and, under the same ID, to `scripts/journeys.ts`.
- **Protocol or device logic:** `scripts/device.ts` is a port of `mac_link_client.cpp`, `speech_buffer.cpp` and `voice_detector.cpp`. Constants are read from the firmware, logic is not. Port the change, or the simulation proves the wrong robot.
- **Another voice or recognizer:** a new program that runs only on a Mac needs a stand-in in `scripts/stand-ins/`. A service on the network needs one like `scripts/claude-api.ts`, so that runs stay free and repeatable.
- **Scripts:** check them with `mac-link/node_modules/.bin/tsc --noEmit -p .claude/skills/verify-mac-link/scripts`.
