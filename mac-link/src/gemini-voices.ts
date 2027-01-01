// The voices that come with Gemini. https://ai.google.dev/api/voices
const DEFAULT_URL = "https://generativelanguage.googleapis.com";

export type GeminiVoice = { id: string; about: string };

type Listed = {
  id?: string;
  description?: string;
  gender?: string;
  pitch?: string;
  accent?: string;
  persona?: string | string[];
};

/** Google describes the voices in English. Cute ones tend to be described like this. */
const CUTE =
  /\b(cute|adorable|playful|youthful|young|child\w*|kid\w*|girl\w*|boy\w*|bubbly|cheer\w*|bright|sweet|perky|lively|energetic|upbeat|animated|cartoon\w*|anime|whimsical|innocent|excit\w*|light)\b/gi;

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

  const aboutOf = ({ persona, description, gender, pitch, accent }: Listed) =>
    [gender, pitch && `${pitch} pitch`, accent, [persona].flat().filter(Boolean).join(", "), description]
      .filter(Boolean)
      .join(" / ");
  const cuteness = (about: string) => new Set(about.toLowerCase().match(CUTE)).size;

  return {
    /** With words, the voices whose name or description has them. Without, the high ones. The cutest come first. */
    async find(words = ""): Promise<GeminiVoice[]> {
      let listed: Listed[];
      if (words) listed = await list({ search: words });
      else {
        listed = await list({ language_code: "ja-JP", pitch: "high" });
        // Every voice speaks Japanese, but those made for it sound more natural.
        if (!listed.length) listed = await list({ pitch: "high" });
      }
      return listed
        .flatMap((voice) => (voice.id ? [{ id: voice.id, about: aboutOf(voice) }] : []))
        .sort((a, b) => cuteness(b.about) - cuteness(a.about));
    },
  };
}
