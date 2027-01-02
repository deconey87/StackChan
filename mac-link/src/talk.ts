import { poseOf, type Usage } from "./brain";
import { fitReply } from "./conversation";
import { hasVoice } from "./ears";
import { createGemini, type GeminiOptions } from "./gemini";
import type { LinkEvent, LinkServer } from "./server";
import type { Voice } from "./voice";

/** How often it checks whether the user has started to speak. */
const CHECK_BYTES = 9600;

export type TalkOutcome =
  | {
      type: "answered";
      /** What the model understood, as it wrote it down. Empty for typed text. */
      heard: string;
      reply: string;
      usage?: Usage;
      /** From the end of the question to the first sound. */
      waitedMs: number;
      /** With another voice: when Gemini's own voice, and the first words to read, were there. */
      steps?: { soundMs: number; wordsMs: number };
      voiced: boolean;
      /** The id of the sound, unless there was none. */
      speech?: number;
      /** Why the other voice could not read it. */
      voiceError?: string;
    }
  | { type: "silent"; heard: string }
  | { type: "unheard" }
  | { type: "failed"; message: string }
  /** The text was dropped, because StackChan waits for a voice. */
  | { type: "listening" }
  | { type: "not-connected" };

type Link = Pick<
  LinkServer,
  "isConnected" | "canSpeak" | "openSpeech" | "feedSpeech" | "sendText" | "setFace" | "look"
>;

/** A conversation in which Gemini hears StackChan's microphone and speaks with its own voice. */
export function createTalk(
  link: Link,
  options: GeminiOptions,
  settings: { on: boolean; volume: number },
  onOutcome: (outcome: TalkOutcome) => void,
) {
  let reply = "";
  let isShown = false;
  let speech: number | null = null;
  let voiced = false;
  let askedAt = 0;
  let waitedMs = 0;
  /** Sound in which nobody has spoken yet. It costs nothing until it is sent. */
  let quiet: Uint8Array[] | null = null;
  let unchecked = 0;

  /** Reads the words of Gemini in place of its own voice. */
  let reader: Voice | null = null;
  let readChars = 0;
  let steps = { soundMs: 0, wordsMs: 0 };
  let reading: Promise<unknown> = Promise.resolve();
  let readingStop = new AbortController();
  let voiceError: string | undefined;

  /** Never 0, which means "not yet". */
  const sinceAsked = () => Math.max(1, Date.now() - askedAt);

  function reset() {
    readingStop.abort();
    readingStop = new AbortController();
    reading = Promise.resolve();
    readChars = 0;
    steps = { soundMs: 0, wordsMs: 0 };
    voiceError = undefined;
    reply = "";
    isShown = false;
    speech = null;
    voiced = false;
    waitedMs = 0;
  }

  /** StackChan looks busy until it gets a text, so every question ends with one. */
  function apologize(outcome: TalkOutcome, text: string) {
    readingStop.abort();
    endSpeech();
    link.sendText(text);
    onOutcome(outcome);
  }

  function endSpeech() {
    if (speech !== null) link.feedSpeech(speech, new Uint8Array(), true);
    speech = null;
  }

  function play(pcm: Uint8Array) {
    if (!waitedMs) {
      waitedMs = sinceAsked();
      if (settings.on && link.canSpeak()) {
        const opened = link.openSpeech(settings.volume);
        if (opened.ok) speech = opened.id;
        voiced = opened.ok;
      }
    }
    if (speech !== null) link.feedSpeech(speech, pcm);
  }

  /** Reads each sentence as soon as it is complete. The first part may end at a comma, to start early. */
  function readOn(voice: Voice, isComplete = false) {
    const rest = reply.slice(readChars);
    const length = isComplete ? rest.length : (rest.match(steps.wordsMs ? /^.*[。！？!?]/s : /^.*?[、。！？!?]+/s)?.[0].length ?? 0);
    const sentences = rest.slice(0, length);
    readChars += length;
    if (!/[\p{L}\p{N}]/u.test(sentences) || !settings.on) return;
    steps.wordsMs ||= sinceAsked();
    const { signal } = readingStop;
    reading = reading.then(async () => {
      if (signal.aborted || voiceError) return;
      try {
        const sound = voice.stream?.(sentences, signal) ?? [await voice.synthesize(sentences, signal)];
        for await (const pcm of sound) {
          if (signal.aborted) return;
          play(pcm);
        }
      } catch (error) {
        voiceError = error instanceof Error ? error.message : String(error);
      }
    });
  }

  const gemini = createGemini(options, {
    onSound(pcm) {
      if (!reader) return play(pcm);
      steps.soundMs ||= sinceAsked();
    },
    onWords(text) {
      reply += text;
      // The first words end the busy look, and the whole reply follows at once.
      if (!isShown && reply.trim()) isShown = link.sendText(fitReply(reply)).ok;
      if (reader) readOn(reader);
    },
    onExpress(emotion, head) {
      if (emotion) link.setFace(emotion);
      const pose = head && poseOf(head);
      if (pose) link.look(pose);
    },
    onDone({ spoke, heard, usage }) {
      if (!spoke) return apologize({ type: "silent", heard }, "ごめん、もう一度言ってくれる？");
      const text = fitReply(reply) || "…";
      link.sendText(text);
      const report = () => {
        const spoken = speech ?? undefined;
        endSpeech();
        onOutcome({ type: "answered", heard, reply: text, usage, waitedMs, steps: reader ? steps : undefined, voiced, speech: spoken, voiceError });
      };
      if (!reader) return report();
      readOn(reader, true);
      const { signal } = readingStop;
      reading.then(() => {
        if (!signal.aborted) report();
      });
    },
    onFail: (message) => apologize({ type: "failed", message }, "ごめん、うまく考えられなかったよ"),
  });

  function start(frames: Uint8Array[]) {
    quiet = null;
    gemini.begin();
    for (const frame of frames) gemini.hear(frame);
  }

  return {
    /** For the microphone of StackChan, frame by frame. */
    onSound(pcm: Uint8Array) {
      if (!quiet) return gemini.hear(pcm);
      quiet.push(pcm);
      unchecked += pcm.length;
      if (unchecked < CHECK_BYTES) return;
      unchecked = 0;
      if (hasVoice(Buffer.concat(quiet))) start(quiet);
    },
    onEvent(event: LinkEvent) {
      if (event.type === "listening") {
        readingStop.abort();
        gemini.cancel();
        reset();
        quiet = [];
        unchecked = 0;
        gemini.prepare();
      } else if (event.type === "recording") {
        if (quiet && hasVoice(event.pcm)) start(quiet);
        if (quiet) {
          quiet = null;
          return apologize({ type: "unheard" }, "ごめん、もう一度言ってくれる？");
        }
        askedAt = Date.now();
        gemini.end();
      } else if (event.type === "recording-cancelled" || event.type === "disconnected") {
        quiet = null;
        gemini.cancel();
      }
    },
    tell(text: string) {
      if (!link.isConnected()) return onOutcome({ type: "not-connected" });
      if (quiet) return onOutcome({ type: "listening" });
      readingStop.abort();
      gemini.cancel();
      reset();
      askedAt = Date.now();
      gemini.tell(text);
    },
    /** Drops the reply. The sound that StackChan already has is not stopped. */
    cancel() {
      quiet = null;
      readingStop.abort();
      endSpeech();
      gemini.cancel();
    },
    /** With a reader, it speaks in place of Gemini. */
    changeVoice(next: { reader: Voice | null; voice?: string; style?: string; tone?: string }) {
      const { reader: nextReader, ...voice } = next;
      const waiting = quiet;
      this.cancel();
      // The microphone is still on.
      quiet = waiting;
      reader = nextReader;
      gemini.change(voice);
    },
    stop: gemini.stop,
  };
}
