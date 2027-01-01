import { mkdir, rename, stat } from "node:fs/promises";
import { join } from "node:path";
import { SPEECH_SAMPLE_RATE } from "./protocol";

/** Turns speech into text. Swap it to use another recognizer. */
export interface Ears {
  /** Takes 16-bit mono PCM at SPEECH_SAMPLE_RATE. Resolves to "" when nothing was said. */
  transcribe(pcm: Uint8Array): Promise<string>;
}

const FRAME = SPEECH_SAMPLE_RATE / 50;

/**
 * Whether the loudness rises and falls as in speech. The recognizer makes up
 * words for silence and steady noise, and each of them would cost a call.
 */
export function hasVoice(pcm: Uint8Array): boolean {
  const samples = new Int16Array(pcm.slice().buffer, 0, pcm.length >> 1);
  const levels: number[] = [];
  for (let at = 0; at + FRAME <= samples.length; at += FRAME) {
    const frame = samples.subarray(at, at + FRAME);
    const mean = frame.reduce((sum, value) => sum + value, 0) / FRAME;
    levels.push(Math.sqrt(frame.reduce((sum, value) => sum + (value - mean) ** 2, 0) / FRAME));
  }
  levels.sort((a, b) => a - b);
  const level = (part: number) => levels[Math.floor(levels.length * part)] ?? 0;
  return level(0.9) > Math.max(level(0.1) * 2, 100);
}

const root = join(import.meta.dir, "..");

/** Builds the helper when it is missing or older than its source. */
async function buildHelper(): Promise<string> {
  const source = join(root, "native/transcribe.swift");
  const helper = join(root, ".build/transcribe");
  const time = (path: string) => stat(path).then((file) => file.mtimeMs, () => 0);
  if ((await time(helper)) > (await time(source))) return helper;
  await mkdir(join(root, ".build"), { recursive: true });
  const fresh = `${helper}.${process.pid}`;
  const compiler = Bun.spawn(["/usr/bin/xcrun", "swiftc", "-O", "-o", fresh, source], {
    stdin: "ignore",
    stdout: "ignore",
    stderr: "pipe",
  });
  const errors = await new Response(compiler.stderr).text();
  if ((await compiler.exited) !== 0) throw new Error(`swiftc: ${errors.trim().slice(0, 500)}`);
  await rename(fresh, helper);
  return helper;
}

/** The recognizer of macOS 26. It works offline, and the sound stays on this Mac. */
export async function createMacEars(): Promise<Ears> {
  const helper = await buildHelper();
  return {
    async transcribe(pcm) {
      if (!hasVoice(pcm)) return "";
      const process = Bun.spawn([helper], {
        stdin: new Blob([pcm.slice()]),
        stdout: "pipe",
        stderr: "pipe",
        signal: AbortSignal.timeout(30_000),
      });
      const [text, error, code] = await Promise.all([
        new Response(process.stdout).text(),
        new Response(process.stderr).text(),
        process.exited,
      ]);
      if (code !== 0) throw new Error(error.trim() || `transcribe ended with ${code}`);
      const line = text.replace(/\s+/g, " ").trim();
      // Punctuation alone is not an utterance.
      return /[\p{L}\p{N}]/u.test(line) ? line : "";
    },
  };
}
