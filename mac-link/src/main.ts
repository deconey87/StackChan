import { parseCommand } from "./commands";
import { runCommand, startFromEnv } from "./terminal";

const link = startFromEnv();
console.log("文字か命令を入力して Enter で送信、/help で命令の一覧、Ctrl+C で終了します。");
for await (const line of console) runCommand(link, parseCommand(line));
link.stop();
