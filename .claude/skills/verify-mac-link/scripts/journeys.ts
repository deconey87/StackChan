// The feature map as code. Every check carries the ID from features/*.md.
import { join } from "node:path";
import { statSync } from "node:fs";
import { firmware } from "./firmware";
import { type Mode, Session, until } from "./session";
import { knock, quiet } from "./sound";

type Check = (id: string, run: () => Promise<void>) => Promise<void>;
type Journey = { mode: Mode; settings?: Record<string, string>; run: (s: Session, check: Check) => Promise<void> };

function same(what: string, actual: unknown, expected: unknown) {
  if (!Bun.deepEquals(actual, expected))
    throw new Error(`${what} is ${JSON.stringify(actual)}, not ${JSON.stringify(expected)}`);
}

const received = (s: Session, id: number) => Buffer.concat(s.stackchan.speeches.get(id) ?? []);
const lastSpeech = (s: Session) => Math.max(0, ...s.stackchan.speeches.keys());
/** Long enough for several windows of sound. */
const LONG = "むかしむかし、あるところに、おじいさんとおばあさんがいました。おじいさんは山へしばかりに、おばあさんは川へせんたくに行きました。";

export const journeys: Record<string, Journey> = {
  connection: {
    mode: "start",
    async run(s, check) {
      await check("conn-setup", async () => {
        const before = s.firmwareConfig();
        if (!/^\w{48}$/.test(before.token)) throw new Error("setup made no token");
        if (!/^ws:\/\/.+\.local:8765\/device$/.test(before.url)) throw new Error(`unexpected address ${before.url}`);
        await s.setup();
        same("the token after a second setup", s.firmwareConfig().token, before.token);
        same("access to the firmware file", before.mode, 0o600);
        same("access to .env", statSync(join(s.root, ".env")).mode & 0o777, 0o600);
      });
      await check("conn-refuse", async () => {
        const stranger = await s.connect({ token: "wrong" });
        same("the link of a stranger", stranger.screen.status, "Disconnected, retrying...");
        if (s.read("terminal").includes("つながりました")) throw new Error("the stranger was let in");
        s.device = null;
      });
      await check("conn-away", async () => {
        s.type("だれかいる？");
        await s.expect("terminal", "! StackChan がつながっていません");
      });
      await check("conn-ready", async () => {
        await s.connect();
        await s.expect("terminal", "← StackChan とつながりました");
        await s.expect("screen", "status: Connected");
      });
      await check("conn-replace", async () => {
        const first = s.stackchan;
        await s.connect();
        await until("the old link to close", () => first.closeCode);
        same("the close code of the old link", first.closeCode, 1000);
        s.type("/happy");
        await s.expect("screen", "face: happy");
        same("the face of the old StackChan", first.screen.face, "neutral");
      });
      await check("conn-drop", async () => {
        s.disconnect();
        await s.expect("terminal", "← StackChan が切断しました");
        await s.connect();
        await s.expect("screen", "status: Connected");
      });
      await check("conn-old", async () => {
        await s.connect({ version: 1 });
        await s.expect("terminal", "本体のファームウェアが古いため、声は出ません");
        s.type("/sad");
        await s.expect("terminal", "! 本体のファームウェアが古いため、表情と首は動かせません");
        s.type("文字だけ");
        await s.expect("screen", "bubble: 文字だけ");
      });
    },
  },

  "typed-commands": {
    mode: "start",
    settings: { MAC_LINK_VOICE: "off" },
    async run(s, check) {
      await s.connect();
      await check("cmd-text", async () => {
        s.type("  こんにちは   世界 ");
        await s.expect("screen", "bubble: こんにちは 世界 |");
        await s.expect("terminal", "を受信しました");
        s.type("あ".repeat(101));
        await s.expect("terminal", "! 長すぎます（100文字まで）");
        s.type("あ".repeat(100));
        await s.expect("screen", `bubble: ${"あ".repeat(100)} |`);
      });
      await check("cmd-face", async () => {
        for (const face of ["happy", "angry", "sad", "doubt", "sleepy", "neutral"]) {
          s.type(`/${face}`);
          await s.expect("screen", `face: ${face}`);
        }
      });
      await check("cmd-look", async () => {
        for (const [line, head] of [["left", "-30,0"], ["right", "30,0"], ["up", "0,30"], ["center", "0,0"], ["-10 5", "-10,5"], ["45 45", "45,45"]]) {
          s.type(`/look ${line}`);
          await s.expect("screen", `head: ${head} |`);
        }
      });
      await check("cmd-look-limit", async () => {
        const before = s.stackchan.screen.head;
        for (const angles of ["46 0", "-46 0", "0 46", "0 -1"]) {
          s.type(`/look ${angles}`);
          await s.expect("terminal", "! 首の角度は");
        }
        s.type("/look 1.5 0");
        await s.expect("terminal", "! 使い方: /look");
        same("the head after refused angles", s.stackchan.screen.head, before);
      });
      await check("cmd-stop", async () => {
        s.type("/stop");
        await s.expect("wire", '\\"type\\":\\"stop\\"');
        await s.expect("terminal", "を受信しました");
      });
      await check("cmd-help", async () => {
        s.type("/help");
        await s.expect("terminal", "使える命令:");
        s.type("/dance");
        await s.expect("terminal", "! 「/dance」という命令はありません");
      });
      await check("cmd-tap", async () => {
        s.tap();
        await s.expect("terminal", "← 画面がタップされました（1回目）");
      });
    },
  },

  "speech-output": {
    mode: "start",
    async run(s, check) {
      await s.connect();
      await check("voice-plays", async () => {
        s.type("おはよう、いい天気だね");
        await s.expect("screen", "sound: playing", 10_000);
        await s.expect("screen", "bubble: おはよう、いい天気だね | face: neutral | head: 0,0 | sound: playing | volume: 50");
        await s.expect("screen", "sound: finished", 10_000);
        const pcm = received(s, lastSpeech(s));
        if (pcm.length < firmware.sampleRate) throw new Error(`only ${pcm.length} bytes of sound arrived`);
        if (!pcm.some((byte) => byte !== 0)) throw new Error("the sound is silent");
      });
      await check("voice-volume", async () => {
        s.type("/volume 30");
        await s.expect("terminal", "大きさを30にします");
        s.type("小さい声");
        await s.expect("screen", "sound: playing | volume: 30", 10_000);
        s.type("/volume 101");
        await s.expect("terminal", "! 使い方: /volume");
      });
      await check("voice-paced", async () => {
        s.type(LONG);
        await s.expect("screen", `bubble: ${LONG}`, 10_000);
        await s.expect("screen", "sound: playing");
        await s.expect("screen", "sound: finished", 40_000);
        if (received(s, lastSpeech(s)).length <= firmware.windowBytes) throw new Error("too short to fill the buffer");
        same("the most sound that waited", s.stackchan.mostWaiting <= firmware.windowBytes, true);
      });
      await check("voice-stop", async () => {
        s.type(LONG);
        await s.expect("screen", "sound: playing", 10_000);
        s.type("/stop");
        await s.expect("screen", "sound: stopped");
      });
      await check("voice-replace", async () => {
        s.type(LONG);
        await s.expect("screen", "sound: playing", 10_000);
        const first = lastSpeech(s);
        s.type("やっぱりこっち");
        await s.expect("screen", "bubble: やっぱりこっち", 10_000);
        await until("a second voice", () => lastSpeech(s) > first);
        await s.expect("screen", "sound: finished", 10_000);
      });
      await check("voice-off", async () => {
        const before = lastSpeech(s);
        s.type("/voice off");
        s.type("しずかに");
        await s.expect("screen", "bubble: しずかに");
        await s.expect("terminal", "を受信しました");
        same("the last voice", lastSpeech(s), before);
      });
      await check("voice-no-files", async () => same("recordings left on the Mac", s.leftovers(), []));
    },
  },

  "typed-conversation": {
    mode: "chat",
    async run(s, check) {
      await check("chat-away", async () => {
        s.type("だれかいる？");
        await s.expect("terminal", "Claude は呼び出していません");
        same("the calls of Claude", s.questions.length, 0);
      });
      await s.connect();
      await check("chat-answer", async () => {
        s.prepareAnswer({ reply: "やあ、元気だよ", emotion: "happy", head: "left" });
        s.type("元気？");
        await s.expect("terminal", "… 考えています");
        await s.expect("terminal", "スタックチャン: やあ、元気だよ （入力 11、出力 7 トークン）", 10_000);
        await s.expect("screen", "bubble: やあ、元気だよ | face: happy | head: -30,0 | sound: playing");
        await s.expect("screen", "sound: finished", 10_000);
        const heard = await s.transcribe(received(s, lastSpeech(s)));
        if (!heard.includes("元気")) throw new Error(`the voice says "${heard}"`);
      });
      await check("chat-history", async () => {
        s.prepareAnswer({ reply: "さっき聞いたよ", emotion: "doubt", head: "none" });
        s.type("覚えてる？");
        await s.expect("screen", "bubble: さっき聞いたよ | face: doubt | head: -30,0", 10_000);
        same("what Claude was told", s.questions.at(-1)?.messages, [
          { role: "user", content: "元気？" },
          { role: "assistant", content: "やあ、元気だよ" },
          { role: "user", content: "覚えてる？" },
        ]);
      });
      await check("chat-command", async () => {
        s.prepareAnswer({ delayMs: 1500, reply: "おまたせ", emotion: "neutral", head: "none" });
        s.type("ゆっくり考えて");
        s.type("/sleepy");
        await s.expect("screen", "face: sleepy", 1000);
        if (s.read("terminal").includes("おまたせ")) throw new Error("the command waited for the answer");
        await s.expect("terminal", "スタックチャン: おまたせ", 10_000);
      });
      await check("chat-failure", async () => {
        for (const [status, text] of [[401, "ant auth login"], [429, "利用が集中しています"], [529, "（529）"]] as const) {
          s.prepareAnswer({ status });
          s.type("失敗するはず");
          await s.expect("terminal", text);
        }
        s.prepareAnswer({ reply: "もう大丈夫" });
        s.type("なおった？");
        await s.expect("screen", "bubble: もう大丈夫", 10_000);
        if (JSON.stringify(s.questions.at(-1)).includes("失敗するはず")) throw new Error("a failed question was remembered");
      });
    },
  },

  "voice-conversation": {
    mode: "chat",
    settings: { MAC_LINK_FOLLOW_UP: "off" },
    async run(s, check) {
      await s.connect();
      const question = await s.voiceOf("明日の朝、公園に行こう");
      await check("talk-answer", async () => {
        await s.expect("screen", "status: 「Hi, StackChan」かタップ");
        s.prepareAnswer({ delayMs: 500, reply: "公園、楽しみだね", emotion: "happy", head: "up" });
        await s.hear(Buffer.concat([quiet(300), question]));
        await s.expect("screen", "status: 聞いています");
        await s.expect("terminal", "← 聞いています…");
        await s.expect("screen", "status: 考えています", 15_000);
        await s.expect("terminal", "あなた（声）: ", 15_000);
        await s.expect("terminal", "スタックチャン: 公園、楽しみだね", 10_000);
        const told = s.questions.at(-1)?.messages.at(-1)?.content ?? "";
        if (!told.includes("公園")) throw new Error(`Claude was told "${told}"`);
        await s.expect("screen", "status: 「Hi, StackChan」かタップ | bubble: 公園、楽しみだね | face: happy | head: 0,30");
      });
      await check("talk-interrupt", async () => {
        s.prepareAnswer({ reply: LONG });
        s.type("長い話をして");
        await s.expect("screen", `bubble: ${LONG}`, 10_000);
        await s.expect("screen", "sound: playing");
        s.prepareAnswer({ reply: "うん、行こうね" });
        await s.hear(Buffer.concat([quiet(300), question]));
        await s.expect("screen", "sound: stopped");
        await s.expect("screen", "status: 聞いています");
        await s.expect("terminal", "スタックチャン: うん、行こうね", 15_000);
      });
      await check("talk-tap-end", async () => {
        s.prepareAnswer({ reply: "はやいね" });
        await s.hear(question);
        await s.expect("screen", "status: 聞いています");
        await Bun.sleep((question.length / 2 / firmware.sampleRate) * 1000 + 200);
        same("the screen while listening", s.stackchan.screen.status, "聞いています");
        s.tap();
        await s.expect("screen", "status: 考えています", 500);
        await s.expect("terminal", "スタックチャン: はやいね", 15_000);
      });
      await check("talk-silence", async () => {
        const calls = s.questions.length;
        await s.hear(quiet(100));
        await s.expect("terminal", "← 声が聞こえなかったので、聞くのをやめました", 10_000);
        await s.expect("screen", "status: 「Hi, StackChan」かタップ");
        same("the calls of Claude", s.questions.length, calls);
      });
      await check("talk-noise", async () => {
        const calls = s.questions.length;
        await s.hear(knock());
        await s.expect("terminal", "! 言葉が聞き取れませんでした（Claude は呼び出していません）", 10_000);
        await s.expect("wire", "ごめん、もう一度言ってくれる？", 10_000);
        await s.expect("screen", "status: 「Hi, StackChan」かタップ | bubble: ごめん、もう一度言ってくれる？");
        same("the calls of Claude", s.questions.length, calls);
      });
      await check("talk-failure", async () => {
        s.prepareAnswer({ status: 529 });
        await s.hear(question);
        await s.expect("screen", "bubble: ごめん、うまく考えられなかったよ", 15_000);
        await s.expect("screen", "status: 「Hi, StackChan」かタップ");
      });
      await check("talk-stop", async () => {
        await s.hear(question);
        await s.expect("screen", "status: 聞いています");
        s.type("/stop");
        await s.expect("terminal", "← 聞くのをやめました");
        await s.expect("screen", "status: 「Hi, StackChan」かタップ");
      });
      await check("talk-no-files", async () => same("recordings left on the Mac", s.leftovers(), []));
    },
  },

  "wake-word": {
    mode: "chat",
    async run(s, check) {
      await s.connect();
      const question = await s.voiceOf("明日の朝、公園に行こう");
      const more = await s.voiceOf("お弁当も持っていこう");
      await check("wake-answer", async () => {
        await s.expect("screen", "status: 「Hi, StackChan」かタップ");
        s.prepareAnswer({ reply: "公園、楽しみだね" });
        await s.call(Buffer.concat([quiet(300), question]));
        await s.expect("screen", "status: 聞いています");
        s.prepareReply(Buffer.concat([quiet(300), more]));
        await s.expect("terminal", "スタックチャン: 公園、楽しみだね", 15_000);
        s.prepareAnswer({ reply: "いいね、作ろう" });
        await s.expect("terminal", "スタックチャン: いいね、作ろう", 20_000);
        same("taps and recordings", [s.stackchan.taps, s.stackchan.recordings.size], [0, 2]);
      });
      await check("wake-silence", async () => {
        await s.expect("screen", "status: 「Hi, StackChan」かタップ", 20_000);
        const calls = s.questions.length;
        await s.call(quiet(100));
        await s.expect("terminal", "← 声が聞こえなかったので、聞くのをやめました", 10_000);
        await s.expect("screen", "status: 「Hi, StackChan」かタップ");
        same("the calls of Claude", s.questions.length, calls);
      });
    },
  },

  "wake-word-off": {
    mode: "chat",
    settings: { MAC_LINK_WAKE_WORD: "off" },
    async run(s, check) {
      await s.connect();
      await check("wake-off", async () => {
        await s.expect("screen", "status: タップして話す");
        await s.call(quiet(100));
        await Bun.sleep(300);
        same("the recordings without the wake word", s.stackchan.recordings.size, 0);
        await s.hear(await s.voiceOf("元気？"));
        await s.expect("terminal", "あなた（声）: 元気", 15_000);
      });
    },
  },

  "follow-up": {
    mode: "chat",
    async run(s, check) {
      await s.connect();
      const question = await s.voiceOf("明日の朝、公園に行こう");
      const more = await s.voiceOf("お弁当も持っていこう");
      await check("follow-answer", async () => {
        s.prepareAnswer({ reply: "公園、楽しみだね" });
        await s.hear(Buffer.concat([quiet(300), question]));
        s.prepareReply(Buffer.concat([quiet(300), more]));
        await s.expect("terminal", "スタックチャン: 公園、楽しみだね", 15_000);
        s.prepareAnswer({ reply: "いいね、作ろう" });
        await s.expect("screen", "sound: playing");
        same("the screen during the voice", s.stackchan.screen.status, "「Hi, StackChan」かタップ");
        await s.expect("screen", "status: 聞いています", 10_000);
        same("the voice when it listens", s.stackchan.screen.sound, "finished");
        await s.expect("terminal", "スタックチャン: いいね、作ろう", 15_000);
        same("taps and recordings", [s.stackchan.taps, s.stackchan.recordings.size], [1, 2]);
      });
      await check("follow-silence", async () => {
        await s.expect("screen", "status: 聞いています", 10_000);
        const calls = s.questions.length;
        await s.expect("terminal", "← 声が聞こえなかったので、聞くのをやめました", 10_000);
        await s.expect("screen", "status: 「Hi, StackChan」かタップ");
        same("the calls of Claude", s.questions.length, calls);
      });
      await check("follow-decline", async () => {
        await s.hear(question);
        await s.expect("terminal", "スタックチャン: ", 15_000);
        await s.expect("screen", "status: 聞いています", 10_000);
        const calls = s.questions.length;
        s.tap();
        await s.expect("terminal", "← 声が聞こえなかったので、聞くのをやめました", 1000);
        await s.expect("screen", "status: 「Hi, StackChan」かタップ");
        same("the calls of Claude", s.questions.length, calls);
      });
      await check("follow-stop", async () => {
        s.prepareAnswer({ reply: LONG });
        await s.hear(question);
        await s.expect("screen", `bubble: ${LONG}`, 15_000);
        await s.expect("screen", "sound: playing");
        const recordings = s.stackchan.recordings.size;
        s.type("/stop");
        await s.expect("screen", "sound: stopped");
        await Bun.sleep(300);
        same("the recordings after /stop", s.stackchan.recordings.size, recordings);
      });
      await check("follow-again", async () => {
        await s.hear(knock());
        s.prepareReply(knock());
        await s.expect("wire", "ごめん、もう一度言ってくれる？", 10_000);
        await s.expect("screen", "status: 聞いています", 10_000);
        const recordings = s.stackchan.recordings.size;
        await s.expect("screen", "status: 考えています", 10_000);
        await s.expect("screen", "sound: playing", 10_000);
        await s.expect("screen", "sound: finished", 10_000);
        await Bun.sleep(300);
        same("the recordings after the second noise", s.stackchan.recordings.size, recordings);
      });
      await check("follow-typed", async () => {
        const recordings = s.stackchan.recordings.size;
        s.type("元気？");
        await s.expect("terminal", "スタックチャン: ", 10_000);
        await s.expect("screen", "sound: playing");
        await s.expect("screen", "sound: finished", 10_000);
        await Bun.sleep(300);
        same("the recordings after a typed question", s.stackchan.recordings.size, recordings);
      });
      await check("follow-old", async () => {
        await s.connect({ version: 4 });
        await s.expect("terminal", "! 本体のファームウェアが古いため、話すたびに画面をタップしてください");
        await s.hear(question);
        await s.expect("terminal", "スタックチャン: ", 15_000);
        await s.expect("screen", "sound: playing");
        await s.expect("screen", "sound: finished", 10_000);
        await Bun.sleep(300);
        same("the recordings of old firmware", s.stackchan.recordings.size, 1);
      });
    },
  },

  "gemini-follow-up": {
    mode: "gemini",
    async run(s, check) {
      await s.connect();
      const question = await s.voiceOf("明日の朝、公園に行こう");
      const followsUp = async () => {
        const asked = s.spokenQuestions.length;
        await s.hear(Buffer.concat([quiet(300), question]));
        s.prepareReply(Buffer.concat([quiet(300), question]));
        await s.expect("terminal", "スタックチャン: ", 15_000);
        await s.expect("screen", "status: 聞いています", 10_000);
        await until("a second question", () => s.spokenQuestions.length === asked + 2, 10_000);
        await until("the microphone without a voice", () => s.read("terminal").includes("← 声が聞こえなかったので"), 20_000);
      };
      await check("gemini-follow-answer", followsUp);
      await check("gemini-follow-typed", async () => {
        await s.hear(question);
        await s.expect("screen", "sound: playing", 15_000);
        const recordings = s.stackchan.recordings.size;
        s.prepareAnswer({ delayMs: 2500, reply: "文字も読めるよ" });
        s.type("読める？");
        await s.expect("terminal", "スタックチャン: 文字も読めるよ", 10_000);
        await s.expect("screen", "sound: finished", 10_000);
        await Bun.sleep(300);
        same("the recordings after a typed question", s.stackchan.recordings.size, recordings);
      });
      await check("gemini-follow-voicevox", async () => {
        const recordings = s.stackchan.recordings.size;
        s.type("/voice ずんだもん");
        await s.expect("terminal", "スタックチャン: ", 10_000);
        await s.expect("screen", "sound: finished", 10_000);
        await Bun.sleep(300);
        same("the recordings after a greeting", s.stackchan.recordings.size, recordings);
        await followsUp();
      });
      await check("gemini-follow-voice-change", async () => {
        await s.hear(question);
        await s.expect("terminal", "スタックチャン: ", 15_000);
        await s.expect("screen", "status: 聞いています", 10_000);
        s.type("/voice Puck");
        await s.expect("terminal", "! 聞いている間は文字を送れません");
        await s.expect("terminal", "← 声が聞こえなかったので", 10_000);
        await s.hear(question);
        await s.expect("terminal", "スタックチャン: ", 15_000);
      });
    },
  },

  "gemini-conversation": {
    mode: "gemini",
    settings: { MAC_LINK_FOLLOW_UP: "off" },
    async run(s, check) {
      await s.connect();
      const question = await s.voiceOf("明日の朝、公園に行こう");
      await check("gemini-answer", async () => {
        s.prepareAnswer({ delayMs: 500, reply: "公園、楽しみだね", emotion: "happy", head: "up" });
        await s.hear(Buffer.concat([quiet(300), question]));
        await s.expect("screen", "status: 聞いています");
        await s.expect("screen", "status: 考えています", 15_000);
        await s.expect("terminal", "スタックチャン: 公園、楽しみだね", 10_000);
        await s.expect("screen", "status: 「Hi, StackChan」かタップ | bubble: 公園、楽しみだね | face: happy | head: 0,30 | sound: playing");
        await s.expect("screen", "sound: finished", 10_000);
        const told = s.spokenQuestions.at(-1)?.soundBytes ?? 0;
        if (told < question.length) throw new Error(`Gemini heard ${told} of ${question.length} bytes`);
      });
      await check("gemini-typed", async () => {
        s.prepareAnswer({ reply: "文字も読めるよ" });
        s.type("読める？");
        await s.expect("screen", "bubble: 文字も読めるよ");
        same("the question", s.spokenQuestions.at(-1)?.text, "読める？");
      });
      await check("gemini-interrupt", async () => {
        s.prepareAnswer({ reply: LONG });
        s.type("長い話をして");
        await s.expect("screen", `bubble: ${LONG}`, 10_000);
        await s.expect("screen", "sound: playing");
        s.prepareAnswer({ reply: "うん、行こうね" });
        await s.hear(Buffer.concat([quiet(300), question]));
        await s.expect("screen", "sound: stopped");
        await s.expect("terminal", "スタックチャン: うん、行こうね", 15_000);
      });
      await check("gemini-silence", async () => {
        const asked = s.spokenQuestions.length;
        await s.hear(quiet(100));
        await s.expect("terminal", "← 声が聞こえなかったので、聞くのをやめました", 10_000);
        await s.expect("screen", "status: 「Hi, StackChan」かタップ");
        same("the questions to Gemini", s.spokenQuestions.length, asked);
      });
      await check("gemini-failure", async () => {
        s.prepareAnswer({ status: 500 });
        await s.hear(question);
        await s.expect("terminal", "! Gemini との接続が切れました", 15_000);
        await s.expect("screen", "status: 「Hi, StackChan」かタップ | bubble: ごめん、うまく考えられなかったよ");
      });
      await check("gemini-stop", async () => {
        s.prepareAnswer({ reply: LONG });
        s.type("長い話をして");
        await s.expect("screen", `bubble: ${LONG}`, 10_000);
        await s.expect("screen", "sound: playing");
        s.type("/stop");
        await s.expect("screen", "sound: stopped");
      });
      await check("gemini-voicevox", async () => {
        s.prepareAnswer({ reply: "やあ。ずんだもんの声だよ" });
        s.type("/voice ずんだもん");
        await s.expect("terminal", "声を VOICEVOX の ずんだもん（ノーマル） にしました");
        await s.expect("terminal", "スタックチャン: やあ。ずんだもんの声だよ", 10_000);
        await s.expect("terminal", "→ VOICEVOX の声 ");
        await s.expect("screen", "sound: finished", 10_000);
        same("what VOICEVOX read", s.readings, ["やあ。", "ずんだもんの声だよ"]);
        if (!s.instructions.includes("なのだ")) throw new Error("Gemini was not told how ずんだもん talks");
      });
      await check("gemini-voice", async () => {
        s.type("/voice Puck");
        await s.expect("terminal", "スタックチャン: ", 10_000);
        same("what VOICEVOX read", s.readings.length, 2);
        if (s.instructions.includes("なのだ")) throw new Error("Puck talks like ずんだもん");
      });
      await check("gemini-voices", async () => {
        s.type("/voices");
        await s.expect("terminal", "  1. Peer（Friend）");
        s.type("/voice Cruz");
        await s.expect("terminal", "声を Gemini の ja-jp-plain にしました");
        await s.expect("terminal", "スタックチャン: ", 10_000);
        s.type("/voice 1");
        await s.expect("terminal", "声を Gemini の Peer にしました");
        await s.expect("terminal", "スタックチャン: ", 10_000);
      });
    },
  },
};

export type Result = { feature: string; checks: { id: string; ok: boolean; error?: string }[] };

export async function runJourney(feature: string, evidence: string): Promise<Result> {
  const journey = journeys[feature]!;
  const result: Result = { feature, checks: [] };
  const check: Check = async (id, run) => {
    try {
      await run();
      // Only its steps count, unless something between them fails.
      if (id !== "journey") result.checks.push({ id, ok: true });
    } catch (error) {
      result.checks.push({ id, ok: false, error: (error as Error).message });
    }
  };
  let session: Session | null = null;
  await check("launch", async () => {
    session = await Session.launch(journey.mode, evidence, journey.settings);
  });
  // The assignment happens in a callback, which TypeScript does not follow.
  const s = session as Session | null;
  if (!s) return result;
  await check("journey", () => journey.run(s, check));
  await check("firmware-accepts", async () => same("what the firmware would reject", s.stackchan.rejected, []));
  await check("exit", async () => same("the exit code after Ctrl+C", await s.close(), 130));
  await Bun.write(join(evidence, "result.json"), `${JSON.stringify(result, null, 2)}\n`);
  return result;
}
