import { afterEach, expect, test } from "bun:test";
import type { GeminiOptions } from "../src/gemini";
import type { SendResult } from "../src/server";
import { createTalk, type TalkOutcome } from "../src/talk";

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** Loud and quiet parts in turn, as in speech. */
const voice = new Uint8Array(
  Int16Array.from({ length: 9600 }, (_, i) => (i % 2400 < 1200 ? 0 : i % 2 ? 4000 : -4000)).buffer,
);
const silence = new Uint8Array(voice.length);
const sound = (bytes = 4) => ({
  serverContent: { modelTurn: { parts: [{ inlineData: { data: Buffer.alloc(bytes, 1).toString("base64") } }] } },
});
const words = (text: string) => ({ serverContent: { outputTranscription: { text } } });
const done = { serverContent: { generationComplete: true, turnComplete: true } };
const call = { toolCall: { functionCalls: [{ id: "c", name: "express", args: { emotion: "happy", head: "left" } }] } };

type Received = Record<string, any>;
type Answer = (message: Received, send: (...messages: object[]) => void, close: (reason: string) => void) => void;

const isQuestion = (message: Received) => !!message.realtimeInput?.activityEnd;

/** A Gemini that accepts every setup, unless `answer` closes the connection. */
function start(answer: Answer, options: Partial<GeminiOptions> = {}, connected = true) {
  const received: Received[] = [];
  const keys: (string | null)[] = [];
  const api = Bun.serve<undefined>({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request, server) {
      keys.push(request.headers.get("x-goog-api-key"));
      return server.upgrade(request) ? undefined : new Response(null, { status: 400 });
    },
    websocket: {
      message(ws, raw) {
        const message = JSON.parse(String(raw));
        received.push(message);
        let isOpen = true;
        answer(
          message,
          // The real one sends binary frames.
          (...messages) => messages.forEach((each) => ws.sendBinary(Buffer.from(JSON.stringify(each)))),
          (reason) => {
            isOpen = false;
            ws.close(1008, reason);
          },
        );
        if (message.setup && isOpen) ws.sendBinary(Buffer.from('{"setupComplete":{}}'));
      },
    },
  });
  cleanups.push(() => api.stop(true));

  const sent: unknown[] = [];
  const record = (...values: unknown[]): SendResult => {
    sent.push(values.length === 1 ? values[0] : values);
    return { ok: true, id: 7 };
  };
  const link = {
    isConnected: () => connected,
    canSpeak: () => true,
    openSpeech: (volume: number) => record("open", volume),
    feedSpeech: (_id: number, pcm: Uint8Array, last = false) => void record(last ? "end" : "sound", pcm.length),
    sendText: record,
    setFace: record,
    look: record,
  };
  const outcomes: TalkOutcome[] = [];
  const waiting: ((outcome: TalkOutcome) => void)[] = [];
  const talk = createTalk(
    link,
    { apiKey: "key", persona: "ロボット", url: `ws://127.0.0.1:${api.port}`, ...options },
    { on: true, volume: 40 },
    (outcome) => {
      outcomes.push(outcome);
      waiting.shift()?.(outcome);
    },
  );
  cleanups.push(talk.stop);
  const outcome = () => new Promise<TalkOutcome>((resolve) => waiting.push(resolve));
  const speak = (pcm = voice) => {
    talk.onEvent({ type: "listening" });
    talk.onSound(pcm);
    talk.onEvent({ type: "recording", pcm });
  };
  return { talk, received, keys, sent, outcomes, outcome, speak };
}

const until = async (check: () => unknown) => {
  while (!check()) await Bun.sleep(1);
};

test("a question by voice gets a spoken reply, a face, a pose and a bubble", async () => {
  const { received, keys, sent, outcome, speak } = start((message, send) => {
    if (!isQuestion(message)) return;
    send({ serverContent: { inputTranscription: { text: "やあ" } } }, call, sound(), words("やあ、"), sound(2), words("ボクだよ"));
    send({ ...done, usageMetadata: { promptTokenCount: 9, responseTokenCount: 4, thoughtsTokenCount: 1 } });
  });
  const answered = outcome();
  speak();
  expect(await answered).toMatchObject({
    type: "answered",
    heard: "やあ",
    reply: "やあ、ボクだよ",
    usage: { input: 9, output: 5 },
    voiced: true,
    speech: 7,
  });
  expect(sent).toEqual([
    "happy",
    { yaw: -30, pitch: 0 },
    ["open", 40],
    ["sound", 4],
    "やあ、",
    ["sound", 2],
    "やあ、ボクだよ",
    ["end", 0],
  ]);
  expect(keys).toEqual(["key"]);
  const [setup, begin, audio] = received;
  expect(setup?.setup.model).toBe("models/gemini-live-1");
  expect(setup?.setup.systemInstruction.parts[0].text).toStartWith("ロボット\n");
  expect(setup?.setup.realtimeInputConfig.automaticActivityDetection.disabled).toBe(true);
  expect(begin).toEqual({ realtimeInput: { activityStart: {} } });
  expect(audio?.realtimeInput.audio).toEqual({
    data: Buffer.from(voice).toString("base64"),
    mimeType: "audio/pcm;rate=24000",
  });
  await until(() => received.at(-1)?.toolResponse);
  expect(received.at(-1)?.toolResponse.functionResponses).toEqual([
    { id: "c", name: "express", response: { result: "ok" }, scheduling: "SILENT" },
  ]);
});

test("a turn that only moved the face is asked to go on", async () => {
  const { received, outcome, speak } = start((message, send) => {
    if (isQuestion(message)) send(call, { serverContent: { turnComplete: true } });
    if (message.toolResponse) send(sound(), words("うん"), done);
  });
  const answered = outcome();
  speak();
  expect(await answered).toMatchObject({ type: "answered", reply: "うん" });
  expect(received.at(-1)?.toolResponse.functionResponses[0].scheduling).toBe("WHEN_IDLE");
});

test("silence is never sent, and StackChan does not stay busy", async () => {
  const { talk, received, sent, outcomes, speak } = start(() => {});
  speak(silence);
  expect(outcomes).toEqual([{ type: "unheard" }]);
  expect(sent).toHaveLength(1);
  talk.onEvent({ type: "listening" });
  talk.onSound(silence);
  talk.tell("文字");
  expect(outcomes.at(-1)).toEqual({ type: "listening" });
  talk.onEvent({ type: "recording-cancelled", reason: "no-voice" });
  await until(() => received.length);
  expect(received.every((message) => message.setup)).toBe(true);
});

test("an interrupted reply does not leak into the next one", async () => {
  let questions = 0;
  const { received, sent, outcomes, outcome, speak } = start((message, send) => {
    if (message.setup) send({ sessionResumptionUpdate: { newHandle: "h1", resumable: true } });
    if (!isQuestion(message)) return;
    if (++questions === 1) send(sound(), words("古い"));
    else send(sound(), words("新しい"), done);
  });
  speak();
  await until(() => sent.includes("古い"));
  const answered = outcome();
  speak();
  expect(await answered).toMatchObject({ type: "answered", reply: "新しい" });
  expect(outcomes).toHaveLength(1);
  const setups = received.flatMap((message) => message.setup ?? []);
  expect(setups.map((setup) => setup.sessionResumption)).toEqual([{}, { handle: "h1" }]);
});

test("an expired conversation starts anew without losing the question", async () => {
  const { talk, received, outcome } = start((message, send, close) => {
    if (message.setup?.sessionResumption.handle) return close("expired");
    if (message.setup) send({ sessionResumptionUpdate: { newHandle: "h1", resumable: true } });
    if (isQuestion(message)) send(sound(), words("はい"), done, { goAway: {} });
  });
  for (const text of ["一", "二"]) {
    const answered = outcome();
    talk.tell(text);
    expect(await answered).toMatchObject({ type: "answered", reply: "はい" });
    await Bun.sleep(20);
  }
  expect(received.filter((message) => message.setup)).toHaveLength(3);
  expect(received.flatMap((message) => message.realtimeInput?.text ?? [])).toEqual(["一", "二"]);
});

test("failures are told with their reason", async () => {
  const refused = start((_message, _send, close) => close("API key not valid"));
  let failed = refused.outcome();
  refused.talk.tell("a");
  expect(await failed).toMatchObject({ type: "failed", message: expect.stringContaining("API key not valid") });
  expect(refused.sent).toHaveLength(1);

  const silent = start(() => {}, { replyTimeoutMs: 20 });
  failed = silent.outcome();
  silent.talk.tell("a");
  expect((await failed).type).toBe("failed");

  const wordless = start((message, send) => void (isQuestion(message) && send(done)));
  failed = wordless.outcome();
  wordless.talk.tell("a");
  expect((await failed).type).toBe("silent");

  const away = start(() => {}, {}, false);
  away.talk.tell("a");
  expect(away.outcomes).toEqual([{ type: "not-connected" }]);
  expect(away.received).toEqual([]);
});

test("another voice reads the reply sentence by sentence", async () => {
  const { talk, received, sent, outcome } = start((message, send) => {
    if (isQuestion(message)) send(sound(), words("やあ。元"), words("気？ボクは"), words("元気"), done);
  });
  const read: string[] = [];
  const synthesize = async (text: string) => (read.push(text), new Uint8Array(text.length * 2));
  talk.changeVoice({ reader: { synthesize } });
  let answered = outcome();
  talk.tell("a");
  expect(await answered).toMatchObject({ reply: "やあ。元気？ボクは元気", voiced: true, voiceError: undefined });
  expect(read).toEqual(["やあ。", "元気？", "ボクは元気"]);
  expect(sent.slice(-5)).toEqual(expect.arrayContaining([["sound", 6], ["sound", 10], ["end", 0]]));

  talk.changeVoice({ reader: { synthesize: () => Promise.reject(new Error("off")) } });
  answered = outcome();
  talk.tell("b");
  expect(await answered).toMatchObject({ type: "answered", voiced: false, voiceError: "off" });

  talk.changeVoice({ reader: null, voice: "Puck", style: "ささやき声", tone: "なのだ" });
  answered = outcome();
  talk.tell("c");
  expect(await answered).toMatchObject({ voiced: true });
  const { setup } = received.findLast((message) => message.setup)!;
  expect(setup.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName).toBe("Puck");
  expect(setup.systemInstruction.parts[0].text).toEndWith("- 声の出し方: ささやき声\n- 口調: なのだ");
});

test("a tap stops the reading", async () => {
  const { talk, sent, outcomes } = start((message, send) => {
    if (isQuestion(message)) send(sound(), words("一。"), words("二。"), done);
  });
  let isAborted = false;
  const read: string[] = [];
  talk.changeVoice({
    reader: {
      synthesize: (text, signal) => {
        read.push(text);
        return new Promise((_, reject) => signal.addEventListener("abort", () => reject(new Error(String((isAborted = true))))));
      },
    },
  });
  talk.tell("a");
  await until(() => read.length && sent.includes("一。二。"));
  talk.onEvent({ type: "listening" });
  await Bun.sleep(5);
  expect({ isAborted, read, outcomes }).toEqual({ isAborted: true, read: ["一。"], outcomes: [] });
});

test("a failure stops the reading", async () => {
  const { talk, sent, outcome } = start((message, send, close) => {
    if (!isQuestion(message)) return;
    send(words("一。"));
    setTimeout(() => close("gone"), 5);
  });
  const { promise: pcm, resolve } = Promise.withResolvers<Uint8Array>();
  talk.changeVoice({ reader: { synthesize: () => pcm } });
  const failed = outcome();
  talk.tell("a");
  expect((await failed).type).toBe("failed");
  resolve(new Uint8Array(2));
  await Bun.sleep(1);
  expect(sent).not.toContainEqual(["open", 40]);
});

test("another voice starts at the first comma, before its sound is complete", async () => {
  const { talk, sent, outcome } = start((message, send) => {
    if (isQuestion(message)) send(sound(), words("うん、いい"), words("ね、行こう。"), done);
  });
  const read: string[] = [];
  const { promise: rest, resolve } = Promise.withResolvers<void>();
  talk.changeVoice({
    reader: {
      synthesize: () => Promise.reject(new Error("not used")),
      async *stream(text) {
        read.push(text);
        yield new Uint8Array(2);
        await rest;
        yield new Uint8Array(4);
      },
    },
  });
  const answered = outcome();
  talk.tell("a");
  await until(() => sent.some((each) => Array.isArray(each) && each[0] === "sound"));
  expect(read).toEqual(["うん、"]);
  resolve();
  expect(await answered).toMatchObject({ voiced: true, steps: { soundMs: expect.any(Number), wordsMs: expect.any(Number) } });
  expect(read).toEqual(["うん、", "いいね、行こう。"]);
});

test("a new voice does not continue the conversation of the old one", async () => {
  const { talk, received, outcome } = start((message, send) => {
    if (message.setup) send({ sessionResumptionUpdate: { newHandle: "h1", resumable: true } });
    if (isQuestion(message)) send(sound(), words("はい"), done);
  });
  for (const voice of [undefined, "Puck"]) {
    if (voice) talk.changeVoice({ reader: null, voice });
    const answered = outcome();
    talk.tell("a");
    await answered;
  }
  expect(received.flatMap((message) => message.setup?.sessionResumption ?? [])).toEqual([{}, {}]);
});
