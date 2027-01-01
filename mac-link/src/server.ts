import { createHash, timingSafeEqual } from "node:crypto";
import type { ServerWebSocket } from "bun";
import {
  DEVICE_PATH,
  MAX_TEXT_CHARS,
  PROTOCOL_VERSION,
  parseFromDevice,
  type ToDevice,
} from "./protocol";

export type LinkEvent =
  | { type: "connected" }
  | { type: "disconnected" }
  | { type: "ack"; id: number }
  | { type: "tap"; count: number }
  | { type: "ignored"; reason: string };

export type SendResult =
  | { ok: true; id: number }
  | { ok: false; reason: "not-connected" | "empty" | "too-long" };

export type LinkServerOptions = {
  token: string;
  port: number;
  hostname?: string;
  onEvent?: (event: LinkEvent) => void;
};

type Session = { ready: boolean };
type Socket = ServerWebSocket<Session>;

const digest = (value: string) => createHash("sha256").update(value).digest();

export function startLinkServer(options: LinkServerOptions) {
  if (!options.token) throw new Error("token is required");
  const expected = digest(`Bearer ${options.token}`);
  const emit = (event: LinkEvent) => options.onEvent?.(event);
  let device: Socket | null = null;
  let nextId = 1;

  const send = (ws: Socket, message: ToDevice) =>
    ws.send(JSON.stringify(message));

  const server = Bun.serve<Session>({
    hostname: options.hostname ?? "0.0.0.0",
    port: options.port,
    fetch(request, server) {
      if (new URL(request.url).pathname !== DEVICE_PATH)
        return new Response("Not found", { status: 404 });
      const given = digest(request.headers.get("authorization") ?? "");
      if (!timingSafeEqual(given, expected))
        return new Response("Unauthorized", { status: 401 });
      if (server.upgrade(request, { data: { ready: false } })) return;
      return new Response("WebSocket required", { status: 426 });
    },
    websocket: {
      maxPayloadLength: 4096,
      // The device pings every 5 seconds, so a silent link is a dead one.
      idleTimeout: 20,
      message(ws, raw) {
        const message = typeof raw === "string" ? parseFromDevice(raw) : null;
        if (!message) {
          emit({ type: "ignored", reason: "unknown message" });
          return;
        }
        if (message.type === "hello") {
          if (message.v !== PROTOCOL_VERSION) {
            emit({ type: "ignored", reason: `protocol version ${message.v}` });
            ws.close(1002, "unsupported version");
            return;
          }
          if (ws.data.ready) return;
          ws.data.ready = true;
          // A rebooted device can return before its old link times out.
          const previous = device;
          device = ws;
          previous?.close(1000, "replaced");
          send(ws, { type: "hello", v: PROTOCOL_VERSION });
          emit({ type: "connected" });
          return;
        }
        if (ws !== device) return;
        if (message.type === "ping") send(ws, { type: "pong" });
        else emit(message);
      },
      close(ws) {
        if (ws !== device) return;
        device = null;
        emit({ type: "disconnected" });
      },
    },
  });

  return {
    port: server.port,
    sendText(text: string): SendResult {
      const trimmed = text.trim();
      if (!trimmed) return { ok: false, reason: "empty" };
      if ([...trimmed].length > MAX_TEXT_CHARS)
        return { ok: false, reason: "too-long" };
      if (!device) return { ok: false, reason: "not-connected" };
      const id = nextId++;
      send(device, { type: "text", id, text: trimmed });
      return { ok: true, id };
    },
    stop: () => server.stop(true),
  };
}
