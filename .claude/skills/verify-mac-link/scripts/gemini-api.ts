// Stands in for the Gemini Live API and for VOICEVOX. Gemini speaks a reply that is
// known in advance.
import { standInSpeech, wav } from "./sound";
import type { Reply } from "./claude-api";

/** What the real one sends at a time, about 40 ms. */
const CHUNK_BYTES = 1920;

export function startGeminiApi(log: (entry: object) => void) {
  let prepared: Reply = {};
  /** The bytes of sound that came with each question. */
  const questions: { soundBytes: number; text: string }[] = [];
  /** What VOICEVOX read aloud. */
  const readings: string[] = [];
  let instructions = "";
  const server = Bun.serve<{ soundBytes: number; text: string }>({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request, server) {
      const { pathname, searchParams } = new URL(request.url);
      if (pathname === "/speakers")
        return Response.json([{ name: "ずんだもん", styles: [{ name: "ノーマル", id: 3, type: "streaming_talk" }] }]);
      if (pathname === "/v1beta/voices")
        return Response.json({ voices: [{ id: "Puck" }, { id: "ja-jp-plain", display_name: "Cruz", pitch: "high" }, { id: "Peer", pitch: "high", gender: "female", persona: "Companion (Friend)" }] });
      if (pathname === "/initialize_speaker") return new Response(null, { status: 204 });
      if (pathname === "/audio_query") return Response.json({ text: searchParams.get("text") });
      if (pathname === "/synthesis" || pathname === "/streaming_synthesis") {
        const { text } = (await request.json()) as { text: string };
        log({ voicevox: text });
        readings.push(text);
        return new Response(new Uint8Array(wav(standInSpeech(text))));
      }
      if (!pathname.endsWith(".GenerativeService.BidiGenerateContent"))
        return new Response("Not found", { status: 404 });
      return server.upgrade(request, { data: { soundBytes: 0, text: "" } })
        ? undefined
        : new Response("WebSocket required", { status: 426 });
    },
    websocket: {
      async message(ws, raw) {
        const message = JSON.parse(String(raw));
        const send = (answer: object) => ws.sendBinary(Buffer.from(JSON.stringify(answer)));
        const input = message.realtimeInput;
        if (message.setup) {
          instructions = message.setup.systemInstruction.parts[0].text;
          log({ setup: message.setup });
          send({ setupComplete: {} });
        } else if (input?.activityStart) ws.data = { soundBytes: 0, text: "" };
        else if (input?.audio) ws.data.soundBytes += Buffer.from(input.audio.data, "base64").length;
        else if (input?.text) ws.data.text += input.text;
        else if (input?.activityEnd) {
          const next = prepared;
          prepared = {};
          questions.push(ws.data);
          log({ question: ws.data, answer: next });
          if (next.delayMs) await Bun.sleep(next.delayMs);
          if (next.status) return ws.close(1011, "stand-in");
          const reply = next.reply ?? "うん、そうだね";
          const args = { emotion: next.emotion ?? "happy", head: next.head ?? "left" };
          send({ toolCall: { functionCalls: [{ id: "call_1", name: "express", args }] } });
          const pcm = standInSpeech(reply);
          for (let at = 0; at < pcm.length; at += CHUNK_BYTES)
            send({ serverContent: { modelTurn: { parts: [{ inlineData: { data: pcm.subarray(at, at + CHUNK_BYTES).toString("base64") } }] } } });
          send({ serverContent: { outputTranscription: { text: reply } } });
          send({ serverContent: { generationComplete: true } });
          send({ serverContent: { turnComplete: true }, usageMetadata: { promptTokenCount: 11, responseTokenCount: 7 } });
        }
      },
    },
  });
  return {
    url: `ws://127.0.0.1:${server.port}`,
    questions,
    readings,
    instructions: () => instructions,
    prepare: (reply: Reply) => void (prepared = reply),
    stop: () => server.stop(true),
  };
}
