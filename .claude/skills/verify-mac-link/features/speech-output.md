# Speech output

StackChan says the texts aloud. The Mac makes the voice, sends it no faster than StackChan plays it, and deletes it afterwards.

## Sub-features

- `voice-plays`: a text appears and is played to the end.
- `voice-volume`: the volume applies to the next voice. Values above 100 are refused.
- `voice-paced`: a long voice never overflows the two seconds of room in StackChan.
- `voice-stop`: stop ends the voice at once.
- `voice-replace`: a newer text takes over.
- `voice-off`: without the voice, only the bubble changes.
- `voice-no-files`: no recording stays on the Mac.

## How to get to it (user POV)

- Type a text in `bun run start`. In `bun run chat` every answer is spoken.
- `/volume 30`, `/voice off`, `/voice on`, `/stop`.
- `MAC_LINK_VOICE`, `MAC_LINK_VOICE_NAME`, `MAC_LINK_VOICE_RATE` and `MAC_LINK_VOLUME` in `mac-link/.env`.

## Driving it with control.ts

Preconditions: `$V launch start` and `$V connect`.

- **Play.** `$V type "おはよう、いい天気だね"`, then `$V expect screen "sound: playing" 20` and `$V expect screen "sound: finished" 20`.
- **Volume.** `$V type "/volume 30"`, `$V type "小さい声"`, then `$V expect screen "volume: 30" 20`.
- **Stop.** Type a sentence of 60 characters or more, `$V expect screen "sound: playing" 20`, `$V type "/stop"`, then `$V expect screen "sound: stopped"`.
- **Off.** `$V type "/voice off"`, `$V type "しずかに"`, then `$V expect screen "bubble: しずかに"`. `$V show wire` has no `audio_start`.
- **Pace, replacement and leftovers.** `$V run speech-output`.
- **Settings.** `$V launch start MAC_LINK_VOLUME=10`, then any text shows `volume: 10`.
- **Proof.** `$V stop`, then look at `speech-<id>.wav`. On a Mac, `afplay` it.

## Gotchas

- `! 声を出せなかったので、文字だけ送りました` means that the voice failed. The text still arrives, so check `sound`, not only `bubble`.
- `sound: playing` may still be the previous voice. Wait for the new bubble first.
- An unknown `MAC_LINK_VOICE_NAME` gives the default voice of macOS without an error.
- The volume is a number here. How loud it is takes the robot and an ear.
