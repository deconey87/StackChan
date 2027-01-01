import { afterEach, expect, test } from "bun:test";
import { createVoicevox } from "../src/voicevox";

const cleanups: (() => unknown)[] = [];
afterEach(() => cleanups.splice(0).forEach((cleanup) => cleanup()));

/** A WAV file with two samples. */
function wav() {
  const bytes = Buffer.alloc(48);
  bytes.write("RIFF", 0);
  bytes.write("WAVEfmt ", 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(24000, 24);
  bytes.writeUInt16LE(16, 34);
  bytes.write("data", 36);
  bytes.writeUInt32LE(4, 40);
  bytes.set([1, 2, 3, 4], 44);
  return bytes;
}

function start() {
  const requests: { url: string; body: unknown }[] = [];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const { pathname, search } = new URL(request.url);
      if (pathname === "/speakers")
        return Response.json([
          { name: "四国めたん", styles: [{ name: "ノーマル", id: 2, type: "talk" }] },
          {
            name: "ずんだもん",
            styles: [
              { name: "歌", id: 9, type: "singing_teacher" },
              { name: "ノーマル", id: 3, type: "talk" },
              { name: "あまあま", id: 1, type: "talk" },
            ],
          },
        ]);
      const body = await request.text();
      requests.push({ url: `${request.method} ${pathname}${decodeURIComponent(search)}`, body: body && JSON.parse(body) });
      if (pathname === "/audio_query") return Response.json({ speedScale: 1, outputSamplingRate: 48000 });
      return pathname === "/synthesis" ? new Response(wav()) : new Response(null, { status: 404 });
    },
  });
  cleanups.push(() => server.stop(true));
  return { requests, voicevox: createVoicevox(`http://127.0.0.1:${server.port}`) };
}

test("characters are found by name and style", async () => {
  const { voicevox } = start();
  expect(await voicevox.find("ずんだもん")).toEqual({ name: "ずんだもん", label: "ずんだもん（ノーマル）", id: 3 });
  expect(await voicevox.find("ずんだもん あまあま")).toMatchObject({ id: 1 });
  expect(await voicevox.find("ずんだもん（あまあま）")).toMatchObject({ id: 1 });
  expect(await voicevox.find("ずんだもん 歌")).toBeNull();
  expect(await voicevox.find("だれか")).toBeNull();
});

test("a text becomes sound at the rate of StackChan", async () => {
  const { requests, voicevox } = start();
  const pcm = await voicevox.voice(3).synthesize("やあ！", new AbortController().signal);
  expect([...pcm]).toEqual([1, 2, 3, 4]);
  expect(requests).toEqual([
    { url: "POST /audio_query?text=やあ！&speaker=3", body: "" },
    { url: "POST /synthesis?speaker=3", body: { speedScale: 1, outputSamplingRate: 24000, outputStereo: false } },
  ]);
});
