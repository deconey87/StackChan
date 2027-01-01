import { EMOTIONS, type Emotion, HEAD_LIMITS, type HeadPose, MAX_VOLUME } from "./protocol";

export type Command =
  | { type: "text"; text: string }
  | { type: "face"; emotion: Emotion }
  | { type: "look"; pose: HeadPose }
  | { type: "stop" }
  | { type: "voice"; on: boolean }
  | { type: "volume"; volume: number }
  | { type: "help" }
  | { type: "invalid"; message: string };

// Left and right are StackChan's own.
export const LOOK_PRESETS = {
  left: { yaw: -30, pitch: 0 },
  right: { yaw: 30, pitch: 0 },
  up: { yaw: 0, pitch: 30 },
  center: { yaw: 0, pitch: 0 },
} satisfies Record<string, HeadPose>;

const LOOK_USAGE = `/look left、right、up、center、または /look <左右> <上下>（左右は-${HEAD_LIMITS.maxYaw}〜${HEAD_LIMITS.maxYaw}、上下は${HEAD_LIMITS.minPitch}〜${HEAD_LIMITS.maxPitch}の整数）`;

export const HELP = `使える命令:
  （文字だけ）        吹き出しに表示（chat では話しかける）
  /${EMOTIONS.join(" /")}
                      表情を変える
  /look left|right|up|center
                      首を向ける（左右は StackChan から見た向き）
  /look <左右> <上下> 角度で向ける。例: /look -10 5
  /stop               首と声を止める
  /voice on|off       声を出す、出さない
  /volume 0〜${MAX_VOLUME}      声の大きさ（${MAX_VOLUME}で本体の設定と同じ）
  /help               この一覧`;

/** Reads one line typed in the terminal. */
export function parseCommand(line: string): Command {
  const trimmed = line.trim();
  if (!trimmed.startsWith("/")) return { type: "text", text: trimmed };

  const [name = "", ...args] = trimmed.slice(1).toLowerCase().split(/\s+/);
  if (name === "look") {
    const preset = Object.entries(LOOK_PRESETS).find(([key]) => key === args[0]);
    if (preset && args.length === 1) return { type: "look", pose: preset[1] };
    if (args.length === 2 && args.every((arg) => /^[+-]?\d+$/.test(arg)))
      return {
        type: "look",
        pose: { yaw: Number(args[0]), pitch: Number(args[1]) },
      };
    return { type: "invalid", message: `使い方: ${LOOK_USAGE}` };
  }
  if (name === "voice")
    return args.length === 1 && (args[0] === "on" || args[0] === "off")
      ? { type: "voice", on: args[0] === "on" }
      : { type: "invalid", message: "使い方: /voice on または /voice off" };
  if (name === "volume") {
    const volume = /^\d+$/.test(args[0] ?? "") ? Number(args[0]) : Number.NaN;
    return args.length === 1 && volume <= MAX_VOLUME
      ? { type: "volume", volume }
      : { type: "invalid", message: `使い方: /volume 0〜${MAX_VOLUME}の整数` };
  }
  const emotion = EMOTIONS.find((known) => known === name);
  if (args.length === 0) {
    if (emotion) return { type: "face", emotion };
    if (name === "stop") return { type: "stop" };
    if (name === "help") return { type: "help" };
  }
  return {
    type: "invalid",
    message: `「${trimmed}」という命令はありません。/help で一覧を表示します`,
  };
}
