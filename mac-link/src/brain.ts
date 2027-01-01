import type { HeadPose, Emotion } from "./protocol";
import { LOOK_PRESETS } from "./commands";

/** One finished exchange. */
export type Turn = { user: string; reply: string };

export const HEAD_MOVES = ["none", "left", "right", "up", "center"] as const;
export type HeadMove = (typeof HEAD_MOVES)[number];

export type Answer = { reply: string; emotion: Emotion; head: HeadMove };
export type Usage = { input: number; output: number };

export type Thought =
  | { ok: true; answer: Answer; usage: Usage }
  /** `usage` is missing when nothing was generated. */
  | { ok: false; message: string; usage?: Usage };

/** Thinks up the answers. Swap it to use another model or a fake. */
export interface Brain {
  think(history: readonly Turn[], user: string): Promise<Thought>;
}

/** Null keeps the head where it is. */
export const poseOf = (move: HeadMove): HeadPose | null =>
  move === "none" ? null : LOOK_PRESETS[move];
