// The Gemini Live API (BidiGenerateContent), where the model itself hears and speaks.
// https://ai.google.dev/gemini-api/docs/live-guide
import { HEAD_MOVES, type HeadMove, type Usage } from "./brain";
import { EMOTIONS, type Emotion, SPEECH_SAMPLE_RATE } from "./protocol";

export const DEFAULT_GEMINI_MODEL = "gemini-live-1";
export const DEFAULT_STYLE = "小さなロボットらしい、少し高めで弾んだ声。抑揚を大きくつけ、わくわくした気持ちを声に出す";
const DEFAULT_URL = "wss://generativelanguage.googleapis.com";
const PATH = "/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent";

/** Each turn is billed for everything that the model remembers, so it forgets the oldest part. */
const MEMORY = { triggerTokens: "8000", slidingWindow: { targetTokens: "4000" } };

const RULES = `声で会話しています。相手の声はそのまま届き、あなたの声は小さなスピーカーから流れます。
- 日本語の短い話し言葉で、ふだんは1〜2文で返す。
- 返事をするときは express を1回呼んで、気持ちに合う表情と首の動きを選ぶ。呼んだことは口に出さず、必ず声でも返事をする。
- head はふだん none。考えるときは up、照れたり迷ったりしたら left か right、相手に向き直るときは center。左右は自分から見た向き。
- 聞き取れなかったときは、短く聞き返す。`;

const EXPRESS = {
  name: "express",
  description: "表情と首の向きを変える",
  // The voice does not wait for the face.
  behavior: "NON_BLOCKING",
  parameters: {
    type: "OBJECT",
    properties: {
      emotion: { type: "STRING", enum: EMOTIONS },
      head: { type: "STRING", enum: HEAD_MOVES },
    },
    required: ["emotion", "head"],
  },
};

export type GeminiHandlers = {
  /** 16-bit mono PCM at SPEECH_SAMPLE_RATE. It arrives faster than it plays. */
  onSound(pcm: Uint8Array): void;
  /** Words of the reply, piece by piece. */
  onWords(text: string): void;
  onExpress(emotion: Emotion | undefined, head: HeadMove | undefined): void;
  /** The reply is complete. `spoke` is false when the model chose to say nothing. */
  onDone(result: { spoke: boolean; heard: string; usage?: Usage }): void;
  onFail(message: string): void;
};

export type GeminiOptions = {
  apiKey: string;
  persona: string;
  model?: string;
  /** The name of a prebuilt voice. */
  voice?: string;
  /** How the voice should sound, in words. */
  style?: string;
  /** How it talks, such as the endings of its sentences. */
  tone?: string;
  url?: string;
  replyTimeoutMs?: number;
};

type Call = { id?: string; name?: string; args?: { emotion?: unknown; head?: unknown } };
type ServerMessage = {
  setupComplete?: object;
  serverContent?: {
    modelTurn?: { parts?: { inlineData?: { data?: string } }[] };
    inputTranscription?: { text?: string };
    outputTranscription?: { text?: string };
    generationComplete?: boolean;
    turnComplete?: boolean;
  };
  toolCall?: { functionCalls?: Call[] };
  usageMetadata?: { promptTokenCount?: number; responseTokenCount?: number; thoughtsTokenCount?: number };
  sessionResumptionUpdate?: { newHandle?: string; resumable?: boolean };
  goAway?: object;
};

/** One exchange, from the first sound of the user to the last of the model. */
type Turn = {
  asked: boolean;
  spoke: boolean;
  generated: boolean;
  heard: string;
  calls: Call[];
  usage?: Usage;
  timer?: Timer;
};

export function createGemini(given: GeminiOptions, handlers: GeminiHandlers) {
  const options = { ...given };
  const model = options.model ?? DEFAULT_GEMINI_MODEL;
  let socket: WebSocket | null = null;
  let isReady = false;
  /** Waits for the setup to be accepted. */
  let outbox: string[] = [];
  /** Lets a new connection continue the conversation. */
  let handle: string | undefined;
  let isLeaving = false;
  let turn: Turn | null = null;

  const setup = () => ({
    setup: {
      model: `models/${model}`,
      generationConfig: {
        responseModalities: ["AUDIO"],
        ...(options.voice && {
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: options.voice } } },
        }),
      },
      systemInstruction: { parts: [{ text: `${options.persona.trim()}\n\n${RULES}\n- 声の出し方: ${options.style ?? DEFAULT_STYLE}${options.tone ? `\n- 口調: ${options.tone}` : ""}` }] },
      tools: [{ functionDeclarations: [EXPRESS] }],
      // StackChan decides when the user has finished.
      realtimeInputConfig: { automaticActivityDetection: { disabled: true } },
      inputAudioTranscription: {},
      outputAudioTranscription: {},
      contextWindowCompression: MEMORY,
      sessionResumption: handle ? { handle } : {},
    },
  });

  function connect() {
    isReady = false;
    isLeaving = false;
    const ws = new WebSocket(`${options.url ?? DEFAULT_URL}${PATH}`, {
      headers: { "x-goog-api-key": options.apiKey },
    });
    ws.binaryType = "arraybuffer";
    socket = ws;
    ws.onopen = () => ws.send(JSON.stringify(setup()));
    ws.onmessage = ({ data }) => {
      if (ws === socket) receive(JSON.parse(typeof data === "string" ? data : new TextDecoder().decode(data)));
    };
    // The close event follows and says more.
    ws.onerror = () => {};
    ws.onclose = ({ code, reason }) => {
      if (ws !== socket) return;
      socket = null;
      // An expired handle is refused. What was said is still in the outbox.
      if (!isReady && handle && turn) {
        handle = undefined;
        connect();
      } else if (turn && !turn.generated) fail(`Gemini との接続が切れました（${code}${reason && `: ${reason}`}）`);
      else finish();
    };
  }

  function disconnect() {
    const ws = socket;
    socket = null;
    outbox = [];
    ws?.close();
  }

  function send(message: object) {
    if (!socket) connect();
    const raw = JSON.stringify(message);
    if (isReady) socket?.send(raw);
    else outbox.push(raw);
  }

  function fail(message: string) {
    clearTimeout(turn?.timer);
    turn = null;
    disconnect();
    handlers.onFail(message);
  }

  function finish() {
    if (!turn) return;
    const { spoke, heard, usage } = turn;
    clearTimeout(turn.timer);
    turn = null;
    handlers.onDone({ spoke, heard: heard.trim(), usage });
    if (isLeaving) disconnect();
  }

  function answerCalls(scheduling: "SILENT" | "WHEN_IDLE") {
    const calls = turn?.calls.splice(0) ?? [];
    if (!calls.length) return;
    send({
      toolResponse: {
        functionResponses: calls.map(({ id, name }) => ({ id, name, response: { result: "ok" }, scheduling })),
      },
    });
  }

  function receive(message: ServerMessage) {
    if (message.setupComplete) {
      isReady = true;
      for (const raw of outbox.splice(0)) socket?.send(raw);
    }
    const update = message.sessionResumptionUpdate;
    if (update?.resumable && update.newHandle) handle = update.newHandle;
    if (message.goAway) {
      isLeaving = true;
      if (!turn) return disconnect();
    }
    const content = message.serverContent;
    if (turn && content?.inputTranscription?.text) turn.heard += content.inputTranscription.text;
    // Before the question is complete, only the rest of an earlier reply arrives.
    if (!turn?.asked) return;

    const used = message.usageMetadata;
    if (used)
      turn.usage = {
        input: used.promptTokenCount ?? 0,
        output: (used.responseTokenCount ?? 0) + (used.thoughtsTokenCount ?? 0),
      };
    for (const call of message.toolCall?.functionCalls ?? []) {
      turn.calls.push(call);
      if (call.name === EXPRESS.name)
        handlers.onExpress(
          EMOTIONS.find((known) => known === call.args?.emotion),
          HEAD_MOVES.find((known) => known === call.args?.head),
        );
    }
    for (const part of content?.modelTurn?.parts ?? []) {
      if (!part.inlineData?.data) continue;
      clearTimeout(turn.timer);
      turn.spoke = true;
      handlers.onSound(Buffer.from(part.inlineData.data, "base64"));
    }
    if (content?.outputTranscription?.text) handlers.onWords(content.outputTranscription.text);
    if (turn.spoke) answerCalls("SILENT");
    if (content?.generationComplete && turn.spoke) turn.generated = true;
    if (!content?.turnComplete) return;
    // It moved its face first. The result of the call makes it go on and speak.
    if (!turn.spoke && turn.calls.length) answerCalls("WHEN_IDLE");
    else finish();
  }

  /** Forgets a reply that is not complete. Only a new connection surely has nothing left of it. */
  function cancel() {
    if (turn?.generated) return finish();
    if (turn) disconnect();
    clearTimeout(turn?.timer);
    turn = null;
  }

  function begin() {
    cancel();
    turn = { asked: false, spoke: false, generated: false, heard: "", calls: [] };
    send({ realtimeInput: { activityStart: {} } });
  }

  function end() {
    if (!turn || turn.asked) return;
    send({ realtimeInput: { activityEnd: {} } });
    turn.asked = true;
    turn.timer = setTimeout(
      () => fail("Gemini から返事が来ませんでした"),
      options.replyTimeoutMs ?? 20_000,
    );
  }

  return {
    model,
    /** Opens the connection early, so that the first question does not wait for it. */
    prepare() {
      if (!socket) connect();
    },
    /** The user starts to speak. */
    begin,
    hear(pcm: Uint8Array) {
      if (!turn || turn.asked) return;
      const audio = { data: Buffer.from(pcm).toString("base64"), mimeType: `audio/pcm;rate=${SPEECH_SAMPLE_RATE}` };
      send({ realtimeInput: { audio } });
    },
    /** The user has finished, and the model answers. */
    end,
    tell(text: string) {
      begin();
      send({ realtimeInput: { text } });
      end();
    },
    cancel,
    /** Takes effect at once. The conversation starts anew, because a continued one may keep its old voice. */
    change(voice: Pick<GeminiOptions, "voice" | "style" | "tone">) {
      cancel();
      disconnect();
      handle = undefined;
      Object.assign(options, voice);
    },
    stop() {
      clearTimeout(turn?.timer);
      turn = null;
      disconnect();
    },
  };
}

export type Gemini = ReturnType<typeof createGemini>;
