import { join } from "node:path";
import type { Usage } from "./brain";
import { parseCommand } from "./commands";
import { DEFAULT_GEMINI_MODEL } from "./gemini";
import { createTalk, type TalkOutcome } from "./talk";
import { NO_VOICE, runCommand, sendErrors, startFromEnv } from "./terminal";

const apiKey = process.env.GEMINI_API_KEY;
if (!apiKey) {
  console.error(
    "GEMINI_API_KEY がありません。https://aistudio.google.com/apikey で作ったキーを mac-link/.env に書いてください。",
  );
  process.exit(1);
}
const model = process.env.MAC_LINK_GEMINI_MODEL || DEFAULT_GEMINI_MODEL;
const persona = await Bun.file(join(import.meta.dir, "../persona.md")).text();

const { link, speaker } = startFromEnv({
  showAcks: false,
  listen: true,
  onEvent: (event) => talk.onEvent(event),
  onSound: (pcm) => talk.onSound(pcm),
});
const talk = createTalk(
  link,
  {
    apiKey,
    persona,
    model,
    voice: process.env.MAC_LINK_GEMINI_VOICE,
    url: process.env.MAC_LINK_GEMINI_URL,
  },
  speaker.settings,
  show,
);

console.log(`StackChan の画面をタップして話すと、${model} が声で答えます。文字の入力でも話しかけられます。`);
console.log("話した声は Google に送られ、使った分の利用料がかかることがあります。");
console.log("/ で始まる命令も使えます（/help で一覧）。Ctrl+C で終了します。");

const details = (waitedMs: number, usage?: Usage) =>
  `（${(waitedMs / 1000).toFixed(1)}秒で返事${usage ? `、入力 ${usage.input}、出力 ${usage.output} トークン` : ""}）`;

function show(outcome: TalkOutcome) {
  switch (outcome.type) {
    case "answered":
      if (outcome.heard) console.log(`あなた（声）: ${outcome.heard}`);
      console.log(`スタックチャン: ${outcome.reply} ${details(outcome.waitedMs, outcome.usage)}`);
      if (!outcome.voiced && speaker.settings.on) console.log(NO_VOICE);
      break;
    case "silent":
      if (outcome.heard) console.log(`あなた（声）: ${outcome.heard}`);
      console.log("! Gemini は声で答えませんでした");
      break;
    case "unheard":
      console.log("! 声が聞き取れませんでした（Gemini には送っていません）");
      break;
    case "failed":
      console.log(`! ${outcome.message}`);
      break;
    case "not-connected":
      console.log(`! ${sendErrors["not-connected"]}（Gemini には送っていません）`);
  }
}

for await (const line of console) {
  const command = parseCommand(line);
  if (command.type === "text") {
    if (command.text) talk.tell(command.text);
    continue;
  }
  if (command.type === "stop") talk.cancel();
  runCommand(link, speaker, command);
}
talk.stop();
link.stop();
