import { afterEach, expect, test } from "bun:test";
import { parseCommand } from "../src/commands";
import { DEVICE_PATH, PROTOCOL_VERSION, parseFromDevice, SPEECH_WINDOW_BYTES } from "../src/protocol";
import { type LinkEvent, startLinkServer } from "../src/server";
import { setLine } from "../src/setup";

const TOKEN = "test-token";
const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** Hands out values in order, waiting for the ones that have not arrived. */
function queue<T>() {
  const values: T[] = [];
  const waiting: ((value: T) => void)[] = [];
  return {
    push(value: T) {
      const next = waiting.shift();
      if (next) next(value);
      else values.push(value);
    },
    next: () =>
      values.length
        ? Promise.resolve(values.shift() as T)
        : new Promise<T>((resolve) => waiting.push(resolve)),
  };
}

function start(listen = false, wake?: boolean) {
  const events = queue<LinkEvent>();
  const link = startLinkServer({
    token: TOKEN,
    port: 0,
    hostname: "127.0.0.1",
    listen,
    wake,
    onEvent: events.push,
  });
  cleanups.push(link.stop);
  return { link, events, url: `127.0.0.1:${link.port}${DEVICE_PATH}` };
}

async function connect(url: string) {
  const ws = new WebSocket(`ws://${url}`, {
    headers: { Authorization: `Bearer ${TOKEN}` },
  });
  cleanups.push(() => ws.close());
  const messages = queue<unknown>();
  const closed = new Promise<number>((resolve) => {
    ws.onclose = (event) => resolve(event.code);
  });
  ws.onmessage = (event) =>
    messages.push(typeof event.data === "string" ? JSON.parse(event.data) : event.data);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = reject;
  });
  const send = (message: object) => ws.send(JSON.stringify(message));
  return { ws, messages, closed, send };
}

async function connectReady(url: string, v = 4, listen = false) {
  const device = await connect(url);
  device.send({ type: "hello", v });
  expect(await device.messages.next()).toEqual({ type: "hello", v, ...(listen && { listen }) });
  return device;
}

test("text reaches the device and its ack and tap come back", async () => {
  const { link, events, url } = start();
  expect(link.sendText("早い")).toEqual({ ok: false, reason: "not-connected" });
  const device = await connectReady(url);
  expect(await events.next()).toEqual({ type: "connected" });

  expect(link.sendText(" こんに\nちは ")).toEqual({ ok: true, id: 1 });
  expect(await device.messages.next()).toEqual({
    type: "text",
    id: 1,
    text: "こんに ちは",
  });
  device.send({ type: "ack", id: 1 });
  expect(await events.next()).toEqual({ type: "ack", id: 1 });
  device.send({ type: "tap", count: 1 });
  expect(await events.next()).toEqual({ type: "tap", count: 1 });
  device.send({ type: "ping" });
  expect(await device.messages.next()).toEqual({ type: "pong" });

  device.ws.close();
  expect(await events.next()).toEqual({ type: "disconnected" });
});

test("a wrong token or path is refused", async () => {
  const { url } = start();
  expect((await fetch(`http://${url}`)).status).toBe(401);
  const headers = { Authorization: "Bearer wrong" };
  expect((await fetch(`http://${url}`, { headers })).status).toBe(401);
  expect((await fetch(`http://${url}x`)).status).toBe(404);
});

test("broken messages are ignored and the link survives", async () => {
  const { events, url } = start();
  const device = await connectReady(url);
  expect(await events.next()).toEqual({ type: "connected" });
  device.ws.send("{broken");
  expect((await events.next()).type).toBe("ignored");
  device.send({ type: "ping" });
  expect(await device.messages.next()).toEqual({ type: "pong" });
});

test("another protocol version is closed", async () => {
  const { url } = start();
  const device = await connect(url);
  device.send({ type: "hello", v: PROTOCOL_VERSION + 1 });
  expect(await device.closed).toBe(1002);
});

test("a returning device replaces its old link", async () => {
  const { link, events, url } = start();
  const first = await connectReady(url);
  expect(await events.next()).toEqual({ type: "connected" });
  const second = await connectReady(url);
  expect(await first.closed).toBe(1000);
  expect(await events.next()).toEqual({ type: "connected" });
  link.sendText("hi");
  expect(await second.messages.next()).toMatchObject({ text: "hi" });
});

test("empty and long texts are not sent", () => {
  const { link } = start();
  expect(link.sendText("  ")).toEqual({ ok: false, reason: "empty" });
  expect(link.sendText("あ".repeat(101))).toEqual({
    ok: false,
    reason: "too-long",
  });
});

test("face, head and stop reach the device", async () => {
  const { link, url } = start();
  const device = await connectReady(url);
  link.setFace("happy");
  link.look({ yaw: -45, pitch: 45 });
  link.halt();
  expect(await device.messages.next()).toEqual({ type: "face", id: 1, emotion: "happy" });
  expect(await device.messages.next()).toEqual({ type: "head", id: 2, yaw: -45, pitch: 45 });
  expect(await device.messages.next()).toEqual({ type: "stop", id: 3 });
});

test("unsafe head angles are not sent", async () => {
  const { link, url } = start();
  await connectReady(url);
  for (const [yaw, pitch] of [[46, 0], [-46, 0], [0, -1], [0, 46], [Number.NaN, 0], [0, Infinity], [1.5, 0]])
    expect(link.look({ yaw: yaw as number, pitch: pitch as number })).toEqual({
      ok: false,
      reason: "invalid",
    });
});

test("version 1 firmware gets texts only", async () => {
  const { link, url } = start();
  const device = await connectReady(url, 1);
  expect(link.setFace("sad")).toEqual({ ok: false, reason: "old-firmware" });
  expect(link.sendText("hi").ok).toBe(true);
  expect(await device.messages.next()).toMatchObject({ type: "text", text: "hi" });
});

const isSound = (message: unknown): message is Uint8Array => message instanceof Uint8Array;


test("speech follows the pace of the device and arrives in order", async () => {
  const { link, events, url } = start();
  const device = await connectReady(url);
  await events.next();
  const pcm = Uint8Array.from({ length: 200_002 }, (_, i) => i % 251);
  expect(link.sendSpeech(pcm, 40)).toEqual({ ok: true, id: 1 });
  expect(await device.messages.next()).toEqual({ type: "audio_start", id: 1, volume: 40 });

  const received: number[] = [];
  const receive = async (bytes: number) => {
    while (received.length < bytes) {
      const frame = await device.messages.next();
      if (!isSound(frame)) throw new Error("expected sound");
      expect(frame.length).toBeLessThanOrEqual(1920);
      received.push(...frame);
    }
    expect(received.length).toBe(bytes);
  };
  await receive(96_000);
  device.send({ type: "ping" });
  expect(await device.messages.next()).toEqual({ type: "pong" });
  device.send({ type: "audio", id: 1, played: 10_000, state: "playing" });
  await receive(106_000);
  // A device cannot have played more than it got.
  device.send({ type: "audio", id: 1, played: 999_999, state: "playing" });
  await receive(200_002);
  expect(await device.messages.next()).toEqual({ type: "audio_end", id: 1 });
  expect(Uint8Array.from(received)).toEqual(pcm);
  device.send({ type: "audio", id: 1, played: 200_002, state: "finished" });
  expect(await events.next()).toEqual({ type: "speech", id: 1, state: "finished" });
});

test("a new speech replaces the old one, and a stopped one ends", async () => {
  const { link, events, url } = start();
  const device = await connectReady(url);
  await events.next();
  link.sendSpeech(new Uint8Array(200_000), 40);
  link.sendSpeech(new Uint8Array(100_000), 40);
  device.send({ type: "audio", id: 1, played: 9600, state: "playing" });
  device.send({ type: "audio", id: 1, played: 9600, state: "stopped" });
  device.send({ type: "audio", id: 2, played: 0, state: "stopped" });
  expect(await events.next()).toEqual({ type: "speech", id: 2, state: "stopped" });
  device.send({ type: "audio", id: 2, played: 50_000, state: "playing" });
  device.send({ type: "ping" });
  let bytes = 0;
  for (let m = await device.messages.next(); !(m as { type?: string }).type?.startsWith("pong"); m = await device.messages.next())
    if (isSound(m)) bytes += m.length;
  expect(bytes).toBe(192_000);
});

test("firmware without sound and bad sound are refused", async () => {
  const { link, url } = start();
  const sound = new Uint8Array(2);
  expect(link.sendSpeech(sound, 1)).toEqual({ ok: false, reason: "not-connected" });
  await connectReady(url, 2);
  expect(link.canSpeak()).toBe(false);
  expect(link.setFace("sad").ok).toBe(true);
  expect(link.sendSpeech(sound, 1)).toEqual({ ok: false, reason: "old-firmware" });
  await connectReady(url);
  expect(link.canSpeak()).toBe(true);
  for (const [pcm, volume] of [[sound, 101], [sound, -1], [sound, 0.5], [new Uint8Array(0), 1], [new Uint8Array(3), 1]] as const)
    expect(link.sendSpeech(pcm, volume)).toEqual({ ok: false, reason: "invalid" });
});

test("a recording arrives in order, and the speaker waits for it", async () => {
  const { link, events, url } = start(true);
  const device = await connectReady(url, 4, true);
  await events.next();
  device.ws.send(new Uint8Array([9, 9]));
  device.send({ type: "mic_start", id: 1 });
  expect(await events.next()).toEqual({ type: "listening" });
  expect(link.canSpeak()).toBe(false);
  expect(link.sendSpeech(new Uint8Array(2), 1)).toEqual({ ok: false, reason: "listening" });
  device.ws.send(new Uint8Array([1, 2]));
  device.ws.send(new Uint8Array([3, 4]));
  device.send({ type: "mic_end", id: 7 });
  device.send({ type: "mic_end", id: 1 });
  const event = await events.next();
  expect(event.type === "recording" && [...event.pcm]).toEqual([1, 2, 3, 4]);
  expect(link.canSpeak()).toBe(true);

  device.send({ type: "mic_start", id: 2 });
  await events.next();
  device.send({ type: "mic_cancel", id: 2, reason: "no-voice" });
  expect(await events.next()).toEqual({ type: "recording-cancelled", reason: "no-voice" });
});

test("a recording that is too long or cut off is dropped", async () => {
  const { link, events, url } = start(true);
  const device = await connectReady(url, 4, true);
  await events.next();
  device.send({ type: "mic_start", id: 1 });
  await events.next();
  for (let i = 0; i < 241; i++) device.ws.send(new Uint8Array(4000));
  expect(await events.next()).toEqual({ type: "recording-cancelled", reason: "failed" });
  device.send({ type: "mic_end", id: 1 });
  device.send({ type: "mic_start", id: 2 });
  expect(await events.next()).toEqual({ type: "listening" });
  device.ws.close();
  expect(await events.next()).toEqual({ type: "disconnected" });
  await connectReady(url, 4, true);
  expect(link.canSpeak()).toBe(true);
});

test("the wake word can be turned off", async () => {
  const { url } = start(true, false);
  const device = await connect(url);
  device.send({ type: "hello", v: 5 });
  expect(await device.messages.next()).toEqual({ type: "hello", v: 5, listen: true, wake: false });
});

test("older firmware is not asked to listen", async () => {
  const { link, url } = start(true);
  await connectReady(url, 3);
  expect(link.canListen()).toBe(false);
  expect(link.canSpeak()).toBe(true);
});

test("the Mac can start the microphone of firmware that knows how", async () => {
  const { link, events, url } = start(true);
  expect(link.listen()).toEqual({ ok: false, reason: "not-connected" });
  await connectReady(url, 4, true);
  await events.next();
  expect(link.canFollowUp()).toBe(false);
  expect(link.listen()).toEqual({ ok: false, reason: "old-firmware" });

  const device = await connectReady(url, 5, true);
  expect(link.canFollowUp()).toBe(true);
  expect(link.listen()).toEqual({ ok: true, id: 1 });
  expect(await device.messages.next()).toEqual({ type: "listen", id: 1 });
  device.send({ type: "mic_start", id: 1 });
  expect(await events.next()).toEqual({ type: "connected" });
  expect(await events.next()).toEqual({ type: "listening" });
  expect(link.listen()).toEqual({ ok: false, reason: "listening" });
});

test("parseCommand reads lines typed in the terminal", () => {
  expect(parseCommand(" こんにちは ")).toEqual({ type: "text", text: "こんにちは" });
  expect(parseCommand("/Happy")).toEqual({ type: "face", emotion: "happy" });
  expect(parseCommand("/look left")).toEqual({ type: "look", pose: { yaw: -30, pitch: 0 } });
  expect(parseCommand("/look  -10 5")).toEqual({ type: "look", pose: { yaw: -10, pitch: 5 } });
  expect(parseCommand("/stop")).toEqual({ type: "stop" });
  expect(parseCommand("/voice off")).toEqual({ type: "voice", on: false });
  expect(parseCommand("/volume 30")).toEqual({ type: "volume", volume: 30 });
  for (const line of ["/", "/x", "/look", "/look down", "/look 1", "/look 1.5 2", "/look a b", "/look toString", "/happy now", "/voice", "/voice x", "/volume", "/volume 101", "/volume -1", "/volume 1 2"])
    expect(parseCommand(line).type).toBe("invalid");
});

// The firmware builds this request by hand, without a port in Host.
test("the handshake sent by the firmware is accepted", async () => {
  const { link } = start();
  const received = queue<string>();
  const socket = await Bun.connect({
    hostname: "127.0.0.1",
    port: link.port as number,
    socket: { data: (_, data) => received.push(data.toString("latin1")) },
  });
  cleanups.push(() => socket.end());
  socket.write(
    `GET ${DEVICE_PATH} HTTP/1.1\r\nHost: mac.local\r\n` +
      `Authorization: Bearer ${TOKEN}\r\nConnection: Upgrade\r\n` +
      "Sec-WebSocket-Key: AAECAwQFBgcICQoLDA0ODw==\r\n" +
      "Sec-WebSocket-Version: 13\r\nUpgrade: websocket\r\n\r\n",
  );
  expect(await received.next()).toStartWith("HTTP/1.1 101");
});

test("parseFromDevice accepts only known shapes", () => {
  expect(parseFromDevice('{"type":"ack","id":3}')).toEqual({ type: "ack", id: 3 });
  for (const raw of ["null", "[]", "1", "{}", '{"type":"ack"}', '{"type":"tap","count":-1}', '{"type":"mic_start"}', '{"type":"mic_cancel","id":1,"reason":"x"}', '{"type":"audio","id":1,"played":1}', '{"type":"audio","id":1,"played":1,"state":"x"}', '{"type":"x"}'])
    expect(parseFromDevice(raw)).toBeNull();
});

test("setLine replaces or appends one setting", () => {
  expect(setLine("", "A", "A=1")).toBe("A=1\n");
  expect(setLine("B=0\n", "A", "A=1")).toBe("B=0\nA=1\n");
  expect(setLine("A=0\nAB=2\n", "A", "A=1")).toBe("A=1\nAB=2\n");
});

test("a speech can be fed while it plays", async () => {
  const { link, url } = start();
  const device = await connectReady(url);
  const opened = link.openSpeech(50);
  if (!opened.ok) throw new Error(opened.reason);
  const { id } = opened;
  expect(await device.messages.next()).toEqual({ type: "audio_start", id, volume: 50 });
  const size = async () => ((await device.messages.next()) as Uint8Array).length;

  // Half a sample waits for its other half.
  link.feedSpeech(id, new Uint8Array(3));
  expect(await size()).toBe(2);
  link.feedSpeech(id, new Uint8Array(1));
  expect(await size()).toBe(2);

  link.feedSpeech(id, new Uint8Array(SPEECH_WINDOW_BYTES), true);
  let sent = 4;
  while (sent < SPEECH_WINDOW_BYTES) sent += await size();
  expect(sent).toBe(SPEECH_WINDOW_BYTES);
  device.send({ type: "audio", id, played: 4, state: "playing" });
  expect(await size()).toBe(4);
  expect(await device.messages.next()).toEqual({ type: "audio_end", id });

  link.feedSpeech(id, new Uint8Array(2));
  device.send({ type: "ping" });
  expect(await device.messages.next()).toEqual({ type: "pong" });
});
