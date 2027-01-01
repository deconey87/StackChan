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

test("the Japanese voices of all pages come from high to low, and women first", async () => {
  const { queries, voices } = start((query) =>
    query.has("page_token")
      ? Response.json({
          voices: [
            { id: "c", gender: "male", pitch: "high", display_name: "Cruz" },
            { id: "d", prompted: { gender: "Female", pitch: "High", persona: ["Companion & Peer / Digital Assistant (Friend)"] } },
          ],
        })
      : Response.json({
          voices: [{ id: "a" }, { id: "b", gender: "female", pitch: "low", persona: "Entertainment & Gaming" }],
          next_page_token: "2",
        }),
  );
  expect(await voices.japanese()).toEqual([
    { id: "d", group: "高め・女性", about: "Friend" },
    { id: "c", group: "高め・男性", about: "Cruz" },
    { id: "b", group: "低め・女性", about: "Entertainment & Gaming" },
    { id: "a", group: "そのほか", about: "" },
  ]);
  const first = { type: "prebuilt", page_size: "1000", language_code: "ja-JP" };
  expect(queries).toEqual([first, { ...first, page_token: "2" }]);
});

test("the name that AI Studio shows leads to the id", async () => {
  const { voices } = start(() =>
    Response.json({
      voices: [
        { id: "ja-jp-one", display_name: "Cruz" },
        { id: "es-mx-two", display_name: "Cruz" },
        { id: "Puck", display_name: "Puck" },
      ],
    }),
  );
  const ids = async (name: string) => (await voices.named(name)).map(({ id }) => id);
  expect(await ids("cruz")).toEqual(["ja-jp-one", "es-mx-two"]);
  expect(await ids("puck")).toEqual(["Puck"]);
  expect(await ids("JA-JP-ONE")).toEqual(["ja-jp-one"]);
  expect(await ids("nobody")).toEqual([]);
});

test("a refusal says why", async () => {
  const { voices } = start(() => Response.json({ error: { message: "API key not valid" } }, { status: 400 }));
  await expect(voices.japanese()).rejects.toThrow("API key not valid");
});
