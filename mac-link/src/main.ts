import { type Command, HELP, parseCommand } from "./commands";
import { DEFAULT_PORT, HEAD_LIMITS, MAX_TEXT_CHARS } from "./protocol";
import {
  type LinkEvent,
  type SendError,
  type SendResult,
  startLinkServer,
} from "./server";

const token = process.env.MAC_LINK_TOKEN;
if (!token) {
  console.error("MAC_LINK_TOKEN がありません。先に `bun run setup` を実行してください。");
  process.exit(1);
}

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

const link = startLinkServer({
  token,
  port: Number(process.env.MAC_LINK_PORT ?? DEFAULT_PORT),
  onEvent: (event) => console.log(`← ${describe(event)}`),
});

console.log(`ポート ${link.port} で StackChan を待っています。`);
console.log("文字か命令を入力して Enter で送信、/help で命令の一覧、Ctrl+C で終了します。");

const reasons: Record<SendError, string> = {
  "not-connected": "StackChan がつながっていません",
  empty: "文字がありません",
  "too-long": `長すぎます（${MAX_TEXT_CHARS}文字まで）`,
  invalid: `首の角度は、左右が-${HEAD_LIMITS.maxYaw}〜${HEAD_LIMITS.maxYaw}、上下が${HEAD_LIMITS.minPitch}〜${HEAD_LIMITS.maxPitch}の整数です`,
  "old-firmware":
    "本体のファームウェアが古いため、表情と首は動かせません（文字は送れます）",
};

function run(command: Exclude<Command, { type: "help" | "invalid" }>): SendResult {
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

for await (const line of console) {
  const command = parseCommand(line);
  if (command.type === "help") {
    console.log(HELP);
    continue;
  }
  if (command.type === "invalid") {
    console.log(`! ${command.message}`);
    continue;
  }
  const result = run(command);
  if (result.ok) console.log(`→ #${result.id} を送りました`);
  else if (result.reason !== "empty") console.log(`! ${reasons[result.reason]}`);
}
link.stop();
