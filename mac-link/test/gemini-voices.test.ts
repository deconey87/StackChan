import { afterEach, expect, test } from "bun:test";
import { createGeminiVoices } from "../src/gemini-voices";

const cleanups: (() => unknown)[] = [];
afterEach(() => cleanups.splice(0).forEach((cleanup) => cleanup()));

function start(answer: (query: URLSearchParams) => Response) {
  const queries: Record<string, string>[] = [];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const { pathname, searchParams } = new URL(request.url);
      if (pathname !== "/v1beta/voices" || request.headers.get("x-goog-api-key") !== "key")
        return new Response(null, { status: 404 });
      queries.push(Object.fromEntries(searchParams));
      return answer(searchParams);
    },
  });
  cleanups.push(() => server.stop(true));
  return { queries, voices: createGeminiVoices({ apiKey: "key", url: `http://127.0.0.1:${server.port}` }) };
}

test("the cutest of all pages come first", async () => {
  const { queries, voices } = start((query) =>
    query.has("page_token")
      ? Response.json({ voices: [{ id: "Cute", pitch: "high", persona: "Playful", description: "A youthful voice" }] })
      : Response.json({ voices: [{ id: "Plain", gender: "female" }], next_page_token: "2" }),
  );
  expect(await voices.find()).toEqual([
    { id: "Cute", about: "high pitch / Playful / A youthful voice" },
    { id: "Plain", about: "female" },
  ]);
  const first = { type: "prebuilt", page_size: "1000", language_code: "ja-JP", pitch: "high" };
  expect(queries).toEqual([first, { ...first, page_token: "2" }]);
});

test("without Japanese voices, all high ones are offered, and words search everything", async () => {
  const { queries, voices } = start((query) => Response.json(query.has("language_code") ? {} : { voices: [{ id: "A" }] }));
  expect(await voices.find()).toHaveLength(1);
  expect(await voices.find("robot")).toHaveLength(1);
  expect(queries.slice(1)).toEqual([
    { type: "prebuilt", page_size: "1000", pitch: "high" },
    { type: "prebuilt", page_size: "1000", search: "robot" },
  ]);
});

test("a refusal says why", async () => {
  const { voices } = start(() => Response.json({ error: { message: "API key not valid" } }, { status: 400 }));
  await expect(voices.find()).rejects.toThrow("API key not valid");
});
