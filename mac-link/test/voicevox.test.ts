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

function start(canStream = true) {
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
              { name: "ノーマル", id: 3, type: "streaming_talk" },
              { name: "あまあま", id: 1, type: "streaming_talk" },
            ],
          },
        ]);
      const body = await request.text();
      requests.push({ url: `${request.method} ${pathname}${decodeURIComponent(search)}`, body: body && JSON.parse(body) });
      if (pathname === "/audio_query") return Response.json({ speedScale: 1, outputSamplingRate: 48000 });
      if (pathname === "/streaming_synthesis" && canStream) {
        // Cut in the header and in the middle of a sample.
        const parts = [wav().subarray(0, 20), wav().subarray(20, 45), wav().subarray(45)];
        return new Response(async function* () {
          for (const part of parts) {
            yield part;
            await Bun.sleep(2);
          }
        });
      }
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
  expect(await voicevox.find("だれか")).toBeNull();
});

test("a text becomes sound at the rate of StackChan", async () => {
  const { requests, voicevox } = start();
  const pieces: number[][] = [];
  for await (const pcm of voicevox.voice(3).stream!("やあ！", new AbortController().signal)) pieces.push([...pcm]);
  expect(pieces.flat()).toEqual([1, 2, 3, 4]);
  expect(pieces.every((piece) => piece.length % 2 === 0)).toBe(true);
  expect(requests).toEqual([
    { url: "POST /audio_query?text=やあ！&speaker=3", body: "" },
    { url: "POST /streaming_synthesis?speaker=3&segment_length=0.4", body: { speedScale: 1, outputSamplingRate: 24000, outputStereo: false } },
  ]);
});

test("an engine that cannot stream still speaks", async () => {
  const { requests, voicevox } = start(false);
  const voice = voicevox.voice(3);
  for (let turn = 0; turn < 2; turn++)
    expect([...(await voice.synthesize("やあ！", new AbortController().signal))]).toEqual([1, 2, 3, 4]);
  expect(requests.map(({ url }) => url.match(/\/\w+/)?.[0])).toEqual([
    "/audio_query", "/streaming_synthesis", "/synthesis", "/audio_query", "/synthesis",
  ]);
});
