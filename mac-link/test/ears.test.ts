import { expect, test } from "bun:test";
import { createMacEars, hasVoice } from "../src/ears";
import { createSayVoice } from "../src/voice";

/** Noise of the given loudness for each 100 ms. */
function noise(...loudness: number[]) {
  const samples = loudness.flatMap((level) =>
    Array.from({ length: 2400 }, () => 300 + Math.round((Math.random() * 2 - 1) * level)),
  );
  return new Uint8Array(Int16Array.from(samples).buffer);
}

test("hasVoice tells speech from silence and steady noise", () => {
  expect(hasVoice(new Uint8Array(0))).toBe(false);
  expect(hasVoice(new Uint8Array(48000))).toBe(false);
  expect(hasVoice(noise(...Array(20).fill(100)))).toBe(false);
  expect(hasVoice(noise(...Array(20).fill(2000)))).toBe(false);
  expect(hasVoice(noise(100, 100, 100, 3000, 3000, 2000, 100, 3000, 100, 100))).toBe(true);
});

test.if(process.platform === "darwin")("macOS writes down speech, and nothing for silence", async () => {
  const ears = await createMacEars();
  const voice = createSayVoice({ name: "Kyoko" });
  const pcm = await voice.synthesize("明日の朝、公園に行こう。", new AbortController().signal);
  expect(await ears.transcribe(pcm)).toContain("公園");
  expect(await ears.transcribe(new Uint8Array(96000))).toBe("");
}, 60_000);
