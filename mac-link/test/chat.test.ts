import { expect, test } from "bun:test";
import Anthropic from "@anthropic-ai/sdk";
import type { Brain, Thought, Turn } from "../src/brain";
import { createClaudeBrain } from "../src/claude";
import { createConversation, fitReply } from "../src/conversation";
import type { SendResult } from "../src/server";

const usage = { input: 10, output: 5 };
const answer = (reply: string, head: "none" | "left" = "none"): Thought => ({
  ok: true,
  answer: { reply, emotion: "happy", head },
  usage,
});

function fakeLink(connected = true) {
  const sent: unknown[] = [];
  const record = (value: unknown): SendResult => {
    sent.push(value);
    return { ok: true, id: sent.length };
  };
  return {
    sent,
    isConnected: () => connected,
    say: async (text: string) => record(text),
    setFace: record,
    look: record,
  };
}

const converse = (brain: Brain, link: ReturnType<typeof fakeLink>) =>
  createConversation(brain, link, link.say);

/** A Claude client whose requests end here instead of at the API. */
function fakeClaude(status: number, body: object) {
  const requests: Record<string, any>[] = [];
  const client = new Anthropic({
    apiKey: "test",
    baseURL: "http://fake.invalid",
    maxRetries: 0,
    fetch: async (_url, init) => {
      requests.push({
        ...JSON.parse(String(init?.body)),
        beta: new Headers(init?.headers).get("anthropic-beta"),
      });
      return Response.json(body, { status });
    },
  });
  return { requests, brain: createClaudeBrain({ persona: "ロボット", client }) };
}

const message = (stop_reason: string, ...texts: string[]) => ({
  id: "msg_1",
  type: "message",
  role: "assistant",
  model: "fake",
  content: [
    { type: "thinking", thinking: "", signature: "x" },
    ...texts.map((text) => ({ type: "text", text })),
  ],
  stop_reason,
  usage: { input_tokens: 7, cache_read_input_tokens: 3, output_tokens: 5 },
});
const good = '{"head":"left","reply":"やあ","emotion":"happy"}';

test("Claude gets the persona and the text history", async () => {
  const { requests, brain } = fakeClaude(200, message("end_turn", good));
  expect(await brain.think([{ user: "a", reply: "b" }], "c")).toEqual({
    ok: true,
    answer: { reply: "やあ", emotion: "happy", head: "left" },
    usage,
  });
  const [request] = requests;
  expect(request?.messages).toEqual([
    { role: "user", content: "a" },
    { role: "assistant", content: "b" },
    { role: "user", content: "c" },
  ]);
  expect(request?.system).toStartWith("ロボット\n");
  expect(request?.output_config.effort).toBe("low");
  expect(request?.output_config.format.schema.properties.emotion.enum).toContain("sleepy");
  expect(request?.fallbacks).toBe("default");
  expect(request?.beta).toContain("server-side-fallback-2026-07-01");
  for (const key of ["thinking", "temperature", "tool_choice"])
    expect(request).not.toHaveProperty(key);
});

test("unusable responses are not answers but show their usage", async () => {
  for (const response of [
    message("refusal"),
    message("max_tokens", '{"reply":"や'),
    message("schema_enforcement_failed", good),
    message("end_turn"),
    message("end_turn", "{broken"),
    message("end_turn", '{"reply":"a","emotion":"x","head":"none"}'),
    message("end_turn", '{"reply":"a","emotion":"sad","head":90}'),
    message("end_turn", '{"reply":" ","emotion":"sad","head":"none"}'),
  ])
    expect(await fakeClaude(200, response).brain.think([], "a")).toMatchObject({ ok: false, usage });
});

test("API errors are explained", async () => {
  for (const [status, text] of [
    [400, "残高不足"],
    [401, "ant auth login"],
    [402, "Billing"],
    [403, "権限"],
    [404, "MAC_LINK_MODEL"],
    [429, "集中"],
    [529, "529"],
  ] as const) {
    const error = { type: "error", error: { type: "x", message: "m" } };
    const thought = await fakeClaude(status, error).brain.think([], "a");
    expect(thought.ok).toBe(false);
    if (!thought.ok) expect(thought.message).toContain(text);
  }
});

test("an answer moves the face, the head and the bubble", async () => {
  const link = fakeLink();
  const brain: Brain = { think: async () => answer("やあ", "left") };
  expect(await converse(brain, link).say("hi")).toMatchObject({ type: "answered", reply: "やあ" });
  expect(link.sent).toEqual(["happy", { yaw: -30, pitch: 0 }, "やあ"]);
});

test("Claude is not called without StackChan", async () => {
  let calls = 0;
  const brain: Brain = { think: async () => (calls++, answer("やあ")) };
  expect(await converse(brain, fakeLink(false)).say("hi")).toEqual({ type: "not-connected" });
  expect(calls).toBe(0);
});

test("questions wait for their turn, failures are forgotten, old turns drop out", async () => {
  const seen: Turn[][] = [];
  let running = 0;
  const brain: Brain = {
    async think(history, user) {
      expect(++running).toBe(1);
      seen.push([...history]);
      await Bun.sleep(1);
      running--;
      if (user === "crash") throw new Error("crash");
      return user === "bad" ? { ok: false, message: "no" } : answer(`re:${user}`);
    },
  };
  const conversation = converse(brain, fakeLink());
  const first = conversation.say("1");
  const crash = conversation.say("crash").catch(() => "crashed");
  const bad = conversation.say("bad");
  for (let i = 2; i <= 13; i++) conversation.say(String(i));
  await conversation.settled();
  expect((await first).type).toBe("answered");
  expect(await crash).toBe("crashed");
  expect((await bad).type).toBe("failed");
  expect(seen[3]).toEqual([{ user: "1", reply: "re:1" }]);
  expect(seen.at(-1)).toHaveLength(10);
  expect(seen.at(-1)?.[0]).toEqual({ user: "3", reply: "re:3" });
});

test("fitReply keeps one line of at most 100 characters", () => {
  expect(fitReply(" a\n b ")).toBe("a b");
  expect(fitReply("😀".repeat(100))).toBe("😀".repeat(100));
  expect([...fitReply("あ".repeat(101))]).toHaveLength(100);
  expect(fitReply("あ".repeat(101))).toEndWith("あ…");
});
