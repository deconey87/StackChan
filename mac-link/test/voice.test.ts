import { expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import type { SendResult } from "../src/server";
import { createSpeaker } from "../src/speaker";
import { createSayVoice, pcmFromWav, type Voice } from "../src/voice";

function wav({ channels = 1, rate = 24000, data = [1, 2, 3, 4] } = {}) {
  const bytes = Buffer.alloc(12 + 24 + 11 + 1 + 8 + data.length);
  bytes.write("RIFF", 0);
  bytes.write("WAVE", 8);
  bytes.write("fmt ", 12);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(channels, 22);
  bytes.writeUInt32LE(rate, 24);
  bytes.writeUInt16LE(16, 34);
  // An odd chunk that has to be skipped with its padding
  bytes.write("FLLR", 36);
  bytes.writeUInt32LE(3, 40);
  bytes.write("data", 48);
  bytes.writeUInt32LE(data.length, 52);
  bytes.set(data, 56);
  return new Uint8Array(bytes);
}

test("pcmFromWav takes out the samples and refuses other formats", () => {
  expect([...pcmFromWav(wav())]).toEqual([1, 2, 3, 4]);
  expect([...pcmFromWav(wav({ data: [1, 2, 3] }))]).toEqual([1, 2]);
  for (const bad of [wav({ channels: 2 }), wav({ rate: 16000 }), wav().subarray(0, 40), new Uint8Array(3)])
    expect(() => pcmFromWav(bad)).toThrow();
});

function setup(voice: Voice, canSpeak = true) {
  const sent: unknown[] = [];
  const record = (...value: unknown[]): SendResult => {
    sent.push(value.length > 1 ? value : value[0]);
    return { ok: true, id: sent.length };
  };
  const link = { canSpeak: () => canSpeak, sendText: record, sendSpeech: record };
  return { sent, speaker: createSpeaker(link, voice, { on: true, volume: 50 }) };
}
const sound = new Uint8Array([1, 2]);

test("the bubble comes with the sound, or alone when there is none", async () => {
  const good: Voice = { synthesize: async () => sound };
  const bad: Voice = { synthesize: async () => Promise.reject(new Error("no voice")) };

  const voiced = setup(good);
  expect(await voiced.speaker.say("a")).toMatchObject({ ok: true, voiced: true });
  expect(voiced.sent).toEqual(["a", [sound, 50]]);
  voiced.speaker.settings.on = false;
  expect((await voiced.speaker.say("b")).voiced).toBeUndefined();
  expect(voiced.sent).toHaveLength(3);

  const failed = setup(bad);
  expect(await failed.speaker.say("a")).toMatchObject({ ok: true, voiced: false });
  expect(failed.sent).toEqual(["a"]);

  const old = setup(good, false);
  expect((await old.speaker.say("a")).voiced).toBeUndefined();
  expect(old.sent).toEqual(["a"]);
});

test("a newer text or cancel drops the sound but keeps the order of the texts", async () => {
  const slow: Voice = {
    synthesize: (_, signal) =>
      new Promise((resolve, reject) => {
        const timer = setTimeout(() => resolve(sound), 20);
        signal.addEventListener("abort", () => (clearTimeout(timer), reject(signal.reason)));
      }),
  };
  const { sent, speaker } = setup(slow);
  speaker.say("1");
  speaker.say("2");
  await speaker.say("3");
  expect(sent).toEqual(["1", "2", "3", [sound, 50]]);
  const cancelled = speaker.say("4");
  await Bun.sleep(1);
  speaker.cancel();
  expect((await cancelled).voiced).toBeUndefined();
  expect(sent.at(-1)).toBe("4");
});

test.if(process.platform === "darwin")("say reads any text safely and leaves no files", async () => {
  const leftovers = () => readdirSync(tmpdir()).filter((name) => name.startsWith("mac-link-"));
  const before = leftovers();
  const signal = new AbortController().signal;
  const voice = createSayVoice({ name: "Kyoko" });
  const seconds = async (text: string) => (await voice.synthesize(text, signal)).length / 48000;
  const [plain, tricky] = await Promise.all([
    seconds("こんにちは"),
    seconds('-v $(date) "こんにちは" [[slnc 9000]]'),
  ]);
  expect(plain).toBeGreaterThan(0.3);
  expect(tricky).toBeWithin(0.3, 9);
  await expect(voice.synthesize("a", AbortSignal.abort())).rejects.toThrow();
  expect(leftovers()).toEqual(before);
});
