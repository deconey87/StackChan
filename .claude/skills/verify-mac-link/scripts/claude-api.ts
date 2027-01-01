// Stands in for api.anthropic.com, so that a verification never costs money and
// every answer is known in advance.
export type Reply = {
  /** An HTTP error instead of an answer. */
  status?: number;
  delayMs?: number;
  reply?: string;
  emotion?: string;
  head?: string;
  stopReason?: string;
};

export function startClaudeApi(log: (entry: object) => void) {
  let prepared: Reply = {};
  const requests: { model: string; system: string; messages: { role: string; content: string }[] }[] = [];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      if (new URL(request.url).pathname !== "/v1/messages")
        return new Response("Not found", { status: 404 });
      const body = (await request.json()) as (typeof requests)[number];
      requests.push(body);
      const next = prepared;
      prepared = {};
      log({ request: { model: body.model, messages: body.messages }, answer: next });
      if (next.delayMs) await Bun.sleep(next.delayMs);
      if (next.status && next.status !== 200)
        return Response.json(
          { type: "error", error: { type: "api_error", message: "stand-in" } },
          { status: next.status, headers: { "x-should-retry": "false" } },
        );
      const answer = {
        reply: next.reply ?? `${body.messages.at(-1)?.content}、だね`,
        emotion: next.emotion ?? "happy",
        head: next.head ?? "left",
      };
      return Response.json({
        id: "msg_verify",
        type: "message",
        role: "assistant",
        model: body.model,
        content: [{ type: "text", text: JSON.stringify(answer) }],
        stop_reason: next.stopReason ?? "end_turn",
        stop_sequence: null,
        usage: { input_tokens: 11, output_tokens: 7 },
      });
    },
  });
  return {
    url: `http://127.0.0.1:${server.port}`,
    requests,
    /** Decides the next answer. Without one, Claude repeats what it was told. */
    prepare: (reply: Reply) => void (prepared = reply),
    stop: () => server.stop(true),
  };
}
