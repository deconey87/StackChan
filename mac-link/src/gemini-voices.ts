// The voices that come with Gemini. https://ai.google.dev/api/voices
const DEFAULT_URL = "https://generativelanguage.googleapis.com";

export type GeminiVoice = { id: string; about: string };

/** The documentation does not say where the traits of a preset are, so they are looked for at any depth. */
type Listed = { id?: string; [field: string]: unknown };

/** Google describes the voices in English. Cute ones tend to be described like this. */
const CUTE =
  /\b(cute|adorable|playful|youthful|young|child\w*|kid\w*|girl\w*|boy\w*|bubbly|cheer\w*|bright|sweet|perky|lively|energetic|upbeat|animated|cartoon\w*|anime|whimsical|innocent|excit\w*|light)\b/gi;

function traitsOf(value: unknown, field: RegExp, isWanted = false): string[] {
  if (typeof value === "string") return isWanted && value ? [value] : [];
  if (!value || typeof value !== "object") return [];
  if (Array.isArray(value)) return value.flatMap((each) => traitsOf(each, field, isWanted));
  return Object.entries(value).flatMap(([name, each]) => traitsOf(each, field, field.test(name)));
}

function aboutOf(voice: Listed) {
  const [pitch] = traitsOf(voice, /^pitch$/);
  return [
    ...traitsOf(voice, /^gender$/),
    ...(pitch ? [`${pitch} pitch`] : []),
    ...[/^accent$/, /^persona$/, /^contexts?$/, /^description$/].map((field) => traitsOf(voice, field).join(", ")),
  ]
    .filter(Boolean)
    .join(" / ");
}

export function createGeminiVoices({ apiKey, url = DEFAULT_URL }: { apiKey: string; url?: string }) {
  async function list(filters: Record<string, string>): Promise<Listed[]> {
    const found: Listed[] = [];
    let token = "";
    do {
      const query = new URLSearchParams({ type: "prebuilt", page_size: "1000", ...filters });
      if (token) query.set("page_token", token);
      const response = await fetch(`${url}/v1beta/voices?${query}`, {
        headers: { "x-goog-api-key": apiKey },
        signal: AbortSignal.timeout(10_000),
      });
      const answer = (await response.json().catch(() => ({}))) as {
        voices?: Listed[];
        next_page_token?: string;
        nextPageToken?: string;
        error?: { message?: string };
      };
      if (!response.ok) throw new Error(answer.error?.message ?? `Gemini answered ${response.status}`);
      found.push(...(answer.voices ?? []));
      token = answer.next_page_token || answer.nextPageToken || "";
    } while (token);
    return found;
  }

  /** The list rarely changes, and a search needs all of it. */
  let all: Promise<Listed[]> | null = null;
  function listAll() {
    all ??= list({});
    all.catch(() => (all = null));
    return all;
  }

  const cuteness = (about: string) => new Set(about.toLowerCase().match(CUTE)).size;
  const present = (listed: Listed[]): GeminiVoice[] =>
    listed
      .flatMap((voice) => (voice.id ? [{ id: voice.id, about: aboutOf(voice) }] : []))
      .sort((a, b) => cuteness(b.about) - cuteness(a.about));

  return {
    /** The high voices, the cutest first. */
    async recommend(): Promise<GeminiVoice[]> {
      const japanese = await list({ language_code: "ja-JP", pitch: "high" });
      // Every voice speaks Japanese, but those made for it sound more natural.
      return present(japanese.length ? japanese : await list({ pitch: "high" }));
    },
    /** The voices that have all the words anywhere in what Google says about them, the cutest first. */
    async search(words: string): Promise<GeminiVoice[]> {
      // The search of Google leaves out the persona, which may be known only to its filter.
      const [every, byPersona] = await Promise.all([listAll(), list({ persona: words }).catch(() => [])]);
      const wanted = words.toLowerCase().split(/\s+/);
      const ids = new Set(byPersona.map(({ id }) => id));
      return present(
        every.filter((voice) => {
          const text = JSON.stringify(voice).toLowerCase();
          return ids.has(voice.id) || wanted.every((word) => text.includes(word));
        }),
      );
    },
    /** What can be searched for: the traits that most voices have, and one voice as Google lists it. */
    async vocabulary() {
      const every = await listAll();
      const counts = new Map<string, number>();
      for (const voice of every)
        for (const trait of traitsOf(voice, /^(persona|contexts?)$/).flatMap((each) => each.split(/\s*,\s*/)))
          counts.set(trait, (counts.get(trait) ?? 0) + 1);
      const traits = [...counts].sort((a, b) => b[1] - a[1]).map(([trait]) => trait);
      return { total: every.length, traits, example: JSON.stringify(every[0]) };
    },
  };
}
