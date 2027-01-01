// 16-bit mono PCM at the rate of the firmware.
import { firmware } from "./firmware";

const RATE = firmware.sampleRate;

/** Faint noise, as a microphone hears in a quiet room. */
export function quiet(ms: number): Buffer {
  const samples = new Int16Array(Math.round((RATE * ms) / 1000));
  for (let i = 0; i < samples.length; i++) samples[i] = Math.round((Math.random() - 0.5) * 40);
  return Buffer.from(samples.buffer);
}

/** A short knock: loud enough to start a recording, too short to be a word. */
export function knock(): Buffer {
  const samples = new Int16Array(RATE / 5);
  for (let i = 0; i < samples.length; i++) samples[i] = Math.round((Math.random() - 0.5) * 8000);
  return Buffer.concat([quiet(1500), Buffer.from(samples.buffer)]);
}

/** Syllables of a different pitch for each character, so every text has its own sound. */
export function standInSpeech(text: string): Buffer {
  const syllable = Math.round(RATE * 0.12);
  const chars = [...text];
  const samples = new Int16Array(chars.length * syllable);
  chars.forEach((char, index) => {
    const pitch = 120 + ((char.codePointAt(0)! * 37 + index * 11) % 500);
    for (let i = 0; i < syllable; i++)
      samples[index * syllable + i] = Math.round(
        6000 * Math.sin((Math.PI * i) / syllable) ** 2 * Math.sin((2 * Math.PI * pitch * i) / RATE),
      );
  });
  return Buffer.from(samples.buffer);
}

export function wav(pcm: Uint8Array): Buffer {
  const head = Buffer.alloc(44);
  head.write("RIFF", 0);
  head.writeUInt32LE(36 + pcm.length, 4);
  head.write("WAVEfmt ", 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(RATE, 24);
  head.writeUInt32LE(RATE * 2, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write("data", 36);
  head.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([head, pcm]);
}
