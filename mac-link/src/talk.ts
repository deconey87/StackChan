import { poseOf, type Usage } from "./brain";
import { fitReply } from "./conversation";
import { hasVoice } from "./ears";
import { createGemini, type GeminiOptions } from "./gemini";
import type { LinkEvent, LinkServer } from "./server";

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
      voiced: boolean;
    }
  | { type: "silent"; heard: string }
  | { type: "unheard" }
  | { type: "failed"; message: string }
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

  function reset() {
    reply = "";
    isShown = false;
    speech = null;
    voiced = false;
    waitedMs = 0;
  }

  /** StackChan looks busy until it gets a text, so every question ends with one. */
  function apologize(outcome: TalkOutcome, text: string) {
    endSpeech();
    link.sendText(text);
    onOutcome(outcome);
  }

  function endSpeech() {
    if (speech !== null) link.feedSpeech(speech, new Uint8Array(), true);
    speech = null;
  }

  const gemini = createGemini(options, {
    onSound(pcm) {
      if (!waitedMs) {
        waitedMs = Date.now() - askedAt;
        if (settings.on && link.canSpeak()) {
          const opened = link.openSpeech(settings.volume);
          if (opened.ok) speech = opened.id;
          voiced = opened.ok;
        }
      }
      if (speech !== null) link.feedSpeech(speech, pcm);
    },
    onWords(text) {
      reply += text;
      // The first words end the busy look, and the whole reply follows at once.
      if (!isShown && reply.trim()) isShown = link.sendText(fitReply(reply)).ok;
    },
    onExpress(emotion, head) {
      if (emotion) link.setFace(emotion);
      const pose = head && poseOf(head);
      if (pose) link.look(pose);
    },
    onDone({ spoke, heard, usage }) {
      if (!spoke) return apologize({ type: "silent", heard }, "ごめん、もう一度言ってくれる？");
      endSpeech();
      const text = fitReply(reply) || "…";
      link.sendText(text);
      onOutcome({ type: "answered", heard, reply: text, usage, waitedMs, voiced });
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
      if (quiet) return;
      gemini.cancel();
      reset();
      askedAt = Date.now();
      gemini.tell(text);
    },
    /** Drops the reply. The sound that StackChan already has is not stopped. */
    cancel() {
      quiet = null;
      endSpeech();
      gemini.cancel();
    },
    stop: gemini.stop,
  };
}
