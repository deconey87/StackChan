import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SPEECH_SAMPLE_RATE } from "./protocol";

/** Turns text into sound. Swap it to use another voice. */
export interface Voice {
  /** Resolves to 16-bit mono PCM at SPEECH_SAMPLE_RATE. */
  synthesize(text: string, signal: AbortSignal): Promise<Uint8Array>;
  /** The same sound, piece by piece while it is being made. */
  stream?(text: string, signal: AbortSignal): AsyncIterable<Uint8Array>;
}

/** Takes the samples out of a WAV file, and refuses any other format. */
export function pcmFromWav(wav: Uint8Array): Uint8Array {
  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  const tag = (at: number) => String.fromCharCode(...wav.subarray(at, at + 4));
  if (wav.length < 12 || tag(0) !== "RIFF" || tag(8) !== "WAVE")
    throw new Error("not a WAV file");
  let known = false;
  for (let at = 12; at + 8 <= wav.length; ) {
    const size = view.getUint32(at + 4, true);
    const body = at + 8;
    if (tag(at) === "fmt " && body + 16 <= wav.length)
      known =
        view.getUint16(body, true) === 1 &&
        view.getUint16(body + 2, true) === 1 &&
        view.getUint32(body + 4, true) === SPEECH_SAMPLE_RATE &&
        view.getUint16(body + 14, true) === 16;
    if (tag(at) === "data") {
      if (!known) throw new Error("unexpected WAV format");
      const end = Math.min(body + size, wav.length);
      return wav.subarray(body, end - ((end - body) % 2));
    }
    at = body + size + (size % 2);
  }
  throw new Error("WAV file without sound");
}

/** The voices of macOS. They work offline. An unknown name gives the default voice. */
export function createSayVoice(options: { name: string; rate?: number }): Voice {
  return {
    async synthesize(text, signal) {
      const directory = await mkdtemp(join(tmpdir(), "mac-link-"));
      try {
        const file = join(directory, "speech.wav");
        const args = ["-v", options.name, "-o", file, "--file-format=WAVE"];
        args.push(`--data-format=LEI16@${SPEECH_SAMPLE_RATE}`, "-f", "-");
        if (options.rate) args.push("-r", String(options.rate));
        const say = Bun.spawn(["/usr/bin/say", ...args], {
          // `say` obeys commands in double brackets, such as long pauses.
          stdin: new Blob([text.replace(/\[\[|\]\]/g, " ")]),
          stdout: "ignore",
          stderr: "ignore",
          signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]),
        });
        const code = await say.exited;
        signal.throwIfAborted();
        if (code !== 0) throw new Error(`say ended with ${code}`);
        return pcmFromWav(await readFile(file));
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    },
  };
}
