import { join } from "node:path";
import type { Usage } from "./brain";
import { parseCommand } from "./commands";
import { DEFAULT_GEMINI_MODEL, DEFAULT_STYLE } from "./gemini";
import { createGeminiVoices, type GeminiVoice } from "./gemini-voices";
import { createTalk, type TalkOutcome } from "./talk";
import { NO_VOICE, runCommand, sendErrors, startFromEnv } from "./terminal";
import { createVoicevox, DEFAULT_VOICEVOX_URL, type VoicevoxStyle } from "./voicevox";

const apiKey = process.env.GEMINI_API_KEY;
if (!apiKey) {
  console.error(
    "GEMINI_API_KEY がありません。https://aistudio.google.com/apikey で作ったキーを mac-link/.env に書いてください。",
  );
  process.exit(1);
}
const model = process.env.MAC_LINK_GEMINI_MODEL || DEFAULT_GEMINI_MODEL;
const persona = await Bun.file(join(import.meta.dir, "../persona.md")).text();

const voicevoxUrl = process.env.MAC_LINK_VOICEVOX_URL || DEFAULT_VOICEVOX_URL;
const voicevox = createVoicevox(voicevoxUrl);
const NO_ENGINE = `合成エンジンにつながりません。VOICEVOX を起動してください。起動していても ${voicevoxUrl}/docs がブラウザで開かないなら、合成エンジンが入っていません`;
const geminiUrl = process.env.MAC_LINK_GEMINI_URL || undefined;
const geminiVoices = createGeminiVoices({ apiKey, url: geminiUrl?.replace(/^ws/, "http") });
/** How many voices are shown at a time. */
const SHOWN_VOICES = 10;
/** What /voices showed last, to be picked by number. */
let candidates: GeminiVoice[] = [];
/** Names from https://ai.google.dev/gemini-api/docs/speech-generation that sound lively. */
const LIVELY = "Puck（陽気）、Laomedeia（陽気）、Fenrir（興奮ぎみ）、Leda（若々しい）、Zephyr（明るい）、Autonoe（明るい）、Sadachbia（いきいき）";
/** Characters that are known for how they talk. */
const TONES: Record<string, string> = {
  ずんだもん:
    "語尾に「〜のだ」「〜なのだ」を付ける。例:「ボクはスタックチャンなのだ」「今日も楽しいのだ」「それは何なのだ？」。不自然になる文では無理に付けない。",
};
let geminiVoice = process.env.MAC_LINK_GEMINI_VOICE || undefined;
let style = process.env.MAC_LINK_GEMINI_STYLE || DEFAULT_STYLE;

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
    voice: geminiVoice,
    style,
    url: geminiUrl,
  },
  speaker.settings,
  show,
);

console.log(`StackChan の画面をタップして話すと、${model} が声で答えます。文字の入力でも話しかけられます。`);
console.log("話した声は Google に送られ、使った分の利用料がかかることがあります。");
console.log("/voices で声の候補を出し、/voice 番号 か /voice 名前 で声を変えられます。/style 説明 で話し方も変えられます。");
console.log("/ で始まる命令も使えます（/help で一覧）。Ctrl+C で終了します。");

/** Shows where the time goes before VOICEVOX speaks. */
const seconds = (ms: number) => `${(ms / 1000).toFixed(1)}秒`;
const details = ({ waitedMs, steps, usage }: { waitedMs: number; steps?: { soundMs: number; wordsMs: number }; usage?: Usage }) =>
  `（${seconds(waitedMs)}で返事${steps && waitedMs ? `、内訳 Gemini の声 ${seconds(steps.soundMs)} → 最初の言葉 ${seconds(steps.wordsMs)} → VOICEVOX の声 ${seconds(waitedMs)}` : ""}${usage ? `、入力 ${usage.input}、出力 ${usage.output} トークン` : ""}）`;

function show(outcome: TalkOutcome) {
  switch (outcome.type) {
    case "answered":
      if (outcome.heard) console.log(`あなた（声）: ${outcome.heard}`);
      console.log(`スタックチャン: ${outcome.reply} ${details(outcome)}`);
      if (outcome.voiceError) console.log(`! VOICEVOX で声を作れませんでした: ${outcome.voiceError}`);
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

/** Gemini thinks, and VOICEVOX speaks. */
function useVoicevox({ id, name }: VoicevoxStyle) {
  // Without it, only the first words are late.
  voicevox.prepare(id).catch(() => {});
  talk.changeVoice({ reader: voicevox.voice(id), tone: TONES[name] });
}

/** So that the new voice is heard at once. */
function greet() {
  talk.tell("声の出し方を変えたよ。今の声で、短く元気にあいさつして。");
}

async function listGeminiVoices(words: string) {
  try {
    const found = await (words ? geminiVoices.search(words) : geminiVoices.recommend());
    candidates = found.slice(0, SHOWN_VOICES);
    if (!found.length) {
      const { total, traits, example } = await geminiVoices.vocabulary();
      console.log(`${words ? `「${words}」に合う` : "高めの"} Gemini の声がありません（全 ${total} 種類）`);
      if (traits.length) return console.log(`探せる言葉の例: ${traits.slice(0, 40).join("、")}`);
      return console.log(`声の特徴を表す言葉が一覧にありません。届いた内容の例: ${example}`);
    }
    console.log(`Gemini の声（${words ? `「${words}」に合う` : "高めの"} ${found.length} 種類から、可愛い声を表す言葉が多い順）:`);
    for (const [index, { id, about }] of candidates.entries()) console.log(`  ${index + 1}. ${id}: ${about}`);
    console.log("/voice 1 のように番号で試せます。/voices playful のように英語でも探せます。");
  } catch (error) {
    console.log(`! Gemini の声の一覧を取れませんでした: ${error instanceof Error ? error.message : error}`);
    console.log(`名前で選べる声: ${LIVELY}`);
  }
}

async function listVoicevoxVoices() {
  const characters = await voicevox.characters().catch(() => null);
  if (!characters) return console.log(`VOICEVOX の声: ${NO_ENGINE}`);
  console.log("VOICEVOX の声:");
  for (const { name, styles } of characters)
    if (styles.length) console.log(`  ${name}: ${styles.map((each) => each.name).join("、")}`);
}

async function changeVoice(wanted: string) {
  const isNumber = /^\d+$/.test(wanted);
  const picked = isNumber ? candidates[Number(wanted) - 1] : undefined;
  if (isNumber && !picked) return console.log("! その番号の声はありません。先に /voices で候補を出してください");
  const name = picked?.id ?? wanted;
  const isGemini = !!picked || /^[\x21-\x7e]+$/.test(name);
  const found = picked ? null : await voicevox.find(name).catch(() => null);
  if (found) {
    useVoicevox(found);
    console.log(`声を VOICEVOX の ${found.label} にしました`);
  } else if (isGemini) {
    geminiVoice = name;
    talk.changeVoice({ reader: null, voice: name, tone: undefined });
    console.log(`声を Gemini の ${name} にしました`);
  } else {
    return console.log(`! 「${name}」という声が見つかりません。/voices で一覧を見てください`);
  }
  greet();
}

// Keeps a VOICEVOX voice from one start to the next.
const wanted = process.env.MAC_LINK_VOICEVOX_NAME;
if (wanted) {
  const found = await voicevox.find(wanted).catch(() => null);
  if (found) useVoicevox(found);
  console.log(
    found
      ? `声は VOICEVOX の ${found.label} です`
      : `! VOICEVOX の「${wanted}」が使えないので、Gemini の声で話します。/voices で状態を確かめられます`,
  );
}

/** The commands that only this program has. */
function runVoiceCommand(line: string): boolean {
  const [, name, value = ""] = line.trim().match(/^\/(\S+)\s*(.*)$/s) ?? [];
  // The candidates come last, where they are not pushed off the screen.
  if (name === "voices") (value ? Promise.resolve() : listVoicevoxVoices()).then(() => listGeminiVoices(value));
  else if (name === "voice" && value && value !== "on" && value !== "off") changeVoice(value);
  else if (name === "style" && value) {
    style = value;
    talk.changeVoice({ reader: null, voice: geminiVoice, style, tone: undefined });
    console.log("話し方を変えました（Gemini の声で話します）");
    greet();
  } else if (name === "style") console.log(`今の話し方: ${style}`);
  else return false;
  return true;
}

for await (const line of console) {
  if (runVoiceCommand(line)) continue;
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
