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
/** What /voices offers, to be picked by number. */
let candidates: GeminiVoice[] = [];
let shown = 0;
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

/** Each call shows the next ones, and starts over at the end. */
async function listGeminiVoices() {
  try {
    if (!candidates.length) candidates = await geminiVoices.recommend();
    if (!candidates.length) return console.log(`Gemini の声の一覧が空でした。名前で選べる声: ${LIVELY}`);
    if (shown >= candidates.length) shown = 0;
    const next = candidates.slice(shown, shown + SHOWN_VOICES);
    console.log(`Gemini の高めの声（${candidates.length} 種類のうち ${shown + 1}〜${shown + next.length}）:`);
    for (const { id, about } of next) console.log(`  ${++shown}. ${id}: ${about}`);
    console.log("/voice 1 のように番号で試せます。もう一度 /voices と打つと、続きを出します。");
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

/** Gemini itself speaks. */
function useGemini(id: string) {
  geminiVoice = id;
  talk.changeVoice({ reader: null, voice: id, tone: undefined });
}

/** Finds the id behind a name. Says why when it cannot be told. */
async function findGeminiVoice(name: string): Promise<string | null> {
  let found: GeminiVoice[];
  try {
    found = await geminiVoices.named(name);
  } catch {
    return name; // Without the list, Gemini has to judge.
  }
  if (found.length === 1) return found[0]!.id;
  if (!found.length) console.log(`! 「${name}」という声が見つかりません。/voices で一覧を見てください`);
  else {
    candidates = found;
    shown = found.length;
    console.log(`「${name}」という名前の声が ${found.length} 種類あります。/voice 番号 で選んでください:`);
    for (const [index, { id, about }] of found.entries()) console.log(`  ${index + 1}. ${id}: ${about}`);
  }
  return null;
}

async function changeVoice(wanted: string) {
  const isNumber = /^\d+$/.test(wanted);
  const picked = isNumber ? candidates[Number(wanted) - 1] : undefined;
  if (isNumber && !picked) return console.log("! その番号の声はありません。先に /voices で候補を出してください");
  const voicevoxStyle = picked ? null : await voicevox.find(wanted).catch(() => null);
  if (voicevoxStyle) {
    useVoicevox(voicevoxStyle);
    console.log(`声を VOICEVOX の ${voicevoxStyle.label} にしました`);
  } else {
    const id = picked?.id ?? (await findGeminiVoice(wanted));
    if (!id) return;
    useGemini(id);
    console.log(`声を Gemini の ${id} にしました`);
  }
  greet();
}

// Keeps a voice from one start to the next.
const wanted = process.env.MAC_LINK_VOICEVOX_NAME;
const kept = wanted ? await voicevox.find(wanted).catch(() => null) : null;
if (kept) {
  useVoicevox(kept);
  console.log(`声は VOICEVOX の ${kept.label} です`);
  if (geminiVoice) console.log("MAC_LINK_GEMINI_VOICE は使いません。Gemini の声にするには、.env の MAC_LINK_VOICEVOX_NAME を消してください");
} else {
  if (wanted) console.log(`! VOICEVOX の「${wanted}」が使えないので、Gemini の声で話します。/voices で状態を確かめられます`);
  if (geminiVoice) {
    const id = await findGeminiVoice(geminiVoice);
    if (id) useGemini(id);
    else geminiVoice = undefined;
    console.log(`声は Gemini の ${id ?? "いつもの声"} です`);
  }
}

/** The commands that only this program has. */
function runVoiceCommand(line: string): boolean {
  const [, name, value = ""] = line.trim().match(/^\/(\S+)\s*(.*)$/s) ?? [];
  // The candidates come last, where they are not pushed off the screen.
  if (name === "voices") (shown ? Promise.resolve() : listVoicevoxVoices()).then(listGeminiVoices);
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
