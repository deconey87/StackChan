// Messages between the Mac and the Mac.Link app. The firmware side is
// firmware/main/apps/app_mac_link/mac_link_protocol.cpp.

/**
 * Version 2 added face, head and stop, version 3 speech, version 4 the
 * microphone and version 5 listening without a tap. Older firmware still gets
 * what it knows.
 */
export const PROTOCOL_VERSION = 5;
export const MIN_PROTOCOL_VERSION = 1;
export const DEFAULT_PORT = 8765;
export const DEVICE_PATH = "/device";
/** Longer texts do not fit on the 320x240 screen. */
export const MAX_TEXT_CHARS = 100;

export const EMOTIONS = ["neutral", "happy", "angry", "sad", "doubt", "sleepy"] as const;
export type Emotion = (typeof EMOTIONS)[number];

/** Whole degrees. Negative yaw is StackChan's own left, positive pitch is up. */
export type HeadPose = { yaw: number; pitch: number };
/** The firmware applies the same limits on its own. */
export const HEAD_LIMITS = { maxYaw: 45, minPitch: 0, maxPitch: 45 };

/** Speech is 16-bit mono PCM in binary messages. */
export const SPEECH_SAMPLE_RATE = 24000;
/** The device has room for this much sound that is not played yet. */
export const SPEECH_WINDOW_BYTES = 96000;
/** 40 ms of sound. */
export const SPEECH_FRAME_BYTES = 1920;
/** The device stops listening after 15 seconds. */
export const MAX_RECORDING_MS = 20_000;
export const MAX_RECORDING_BYTES = (SPEECH_SAMPLE_RATE * 2 * MAX_RECORDING_MS) / 1000;
/** 100 is as loud as the volume saved in the device. */
export const MAX_VOLUME = 100;

const SPEECH_STATES = ["playing", "finished", "stopped", "failed"] as const;
export type SpeechState = (typeof SPEECH_STATES)[number];

/** Why the device gave up a recording. */
const CANCEL_REASONS = ["no-voice", "stopped", "failed"] as const;
export type CancelReason = (typeof CANCEL_REASONS)[number];

export type FromDevice =
  | { type: "hello"; v: number }
  | { type: "ack"; id: number }
  | { type: "tap"; count: number }
  | { type: "audio"; id: number; played: number; state: SpeechState }
  | { type: "mic_start"; id: number }
  | { type: "mic_end"; id: number }
  | { type: "mic_cancel"; id: number; reason: CancelReason }
  | { type: "ping" };

export type ToDevice =
  /**
   * With `listen`, a tap or the wake word starts a recording instead of being
   * reported. `wake` turns the wake word off. Older firmware ignores it.
   */
  | { type: "hello"; v: number; listen?: true; wake?: false }
  | { type: "text"; id: number; text: string }
  | { type: "face"; id: number; emotion: Emotion }
  | ({ type: "head"; id: number } & HeadPose)
  | { type: "stop"; id: number }
  | { type: "audio_start"; id: number; volume: number }
  | { type: "audio_end"; id: number }
  /** Starts the microphone as a tap does. */
  | { type: "listen"; id: number }
  | { type: "pong" };

const isCount = (value: unknown): value is number =>
  Number.isInteger(value) && (value as number) >= 0;

/** Returns null for anything that is not a known, well-formed message. */
export function parseFromDevice(raw: string): FromDevice | null {
  let m: Record<string, unknown> | null;
  try {
    m = JSON.parse(raw);
  } catch {
    return null;
  }
  switch (m?.type) {
    case "hello":
      return isCount(m.v) ? { type: "hello", v: m.v } : null;
    case "ack":
      return isCount(m.id) ? { type: "ack", id: m.id } : null;
    case "tap":
      return isCount(m.count) ? { type: "tap", count: m.count } : null;
    case "audio": {
      const state = SPEECH_STATES.find((name) => name === m.state);
      return isCount(m.id) && isCount(m.played) && state
        ? { type: "audio", id: m.id, played: m.played, state }
        : null;
    }
    case "mic_start":
    case "mic_end":
      return isCount(m.id) ? { type: m.type, id: m.id } : null;
    case "mic_cancel": {
      const reason = CANCEL_REASONS.find((name) => name === m.reason);
      return isCount(m.id) && reason ? { type: "mic_cancel", id: m.id, reason } : null;
    }
    case "ping":
      return { type: "ping" };
    default:
      return null;
  }
}
