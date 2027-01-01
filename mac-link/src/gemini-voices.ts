// The voices that come with Gemini. https://ai.google.dev/api/voices
const DEFAULT_URL = "https://generativelanguage.googleapis.com";

export type GeminiVoice = {
  id: string;
  /** Its pitch and gender, such as "高め・女性". */
  group: string;
  /** The name that Google AI Studio shows, and what the voice is for, such as "Cruz、Friend". */
  about: string;
};

/** The documentation does not say where the traits of a preset are, so they are looked for at any depth. */
type Listed = { id?: string; [field: string]: unknown };

const PITCHES: Record<string, string> = { high: "高め", medium: "ふつうの高さ", low: "低め" };
const GENDERS: Record<string, string> = { female: "女性", neutral: "中性", male: "男性" };

function traitsOf(value: unknown, field: RegExp, isWanted = false): string[] {
  if (typeof value === "string") return isWanted && value ? [value] : [];
  if (!value || typeof value !== "object") return [];
  if (Array.isArray(value)) return value.flatMap((each) => traitsOf(each, field, isWanted));
  return Object.entries(value).flatMap(([name, each]) => traitsOf(each, field, field.test(name)));
}

/** "Companion & Peer / Digital Assistant (Friend)" becomes "Friend". */
const roleOf = (persona: string) => persona.match(/\(([^()]+)\)\s*$/)?.[1] ?? persona;

const nameOf = (voice: Listed) => voice.display_name ?? voice.displayName;

/** Where a trait stands in its table. Unknown ones come last. */
function rankOf(voice: Listed, field: RegExp, known: Record<string, string>) {
  const at = Object.keys(known).indexOf(traitsOf(voice, field)[0]?.toLowerCase() ?? "");
  return at < 0 ? Infinity : at;
}

function present(voice: Listed): GeminiVoice[] {
  if (!voice.id) return [];
  const label = (field: RegExp, known: Record<string, string>) => Object.values(known)[rankOf(voice, field, known)];
  const name = nameOf(voice);
  return [
    {
      id: voice.id,
      group: [label(/^pitch$/, PITCHES), label(/^gender$/, GENDERS)].filter(Boolean).join("・") || "そのほか",
      about: [...(name && name !== voice.id ? [String(name)] : []), ...traitsOf(voice, /^persona$/).map(roleOf)].join("、"),
    },
  ];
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

  return {
    /** Google AI Studio shows names that differ from the ids, and several voices may share one. */
    async named(name: string): Promise<GeminiVoice[]> {
      const isNamed = (text: unknown) => String(text).toLowerCase() === name.toLowerCase();
      const every = await list({});
      const exact = every.filter(({ id }) => isNamed(id));
      return (exact.length ? exact : every.filter((voice) => isNamed(nameOf(voice)))).flatMap(present);
    },
    /** The voices made for Japanese, from high to low. */
    async japanese(): Promise<GeminiVoice[]> {
      const byRank = (field: RegExp, known: Record<string, string>) => (a: Listed, b: Listed) => {
        const [first, second] = [rankOf(a, field, known), rankOf(b, field, known)];
        return first === second ? 0 : first - second;
      };
      const byPitch = byRank(/^pitch$/, PITCHES);
      const byGender = byRank(/^gender$/, GENDERS);
      const listed = await list({ language_code: "ja-JP" });
      return listed.sort((a, b) => byPitch(a, b) || byGender(a, b)).flatMap(present);
    },
  };
}
