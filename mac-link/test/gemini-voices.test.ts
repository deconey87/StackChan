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
  expect(await voices.recommend()).toEqual([
    { id: "Cute", about: "high pitch / Playful / A youthful voice" },
    { id: "Plain", about: "female" },
  ]);
  const first = { type: "prebuilt", page_size: "1000", language_code: "ja-JP", pitch: "high" };
  expect(queries).toEqual([first, { ...first, page_token: "2" }]);
});

test("without Japanese voices, all high ones are offered", async () => {
  const { queries, voices } = start((query) => Response.json(query.has("language_code") ? {} : { voices: [{ id: "A" }] }));
  expect(await voices.recommend()).toHaveLength(1);
  expect(queries[1]).toEqual({ type: "prebuilt", page_size: "1000", pitch: "high" });
});

test("a search looks at everything that is known, and the list is read once", async () => {
  const { queries, voices } = start((query) =>
    Response.json({
      voices: query.has("persona")
        ? query.get("persona") === "calm" ? [{ id: "Filtered" }] : []
        : [
            { id: "Nested", prompted: { persona: ["Playful, Warm"], gender: "female" } },
            { id: "Flat", description: "Warm" },
            { id: "Filtered" },
          ],
    }),
  );
  expect(await voices.search("playful")).toEqual([{ id: "Nested", about: "female / Playful, Warm" }]);
  expect((await voices.search("WARM")).map(({ id }) => id)).toEqual(["Nested", "Flat"]);
  expect((await voices.search("calm")).map(({ id }) => id)).toEqual(["Filtered"]);
  expect(await voices.search("robot")).toEqual([]);
  expect(await voices.vocabulary()).toMatchObject({ total: 3, traits: ["Playful", "Warm"] });
  expect(queries.filter((query) => !query.persona)).toHaveLength(1);
});

test("a refusal says why", async () => {
  const { voices } = start(() => Response.json({ error: { message: "API key not valid" } }, { status: 400 }));
  await expect(voices.recommend()).rejects.toThrow("API key not valid");
});
