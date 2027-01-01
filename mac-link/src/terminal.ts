import { type Command, HELP } from "./commands";
import { DEFAULT_PORT, HEAD_LIMITS, MAX_TEXT_CHARS } from "./protocol";
import {
  type LinkEvent,
  type LinkServer,
  type SendError,
  startLinkServer,
} from "./server";

function describe(event: LinkEvent): string {
  switch (event.type) {
    case "connected":
      return "StackChan とつながりました";
    case "disconnected":
      return "StackChan が切断しました";
    case "ack":
      return `#${event.id} を受信しました`;
    case "tap":
      return `画面がタップされました（${event.count}回目）`;
    case "ignored":
      return `不明なデータを無視しました: ${event.reason}`;
  }
}

export const sendErrors: Record<SendError, string> = {
  "not-connected": "StackChan がつながっていません",
  empty: "文字がありません",
  "too-long": `長すぎます（${MAX_TEXT_CHARS}文字まで）`,
  invalid: `首の角度は、左右が-${HEAD_LIMITS.maxYaw}〜${HEAD_LIMITS.maxYaw}、上下が${HEAD_LIMITS.minPitch}〜${HEAD_LIMITS.maxPitch}の整数です`,
  "old-firmware":
    "本体のファームウェアが古いため、表情と首は動かせません（文字は送れます）",
};

/** Starts the server with the settings from .env and prints its events. */
export function startFromEnv({ showAcks = true } = {}): LinkServer {
  const token = process.env.MAC_LINK_TOKEN;
  if (!token) {
    console.error("MAC_LINK_TOKEN がありません。先に `bun run setup` を実行してください。");
    process.exit(1);
  }
  const link = startLinkServer({
    token,
    port: Number(process.env.MAC_LINK_PORT ?? DEFAULT_PORT),
    onEvent: (event) => {
      if (event.type !== "ack" || showAcks) console.log(`← ${describe(event)}`);
    },
  });
  console.log(`ポート ${link.port} で StackChan を待っています。`);
  return link;
}

function send(link: LinkServer, command: Exclude<Command, { type: "help" | "invalid" }>) {
  switch (command.type) {
    case "text":
      return link.sendText(command.text);
    case "face":
      return link.setFace(command.emotion);
    case "look":
      return link.look(command.pose);
    case "stop":
      return link.stopHead();
  }
}

export function runCommand(link: LinkServer, command: Command) {
  if (command.type === "help") {
    console.log(HELP);
    return;
  }
  if (command.type === "invalid") {
    console.log(`! ${command.message}`);
    return;
  }
  const result = send(link, command);
  if (result.ok) console.log(`→ #${result.id} を送りました`);
  else if (result.reason !== "empty") console.log(`! ${sendErrors[result.reason]}`);
}
