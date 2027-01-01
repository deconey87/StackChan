import { SPEECH_SAMPLE_RATE } from "./protocol";
import { pcmFromWav, type Voice } from "./voice";

export const DEFAULT_VOICEVOX_URL = "http://127.0.0.1:50021";

type Character = { name: string; styles: { name: string; id: number; type?: string }[] };
export type VoicevoxStyle = { name: string; label: string; id: number };

const simplify = (text: string) => text.replace(/[\s（）()・]/g, "").toLowerCase();

/** The voices of VOICEVOX, which has to run on this Mac. */
export function createVoicevox(url = DEFAULT_VOICEVOX_URL) {
  async function call(path: string, query: Record<string, string>, init: RequestInit = {}) {
    const response = await fetch(`${url}${path}?${new URLSearchParams(query)}`, {
      signal: AbortSignal.timeout(5000),
      ...init,
    });
    if (!response.ok) throw new Error(`VOICEVOX answered ${response.status}`);
    return response;
  }

  async function characters(): Promise<Character[]> {
    const all = (await (await call("/speakers", {})).json()) as Character[];
    // Singing styles cannot read a text.
    return all.map(({ name, styles }) => ({
      name,
      styles: styles.filter(({ type }) => !type || type === "talk"),
    }));
  }

  return {
    characters,
    /** Finds "ずんだもん" or "ずんだもん あまあま". The first style is the usual one. */
    async find(wanted: string): Promise<VoicevoxStyle | null> {
      const key = simplify(wanted);
      for (const { name, styles } of await characters()) {
        const style =
          styles.find((each) => simplify(name + each.name) === key) ??
          (simplify(name) === key ? styles[0] : undefined);
        if (style) return { name, label: `${name}（${style.name}）`, id: style.id };
      }
      return null;
    },
    voice: (id: number): Voice => ({
      async synthesize(text, signal) {
        const speaker = String(id);
        const limit = AbortSignal.any([signal, AbortSignal.timeout(20_000)]);
        const asked = await call("/audio_query", { text, speaker }, { method: "POST", signal: limit });
        const query = (await asked.json()) as object;
        const spoken = await call("/synthesis", { speaker }, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...query, outputSamplingRate: SPEECH_SAMPLE_RATE, outputStereo: false }),
          signal: limit,
        });
        return pcmFromWav(new Uint8Array(await spoken.arrayBuffer()));
      },
    }),
  };
}
