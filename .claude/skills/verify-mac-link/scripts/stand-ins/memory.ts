// The stand-in ears recognize only sound that the stand-in voice made, and only
// when all of it arrives unharmed.
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const directory = () => {
  const path = process.env.VERIFY_MEMORY;
  if (!path) throw new Error("VERIFY_MEMORY is not set");
  mkdirSync(path, { recursive: true });
  return path;
};

export function remember(text: string, pcm: Buffer) {
  const name = join(directory(), createHash("sha256").update(text).digest("hex"));
  writeFileSync(`${name}.txt`, text);
  writeFileSync(`${name}.pcm`, pcm);
}

/** The longest known text whose sound is in the recording. */
export function recognize(recording: Buffer): string {
  const path = directory();
  return readdirSync(path)
    .filter((file) => file.endsWith(".pcm"))
    .filter((file) => recording.includes(readFileSync(join(path, file))))
    .map((file) => readFileSync(join(path, file.replace(/pcm$/, "txt")), "utf8"))
    .reduce((best, text) => (text.length > best.length ? text : best), "");
}
