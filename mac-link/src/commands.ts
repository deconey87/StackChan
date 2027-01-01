import { EMOTIONS, type Emotion, HEAD_LIMITS, type HeadPose } from "./protocol";

export type Command =
  | { type: "text"; text: string }
  | { type: "face"; emotion: Emotion }
  | { type: "look"; pose: HeadPose }
  | { type: "stop" }
  | { type: "help" }
  | { type: "invalid"; message: string };

// Left and right are StackChan's own.
const LOOK_PRESETS: Record<string, HeadPose> = {
  left: { yaw: -30, pitch: 0 },
  right: { yaw: 30, pitch: 0 },
  up: { yaw: 0, pitch: 30 },
  center: { yaw: 0, pitch: 0 },
};

const LOOK_USAGE = `/look left、right、up、center、または /look <左右> <上下>（左右は-${HEAD_LIMITS.maxYaw}〜${HEAD_LIMITS.maxYaw}、上下は${HEAD_LIMITS.minPitch}〜${HEAD_LIMITS.maxPitch}の整数）`;

export const HELP = `使える命令:
  （文字だけ）        吹き出しに表示
  /${EMOTIONS.join(" /")}
                      表情を変える
  /look left|right|up|center
                      首を向ける（左右は StackChan から見た向き）
  /look <左右> <上下> 角度で向ける。例: /look -10 5
  /stop               首を止める
  /help               この一覧`;

/** Reads one line typed in the terminal. */
export function parseCommand(line: string): Command {
  const trimmed = line.trim();
  if (!trimmed.startsWith("/")) return { type: "text", text: trimmed };

  const [name = "", ...args] = trimmed.slice(1).toLowerCase().split(/\s+/);
  if (name === "look") {
    const preset = Object.hasOwn(LOOK_PRESETS, args[0] ?? "")
      ? LOOK_PRESETS[args[0] as string]
      : undefined;
    if (preset && args.length === 1) return { type: "look", pose: preset };
    if (args.length === 2 && args.every((arg) => /^[+-]?\d+$/.test(arg)))
      return {
        type: "look",
        pose: { yaw: Number(args[0]), pitch: Number(args[1]) },
      };
    return { type: "invalid", message: `使い方: ${LOOK_USAGE}` };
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
