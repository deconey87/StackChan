import { DEFAULT_PORT, MAX_TEXT_CHARS } from "./protocol";
import { type LinkEvent, startLinkServer } from "./server";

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
console.log("文字を入力して Enter で送信、Ctrl+C で終了します。");

const reasons = {
  "not-connected": "StackChan がつながっていません",
  empty: "文字がありません",
  "too-long": `長すぎます（${MAX_TEXT_CHARS}文字まで）`,
};
for await (const line of console) {
  const result = link.sendText(line);
  if (result.ok) console.log(`→ #${result.id} を送りました`);
  else if (result.reason !== "empty") console.log(`! ${reasons[result.reason]}`);
}
link.stop();
