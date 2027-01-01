import { createHash, timingSafeEqual } from "node:crypto";
import type { ServerWebSocket } from "bun";
import {
  type CancelReason,
  DEVICE_PATH,
  EMOTIONS,
  type Emotion,
  HEAD_LIMITS,
  type HeadPose,
  MAX_RECORDING_BYTES,
  MAX_RECORDING_MS,
  MAX_TEXT_CHARS,
  MIN_PROTOCOL_VERSION,
  MAX_VOLUME,
  PROTOCOL_VERSION,
  parseFromDevice,
  SPEECH_FRAME_BYTES,
  SPEECH_WINDOW_BYTES,
  type SpeechState,
  type ToDevice,
} from "./protocol";

export type LinkEvent =
  | { type: "connected" }
  | { type: "disconnected" }
  | { type: "ack"; id: number }
  | { type: "tap"; count: number }
  | { type: "speech"; id: number; state: Exclude<SpeechState, "playing"> }
  | { type: "listening" }
  /** 16-bit mono PCM at SPEECH_SAMPLE_RATE. The device waits for a text. */
  | { type: "recording"; pcm: Uint8Array }
  | { type: "recording-cancelled"; reason: CancelReason }
  | { type: "ignored"; reason: string };

export type SendResult =
  | { ok: true; id: number }
  | { ok: false; reason: SendError };

export type SendError =
  | "not-connected"
  | "empty"
  | "too-long"
  | "invalid"
  | "listening"
  | "old-firmware";

export type LinkServerOptions = {
  token: string;
  port: number;
  hostname?: string;
  /** Asks the device to record after a tap. */
  listen?: boolean;
  onEvent?: (event: LinkEvent) => void;
};

/** The version agreed in hello, 0 before it. */
type Session = { version: number };
type Command =
  | { type: "text"; text: string }
  | { type: "face"; emotion: Emotion }
  | ({ type: "head" } & HeadPose)
  | { type: "stop" };
type Speech = { id: number; pcm: Uint8Array; sent: number };
type Recording = { id: number; frames: Uint8Array[]; bytes: number; timer: Timer };
type Socket = ServerWebSocket<Session>;

const digest = (value: string) => createHash("sha256").update(value).digest();

export function startLinkServer(options: LinkServerOptions) {
  if (!options.token) throw new Error("token is required");
  const expected = digest(`Bearer ${options.token}`);
  const emit = (event: LinkEvent) => options.onEvent?.(event);
  let device: Socket | null = null;
  let nextId = 1;
  let speech: Speech | null = null;
  let recording: Recording | null = null;

  const send = (ws: Socket, message: ToDevice) =>
    ws.send(JSON.stringify(message));

  function command(message: Command): SendResult {
    if (!device) return { ok: false, reason: "not-connected" };
    if (message.type !== "text" && device.data.version < 2)
      return { ok: false, reason: "old-firmware" };
    const id = nextId++;
    send(device, { ...message, id });
    return { ok: true, id };
  }

  /** Sends as much sound as the device has room for. */
  function pump(ws: Socket, { id, pcm, sent }: Speech, played: number) {
    if (sent === pcm.length) return;
    const limit = Math.min(pcm.length, played + SPEECH_WINDOW_BYTES);
    while (sent < limit) {
      const end = Math.min(sent + SPEECH_FRAME_BYTES, limit);
      ws.sendBinary(pcm.subarray(sent, end));
      sent = end;
    }
    speech = { id, pcm, sent };
    if (sent === pcm.length) send(ws, { type: "audio_end", id });
  }

  function endRecording(): Recording | null {
    const ended = recording;
    if (ended) clearTimeout(ended.timer);
    recording = null;
    return ended;
  }

  function failRecording() {
    if (endRecording()) emit({ type: "recording-cancelled", reason: "failed" });
  }

  function receiveSound(frame: Uint8Array) {
    // What is still under way after a failure
    if (!recording) return;
    recording.bytes += frame.length;
    if (recording.bytes > MAX_RECORDING_BYTES) failRecording();
    else recording.frames.push(Uint8Array.from(frame));
  }

  const server = Bun.serve<Session>({
    hostname: options.hostname ?? "0.0.0.0",
    port: options.port,
    fetch(request, server) {
      if (new URL(request.url).pathname !== DEVICE_PATH)
        return new Response("Not found", { status: 404 });
      const given = digest(request.headers.get("authorization") ?? "");
      if (!timingSafeEqual(given, expected))
        return new Response("Unauthorized", { status: 401 });
      if (server.upgrade(request, { data: { version: 0 } })) return;
      return new Response("WebSocket required", { status: 426 });
    },
    websocket: {
      maxPayloadLength: 4096,
      // The device pings every 5 seconds, so a silent link is a dead one.
      idleTimeout: 20,
      message(ws, raw) {
        if (typeof raw !== "string") {
          if (ws === device) receiveSound(raw);
          return;
        }
        const message = parseFromDevice(raw);
        if (!message) {
          emit({ type: "ignored", reason: "unknown message" });
          return;
        }
        if (message.type === "hello") {
          if (message.v < MIN_PROTOCOL_VERSION || message.v > PROTOCOL_VERSION) {
            emit({ type: "ignored", reason: `protocol version ${message.v}` });
            ws.close(1002, "unsupported version");
            return;
          }
          if (ws.data.version) return;
          ws.data.version = message.v;
          // A rebooted device can return before its old link times out.
          const previous = device;
          device = ws;
          speech = null;
          endRecording();
          previous?.close(1000, "replaced");
          const listen = options.listen && message.v >= 4;
          send(ws, { type: "hello", v: message.v, ...(listen && { listen }) });
          emit({ type: "connected" });
          return;
        }
        if (ws !== device) return;
        if (message.type === "ping") send(ws, { type: "pong" });
        else if (message.type === "audio") {
          // Reports about a speech that was replaced are out of date.
          if (message.id !== speech?.id) return;
          if (message.state === "playing") {
            pump(ws, speech, Math.min(message.played, speech.sent));
            return;
          }
          speech = null;
          emit({ type: "speech", id: message.id, state: message.state });
        } else if (message.type === "mic_start") {
          endRecording();
          const timer = setTimeout(failRecording, MAX_RECORDING_MS);
          recording = { id: message.id, frames: [], bytes: 0, timer };
          emit({ type: "listening" });
        } else if (message.type === "mic_end" || message.type === "mic_cancel") {
          if (message.id !== recording?.id) return;
          const ended = endRecording();
          if (message.type === "mic_cancel")
            emit({ type: "recording-cancelled", reason: message.reason });
          else if (ended) emit({ type: "recording", pcm: Buffer.concat(ended.frames) });
        }
        else emit(message);
      },
      close(ws) {
        if (ws !== device) return;
        device = null;
        speech = null;
        endRecording();
        emit({ type: "disconnected" });
      },
    },
  });

  return {
    port: server.port,
    isConnected: () => device !== null,
    canListen: () => device !== null && device.data.version >= 4,
    /** The speaker stays off while the microphone is on. */
    canSpeak: () => device !== null && device.data.version >= 3 && !recording,
    /** Plays 16-bit mono PCM and replaces a speech in progress. */
    sendSpeech(pcm: Uint8Array, volume: number): SendResult {
      if (!device) return { ok: false, reason: "not-connected" };
      if (device.data.version < 3) return { ok: false, reason: "old-firmware" };
      if (recording) return { ok: false, reason: "listening" };
      const valid = Number.isInteger(volume) && volume >= 0 && volume <= MAX_VOLUME;
      if (!valid || !pcm.length || pcm.length % 2) return { ok: false, reason: "invalid" };
      const id = nextId++;
      send(device, { type: "audio_start", id, volume });
      pump(device, { id, pcm, sent: 0 }, 0);
      return { ok: true, id };
    },
    sendText(text: string): SendResult {
      // The speech bubble has one line.
      const trimmed = text.replace(/\s+/g, " ").trim();
      if (!trimmed) return { ok: false, reason: "empty" };
      if ([...trimmed].length > MAX_TEXT_CHARS)
        return { ok: false, reason: "too-long" };
      return command({ type: "text", text: trimmed });
    },
    setFace(emotion: Emotion): SendResult {
      if (!EMOTIONS.includes(emotion)) return { ok: false, reason: "invalid" };
      return command({ type: "face", emotion });
    },
    look({ yaw, pitch }: HeadPose): SendResult {
      const { maxYaw, minPitch, maxPitch } = HEAD_LIMITS;
      const valid =
        Number.isInteger(yaw) &&
        Number.isInteger(pitch) &&
        Math.abs(yaw) <= maxYaw &&
        pitch >= minPitch &&
        pitch <= maxPitch;
      if (!valid) return { ok: false, reason: "invalid" };
      return command({ type: "head", yaw, pitch });
    },
    /** Stops the head and the speech. */
    halt: (): SendResult => command({ type: "stop" }),
    stop: () => {
      endRecording();
      return server.stop(true);
    },
  };
}

export type LinkServer = ReturnType<typeof startLinkServer>;
