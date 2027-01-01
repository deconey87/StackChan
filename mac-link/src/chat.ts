import { join } from "node:path";
import type { Usage } from "./brain";
import { createClaudeBrain, DEFAULT_MODEL } from "./claude";
import { parseCommand } from "./commands";
import { createConversation, type Outcome } from "./conversation";
import { NO_VOICE, runCommand, sendErrors, startFromEnv } from "./terminal";

const persona = await Bun.file(join(import.meta.dir, "../persona.md")).text();
const model = process.env.MAC_LINK_MODEL || DEFAULT_MODEL;
const { link, speaker } = startFromEnv({ showAcks: false });
const conversation = createConversation(createClaudeBrain({ persona, model }), link, speaker.say);

console.log(`ここに文字を入力して Enter を押すと、${model} が答えます（声は聞き取れません）。`);
console.log("1回ごとに Claude API の利用料がかかります。");
console.log("/ で始まる命令も使えます（/help で一覧）。Ctrl+C で終了します。");

const tokens = (usage: Usage) => `（入力 ${usage.input}、出力 ${usage.output} トークン）`;

function show(outcome: Outcome) {
  switch (outcome.type) {
    case "answered":
      console.log(`スタックチャン: ${outcome.reply} ${tokens(outcome.usage)}`);
      if (outcome.undelivered) console.log(`! ${sendErrors[outcome.undelivered]}`);
      else if (outcome.voiced === false) console.log(NO_VOICE);
      break;
    case "failed":
      console.log(`! ${outcome.message}${outcome.usage ? ` ${tokens(outcome.usage)}` : ""}`);
      break;
    case "not-connected":
      console.log(`! ${sendErrors["not-connected"]}（Claude は呼び出していません）`);
  }
}

for await (const line of console) {
  const command = parseCommand(line);
  // Commands do not wait for an answer, so /stop works at any time.
  if (command.type !== "text") runCommand(link, speaker, command);
  else if (command.text) {
    if (link.isConnected()) console.log("… 考えています");
    conversation.say(command.text).then(show, (error) => {
      console.error("! 予期しないエラーです:", error);
    });
  }
}
await conversation.settled();
link.stop();
