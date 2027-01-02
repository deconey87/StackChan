import { type Command, HELP } from "./commands";
import { DEFAULT_PORT, HEAD_LIMITS, MAX_TEXT_CHARS, MAX_VOLUME } from "./protocol";
import {
  type LinkEvent,
  type LinkServer,
  type LinkServerOptions,
  type SendError,
  type SendResult,
  startLinkServer,
} from "./server";
import { createFollowUp } from "./follow-up";
import { createSpeaker, type Speaker } from "./speaker";
import { createSayVoice } from "./voice";

/** Quiet enough for a first try. */
const DEFAULT_VOLUME = 50;
export const NO_VOICE = "! 声を出せなかったので、文字だけ送りました";

function describe(event: LinkEvent): string | null {
  switch (event.type) {
    case "connected":
      return "StackChan とつながりました";
    case "disconnected":
      return "StackChan が切断しました";
    case "ack":
      return `#${event.id} を受信しました`;
    case "tap":
      return `画面がタップされました（${event.count}回目）`;
    case "speech":
      return event.state === "failed" ? "声の再生に失敗しました" : null;
    case "listening":
      return "聞いています…";
    case "recording":
      return null;
    case "recording-cancelled":
      return {
        "no-voice": "声が聞こえなかったので、聞くのをやめました",
        stopped: "聞くのをやめました",
        failed: "聞き取りに失敗しました。もう一度タップしてください",
      }[event.reason];
    case "ignored":
      return `不明なデータを無視しました: ${event.reason}`;
  }
}

export const sendErrors: Record<SendError, string> = {
  "not-connected": "StackChan がつながっていません",
  empty: "文字がありません",
  "too-long": `長すぎます（${MAX_TEXT_CHARS}文字まで）`,
  invalid: `首の角度は、左右が-${HEAD_LIMITS.maxYaw}〜${HEAD_LIMITS.maxYaw}、上下が${HEAD_LIMITS.minPitch}〜${HEAD_LIMITS.maxPitch}の整数です`,
  listening: "聞いている間は声を出せません",
  "old-firmware":
    "本体のファームウェアが古いため、表情と首は動かせません（文字は送れます）",
};

/** Reads a whole number from the environment. */
function numberFromEnv(name: string, min: number, max: number): number | undefined {
  const value = process.env[name];
  if (!value) return undefined;
  const number = Number(value);
  if (Number.isInteger(number) && number >= min && number <= max) return number;
  console.error(`${name} は${min}〜${max}の整数にしてください。`);
  process.exit(1);
}

/** Starts the server with the settings from .env and prints its events. */
export function startFromEnv({
  showAcks = true,
  listen = false,
  onEvent,
  onSound,
}: { showAcks?: boolean } & Pick<LinkServerOptions, "listen" | "onEvent" | "onSound"> = {}) {
  const token = process.env.MAC_LINK_TOKEN;
  if (!token) {
    console.error("MAC_LINK_TOKEN がありません。先に `bun run setup` を実行してください。");
    process.exit(1);
  }
  const settings = {
    on: process.env.MAC_LINK_VOICE !== "off",
    volume: numberFromEnv("MAC_LINK_VOLUME", 0, MAX_VOLUME) ?? DEFAULT_VOLUME,
  };
  const followsUp = process.env.MAC_LINK_FOLLOW_UP !== "off";
  const wakes = process.env.MAC_LINK_WAKE_WORD !== "off";
  const voice = createSayVoice({
    name: process.env.MAC_LINK_VOICE_NAME || "Kyoko",
    rate: numberFromEnv("MAC_LINK_VOICE_RATE", 50, 500),
  });
  const link = startLinkServer({
    token,
    port: Number(process.env.MAC_LINK_PORT ?? DEFAULT_PORT),
    listen,
    wake: wakes,
    onSound,
    onEvent: (event) => {
      const line = describe(event);
      if (line && (event.type !== "ack" || showAcks)) console.log(`← ${line}`);
      followUp.onEvent(event);
      onEvent?.(event);
      if (event.type !== "connected") return;
      if (!link.canSpeak())
        console.log("! 本体のファームウェアが古いため、声は出ません（文字、表情、首は使えます）");
      else if (listen && !link.canListen())
        console.log("! 本体のファームウェアが古いため、声は聞き取れません（文字の入力は使えます）");
      else if (listen && followsUp && !link.canFollowUp())
        console.log("! 本体のファームウェアが古いため、話すたびに画面をタップしてください");
    },
  });
  const followUp = createFollowUp(link, followsUp);
  console.log(`ポート ${link.port} で StackChan を待っています。`);
  if (listen && wakes) console.log("画面に「Hi, StackChan」と出ている間は、そう呼びかけても話せます。");
  if (listen && followsUp) console.log("返事のあとは、タップなしで続けて話せます。");
  return { link, speaker: createSpeaker(link, voice, settings), followUp };
}

function report(result: SendResult & { voiced?: boolean }) {
  if (result.ok) console.log(`→ #${result.id} を送りました`);
  else if (result.reason !== "empty") console.log(`! ${sendErrors[result.reason]}`);
  if (result.ok && result.voiced === false) console.log(NO_VOICE);
}

export function runCommand(link: LinkServer, speaker: Speaker, command: Command) {
  switch (command.type) {
    case "text":
      speaker.say(command.text).then(report);
      return;
    case "face":
      return report(link.setFace(command.emotion));
    case "look":
      return report(link.look(command.pose));
    case "stop":
      speaker.cancel();
      return report(link.halt());
    case "voice":
      speaker.settings.on = command.on;
      return console.log(command.on ? "声を出します" : "次から声を出しません");
    case "volume":
      speaker.settings.volume = command.volume;
      return console.log(`次の声から、大きさを${command.volume}にします`);
    case "help":
      return console.log(HELP);
    case "invalid":
      return console.log(`! ${command.message}`);
  }
}
