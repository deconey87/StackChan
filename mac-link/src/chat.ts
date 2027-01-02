import { join } from "node:path";
import type { Usage } from "./brain";
import { createClaudeBrain, DEFAULT_MODEL } from "./claude";
import { parseCommand } from "./commands";
import { createConversation, type Outcome } from "./conversation";
import { createMacEars, type Ears } from "./ears";
import { NO_VOICE, runCommand, sendErrors, startFromEnv } from "./terminal";

const persona = await Bun.file(join(import.meta.dir, "../persona.md")).text();
const model = process.env.MAC_LINK_MODEL || DEFAULT_MODEL;
// Listening is optional. Typing works without it.
const ears = await createMacEars().catch((error: Error) => {
  console.log(`! 声の聞き取りを準備できませんでした。文字の入力は使えます（${error.message}）`);
  return null;
});
const { link, speaker, followUp } = startFromEnv({
  showAcks: false,
  listen: !!ears,
  onEvent: (event) => {
    if (ears && event.type === "recording") hear(ears, event.pcm);
  },
});
const conversation = createConversation(createClaudeBrain({ persona, model }), link, speaker.say);

console.log(`ここに文字を入力して Enter を押すと、${model} が答えます。`);
if (ears) console.log("StackChan の画面をタップすると、声でも話しかけられます。");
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

async function ask(text: string): Promise<Outcome | null> {
  if (link.isConnected()) console.log("… 考えています");
  try {
    const outcome = await conversation.say(text);
    show(outcome);
    return outcome;
  } catch (error) {
    console.error("! 予期しないエラーです:", error);
    return null;
  }
}

/** Answers a recording. StackChan looks busy until it gets a text, so it always gets one. */
async function hear(ears: Ears, pcm: Uint8Array) {
  let text: string;
  try {
    text = await ears.transcribe(pcm);
  } catch (error) {
    console.log(`! 声を文字にできませんでした: ${error instanceof Error ? error.message : error}`);
    await speaker.say("ごめん、うまく聞き取れなかったよ");
    return;
  }
  if (!text) {
    console.log("! 言葉が聞き取れませんでした（Claude は呼び出していません）");
    followUp.askedAgain(await speaker.say("ごめん、もう一度言ってくれる？"));
    return;
  }
  console.log(`あなた（声）: ${text}`);
  const outcome = await ask(text);
  if (outcome?.type === "answered") followUp.answered(outcome);
  else await speaker.say("ごめん、うまく考えられなかったよ");
}

for await (const line of console) {
  const command = parseCommand(line);
  if (command.type === "stop" || (command.type === "text" && command.text)) followUp.pause();
  // Commands do not wait for an answer, so /stop works at any time.
  if (command.type !== "text") runCommand(link, speaker, command);
  else if (command.text) ask(command.text);
}
await conversation.settled();
link.stop();
