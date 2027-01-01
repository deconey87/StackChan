// Messages between the Mac and the Mac.Link app. The firmware side is
// firmware/main/apps/app_mac_link/mac_link_protocol.cpp.

/** Version 2 added face, head and stop. Version 1 firmware still gets texts. */
export const PROTOCOL_VERSION = 2;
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

export type FromDevice =
  | { type: "hello"; v: number }
  | { type: "ack"; id: number }
  | { type: "tap"; count: number }
  | { type: "ping" };

export type ToDevice =
  | { type: "hello"; v: number }
  | { type: "text"; id: number; text: string }
  | { type: "face"; id: number; emotion: Emotion }
  | ({ type: "head"; id: number } & HeadPose)
  | { type: "stop"; id: number }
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
    case "ping":
      return { type: "ping" };
    default:
      return null;
  }
}
