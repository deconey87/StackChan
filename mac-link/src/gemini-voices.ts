// The voices that come with Gemini. https://ai.google.dev/api/voices
const DEFAULT_URL = "https://generativelanguage.googleapis.com";

export type GeminiVoice = { id: string; about: string };

/** The documentation does not say where the traits of a preset are, so they are looked for at any depth. */
type Listed = { id?: string; [field: string]: unknown };

/** Google lists what a voice is for, not how it feels. These uses suit a small robot best. */
const FRIENDLY = /friend|sibling|gaming/i;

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

  const present = (listed: Listed[]): GeminiVoice[] =>
    listed.flatMap((voice) => (voice.id ? [{ id: voice.id, about: aboutOf(voice) }] : []));

  return {
    /** Google AI Studio shows names that differ from the ids, and several voices may share one. */
    async named(name: string): Promise<GeminiVoice[]> {
      const isNamed = (text: unknown) => String(text).toLowerCase() === name.toLowerCase();
      const every = await list({});
      const exact = every.filter(({ id }) => isNamed(id));
      return present(exact.length ? exact : every.filter((voice) => isNamed(voice.display_name ?? voice.displayName)));
    },
    /** The high voices, those for friends and games first. */
    async recommend(): Promise<GeminiVoice[]> {
      let listed = await list({ language_code: "ja-JP", pitch: "high" });
      // Every voice speaks Japanese, but those made for it sound more natural.
      if (!listed.length) listed = await list({ pitch: "high" });
      return present(listed).sort(
        (a, b) => Number(FRIENDLY.test(b.about)) - Number(FRIENDLY.test(a.about)),
      );
    },
  };
}
